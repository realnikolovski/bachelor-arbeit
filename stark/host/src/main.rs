//! Host: erzeugt und prüft RISC-Zero-Beweise für den KYC-Nachweis und misst sie (Kap. 5.2).
//!
//!   cargo run --release -p host                     (ein Beweis, Ausgabe auf der Konsole)
//!   cargo run --release -p host -- bench 30         (Messreihe → benchmarks/results/stark-…json)
//!   cargo run --release -p host -- exec             (nur Ausführung: Zyklenzahl, kein Beweis)
//!
//! Eingaben: gültige Fälle aus testdata/vectors.json (erzeugt mit der Wallet, siehe scripts/).
use kyc_core::{to_decimal, KycInput, KycJournal};
use methods::{KYC_ELF, KYC_ID};
use risc0_zkvm::{default_executor, default_prover, ExecutorEnv, ProverOpts, Receipt};
use serde::{Deserialize, Serialize};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[derive(Deserialize)]
struct Case {
    name: String,
    expect: String,
    nullifier: Option<String>,
    input: KycInput,
}

#[derive(Serialize)]
struct Sample {
    run: usize,
    case: String,
    kind: &'static str, // "composite" oder "succinct"
    proving_ms: f64,
    verify_ms: f64,
    receipt_bytes: usize,
    seal_bytes: usize,
    segments: usize,
    total_cycles: u64,
    user_cycles: u64,
}

fn env_for(input: &KycInput) -> ExecutorEnv<'static> {
    ExecutorEnv::builder().write(input).unwrap().build().unwrap()
}

/// Misst Verifikation und Größe eines fertigen Receipts.
fn measure(receipt: &Receipt, kind: &'static str, proving_ms: f64, run: usize, case: &str,
           stats: &risc0_zkvm::SessionStats) -> Sample {
    let t1 = Instant::now();
    receipt.verify(KYC_ID).expect("Verifikation");
    let verify_ms = t1.elapsed().as_secs_f64() * 1e3;
    let seal_bytes = match kind {
        "composite" => receipt.inner.composite().unwrap().segments.iter().map(|s| s.get_seal_bytes().len()).sum(),
        _ => receipt.inner.succinct().unwrap().get_seal_bytes().len(),
    };
    Sample {
        run,
        case: case.to_string(),
        kind,
        proving_ms,
        verify_ms,
        receipt_bytes: bincode::serialize(receipt).unwrap().len(),
        seal_bytes,
        segments: stats.segments,
        total_cycles: stats.total_cycles,
        user_cycles: stats.user_cycles,
    }
}

/// Composite-Beweis (ein STARK je Segment), danach Kompression zu einem Succinct-Receipt.
/// Die Kompression baut auf dem fertigen Composite-Beweis auf; ihre Zeit wird getrennt erfasst.
fn prove(input: &KycInput, run: usize, case: &str) -> (Receipt, [Sample; 2]) {
    let prover = default_prover();
    let t0 = Instant::now();
    let info = prover.prove_with_opts(env_for(input), KYC_ELF, &ProverOpts::composite()).expect("Beweis");
    let composite_ms = t0.elapsed().as_secs_f64() * 1e3;
    let a = measure(&info.receipt, "composite", composite_ms, run, case, &info.stats);

    let t1 = Instant::now();
    let succinct = prover.compress(&ProverOpts::succinct(), &info.receipt).expect("Kompression");
    let compress_ms = t1.elapsed().as_secs_f64() * 1e3;
    let b = measure(&succinct, "succinct", compress_ms, run, case, &info.stats);
    (succinct, [a, b])
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let bench_n: Option<usize> = (args.get(1).map(String::as_str) == Some("bench"))
        .then(|| args.get(2).and_then(|s| s.parse().ok()).unwrap_or(30));

    let cases: Vec<Case> = serde_json::from_str(include_str!("../../testdata/vectors.json")).unwrap();
    let valid: Vec<&Case> = cases.iter().filter(|c| c.expect == "ok").collect();
    let invalid: Vec<&Case> = cases.iter().filter(|c| c.expect != "ok").collect();

    // 1) Negativfälle: Gast bricht ab, es entsteht kein Beweis (nur ausführen, nicht beweisen)
    for c in &invalid {
        let r = default_executor().execute(env_for(&c.input), KYC_ELF);
        assert!(r.is_err(), "{}: hätte scheitern müssen", c.name);
    }
    println!("Negativfälle: {} von {} korrekt abgelehnt", invalid.len(), invalid.len());

    // 2) Ausführung ohne Beweis: Zyklenzahl
    let exec = default_executor().execute(env_for(&valid[0].input), KYC_ELF).unwrap();
    println!("Zyklen (Ausführung): {} in {} Segment(en)", exec.cycles(), exec.segments.len());
    if args.get(1).map(String::as_str) == Some("exec") {
        return; // nur Ausführung, kein Beweis
    }

    // 3) Beweise
    let n = bench_n.unwrap_or(1);
    let mut samples = Vec::new();
    let started = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
    for run in 1..=n {
        let c = valid[(run - 1) % valid.len()];
        let (receipt, pair) = prove(&c.input, run, &c.name);
        let j: KycJournal = receipt.journal.decode().unwrap();
        assert_eq!(Some(to_decimal(&j.nullifier)), c.nullifier, "Nullifier ≠ Groth16");
        assert_eq!(to_decimal(&j.bound_address), c.input.bound_address);
        for s in pair {
            println!(
                "{run:>2} {:<9} {} {:>9.0} ms · Prüfung {:>7.1} ms · Receipt {:>8} B · Seal {:>8} B",
                s.kind, if s.kind == "composite" { "Beweis     " } else { "Kompression" },
                s.proving_ms, s.verify_ms, s.receipt_bytes, s.seal_bytes
            );
            samples.push(s);
        }
        if bench_n.is_some() {
            save(&samples, exec.cycles(), started); // nach jedem Lauf sichern
        }
    }
    if let Some(p) = out_path(started).filter(|_| bench_n.is_some()) {
        println!("Gespeichert: {p}");
    }
}

fn out_path(ts: u64) -> Option<String> {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../");
    Some(format!("{root}benchmarks/results/stark-risc0-{ts}.json"))
}

fn save(samples: &[Sample], cycles: u64, ts: u64) {
    let result = serde_json::json!({
        "environment": {
            "unixTime": ts,
            "risc0Zkvm": "3.1.0",
            "prover": "lokal, CPU (r0vm 3.1.0, Standard-Prover)",
            "cpu": "Apple M1, 8 Kerne, 16 GB",
            "imageId": format!("{:?}", KYC_ID),
            "executionCycles": cycles,
            "method": "je Lauf ein Composite-Beweis und dessen Kompression zu Succinct; Eingaben rotieren über die gültigen Testvektoren; Zwischenstand nach jedem Lauf gesichert",
        },
        "samples": samples,
    });
    std::fs::write(out_path(ts).unwrap(), serde_json::to_string_pretty(&result).unwrap() + "\n").unwrap();
}
