//! Gleicht die Rust-Prüflogik mit Testvektoren aus der Wallet (circomlibjs) und dem
//! Groth16-Beweis ab. Erzeugung: `node stark/scripts/vectors.ts`.
use kyc_core::{check, to_decimal, KycError, KycInput};
use serde::Deserialize;

#[derive(Deserialize)]
struct Case {
    name: String,
    expect: String,
    nullifier: Option<String>,
    input: KycInput,
}

fn cases() -> Vec<Case> {
    let raw = include_str!("../../testdata/vectors.json");
    serde_json::from_str(raw).expect("vectors.json lesbar")
}

#[test]
fn alle_testvektoren_wie_circuit() {
    for c in cases() {
        let got = check(&c.input);
        match c.expect.as_str() {
            "ok" => {
                let j = got.unwrap_or_else(|e| panic!("{}: erwartet ok, bekam {:?}", c.name, e));
                assert_eq!(
                    to_decimal(&j.nullifier),
                    c.nullifier.unwrap(),
                    "{}: Nullifier weicht vom Groth16-Beweis ab",
                    c.name
                );
                assert_eq!(to_decimal(&j.bound_address), c.input.bound_address, "{}", c.name);
            }
            other => {
                let want = match other {
                    "InvalidSignature" => KycError::InvalidSignature,
                    "TooYoung" => KycError::TooYoung,
                    "Expired" => KycError::Expired,
                    "NotEu" => KycError::NotEu,
                    _ => unreachable!(),
                };
                assert_eq!(got.err(), Some(want), "{}", c.name);
            }
        }
    }
}

#[test]
fn signatur_mit_s_ausserhalb_der_untergruppe_wird_abgelehnt() {
    let mut c = cases().remove(0).input;
    // S + subOrder ergibt denselben Punkt, wäre also ohne Bereichsprüfung formbar (Malleability).
    let s: num_like::U = c.sig_s.parse().unwrap();
    c.sig_s = num_like::add_sub_order(s);
    assert_eq!(check(&c).err(), Some(KycError::InvalidSignature));
}

#[test]
fn werte_ab_feldgroesse_werden_abgelehnt() {
    let mut c = cases().remove(0).input;
    // r (Modulus des Skalarfelds von BN254)
    c.holder_secret =
        "21888242871839275222246405745257275088548364400416034343698204186575808495617".into();
    assert!(matches!(check(&c), Err(KycError::BadInput(_))));
}

/// Minimale Dezimal-Addition, damit kein weiteres Crate nötig ist.
mod num_like {
    pub type U = String;
    const SUB_ORDER: &str =
        "2736030358979909402780800718157159386076813972158567259200215660948447373041";
    pub fn add_sub_order(s: U) -> String {
        let (a, b): (Vec<u8>, Vec<u8>) = (
            s.bytes().rev().map(|c| c - b'0').collect(),
            SUB_ORDER.bytes().rev().map(|c| c - b'0').collect(),
        );
        let (mut out, mut carry) = (Vec::new(), 0u8);
        for i in 0..a.len().max(b.len()) {
            let v = a.get(i).unwrap_or(&0) + b.get(i).unwrap_or(&0) + carry;
            out.push(b'0' + v % 10);
            carry = v / 10;
        }
        if carry > 0 {
            out.push(b'0' + carry);
        }
        out.reverse();
        String::from_utf8(out).unwrap()
    }
}
