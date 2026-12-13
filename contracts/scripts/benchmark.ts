// Messreihe für Kap. 5.2: Beweiszeit, Off-Chain-Verifikation, Gas und Größen (Groth16, lokale Chain).
//   npm run benchmark                  (n = 30)
//   BENCH_N=5 npm run benchmark        (Schnelltest)
//   BENCH_HARDFORK=amsterdam npm run benchmark   (Gasregeln von Glamsterdam, wie auf Sepolia; ADR-0006)
// Ergebnis: benchmarks/results/groth16-local-<Hardfork>-<Datum>.json und .csv
import { execSync } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import { network } from "hardhat";
import * as snarkjs from "snarkjs";
import { DEFAULT_ARTIFACTS, HolderWallet, Issuer, shutdown, timestampToInt, type GateCall } from "../../wallet/src/index.ts";

const N = Number(process.env.BENCH_N ?? 30);
const WARMUP = 3;
const DAY = 86_400n;
const ROOT = new URL("../../", import.meta.url).pathname;
const BUILD = ROOT + "circuits/build/";
const OUT = ROOT + "benchmarks/results/";

const HARDFORK = process.env.BENCH_HARDFORK; // leer = Standard von Hardhat (aktuelle Mainnet-Regeln)
const connection = await network.create(HARDFORK ? { override: { hardfork: HARDFORK } } : undefined);
const { viem, networkHelpers } = connection;
const hardfork = String((connection.networkConfig as { hardfork?: string }).hardfork);
const publicClient = await viem.getPublicClient();
const vkey = JSON.parse(await readFile(BUILD + "verification_key.json", "utf8"));

// ---- Aufbau --------------------------------------------------------------------------
const issuer = await Issuer.create();
const verifier = await viem.deployContract("Groth16Verifier");
const gate = await viem.deployContract("KYCGate", [verifier.address, issuer.publicKey.Ax, issuer.publicKey.Ay, 18]);
const deployGas = {
  Groth16Verifier: await deploymentGas(verifier.address),
  KYCGate: await deploymentGas(gate.address),
};
const base = {
  issuerAx: await gate.read.issuerAx(),
  issuerAy: await gate.read.issuerAy(),
  minAgeYears: Number(await gate.read.minAgeYears()),
  scope: await gate.read.scope(),
};

/** Jede Probe: eigene Wallet (eigenes Geheimnis → eigener Nullifier) und eigene, frische Adresse. */
async function newHolder(i: number) {
  const wallet = HolderWallet.create();
  const vc = await issuer.issue({
    birthDate: "1999-04-15",
    residenceCountry: "DE",
    holderCommitment: await wallet.commitment(),
    validUntil: new Date("2031-01-01T00:00:00Z"),
  });
  await wallet.receive(vc);
  const address = `0x${(0xbe0000n + BigInt(i)).toString(16).padStart(40, "0")}` as `0x${string}`;
  await networkHelpers.impersonateAccount(address);
  await networkHelpers.setBalance(address, 10n ** 18n);
  return { wallet, address };
}

async function today() {
  return timestampToInt((await publicClient.getBlock()).timestamp);
}

async function submit(address: `0x${string}`, call: GateCall) {
  const client = await viem.getWalletClient(address);
  const g = await viem.getContractAt("KYCGate", gate.address, { client: { wallet: client } });
  const hash = await g.write.verify([call.pA, call.pB, call.pC, call.nullifier, call.currentDate]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("verify() fehlgeschlagen");
  const tx = await publicClient.getTransaction({ hash });
  const input = Buffer.from(tx.input.slice(2), "hex");
  const zeros = input.filter((b) => b === 0).length;
  const calldataGas = 4 * zeros + 16 * (input.length - zeros);
  return { gasUsed: Number(receipt.gasUsed), calldataBytes: input.length, calldataGas };
}

// ---- Kaltstart und Aufwärmen (nicht in der Statistik) --------------------------------
const warm = await newHolder(10_000);
const coldStartMs = (await warm.wallet.prove({ ...base, address: warm.address, today: await today() })).provingTimeMs;
for (let i = 0; i < WARMUP; i++) await warm.wallet.prove({ ...base, address: warm.address, today: await today() });

// ---- Messreihe 1: Erstverifikation -----------------------------------------------------
type Sample = {
  run: number; kind: "erst" | "wieder";
  provingMs: number; verifyOffchainMs: number;
  gasUsed: number; calldataBytes: number; calldataGas: number;
};
const samples: Sample[] = [];
const holders: Awaited<ReturnType<typeof newHolder>>[] = [];

async function measure(run: number, kind: Sample["kind"], h: (typeof holders)[number]) {
  const { call, publicSignals, provingTimeMs } = await h.wallet.prove({ ...base, address: h.address, today: await today() });
  const proof = toSnarkjsProof(call);
  const t0 = performance.now();
  const ok = await snarkjs.groth16.verify(vkey, publicSignals, proof);
  const verifyOffchainMs = performance.now() - t0;
  if (!ok) throw new Error("Off-Chain-Verifikation fehlgeschlagen");
  const g = await submit(h.address, call);
  samples.push({ run, kind, provingMs: provingTimeMs, verifyOffchainMs, ...g });
  process.stdout.write(`\r${kind.padEnd(6)} ${run}/${N}`);
}

for (let i = 1; i <= N; i++) {
  const h = await newHolder(i);
  holders.push(h);
  await measure(i, "erst", h);
}

// ---- Messreihe 2: Wiederverifikation am Folgetag (gleiche Adresse, gleicher Nullifier) ---
await networkHelpers.time.increase(DAY);
for (let i = 1; i <= N; i++) await measure(i, "wieder", holders[i - 1]);
process.stdout.write("\n");

// ---- Größen ---------------------------------------------------------------------------
const r1cs = await snarkjs.r1cs.info(BUILD + "kyc.r1cs");
const size = async (p: string) => (await stat(p)).size;
const sizes = {
  proofBytesSolidity: 8 * 32, // pA (2) + pB (4) + pC (2) Feldelemente à 32 Byte
  calldataBytesVerify: samples[0].calldataBytes,
  zkeyBytes: await size(DEFAULT_ARTIFACTS.zkey),
  wasmBytes: await size(DEFAULT_ARTIFACTS.wasm),
  verificationKeyBytes: await size(BUILD + "verification_key.json"),
  verifierRuntimeBytes: ((await publicClient.getCode({ address: verifier.address }))!.length - 2) / 2,
  kycGateRuntimeBytes: ((await publicClient.getCode({ address: gate.address }))!.length - 2) / 2,
};
const circuit = {
  constraints: r1cs.nConstraints,
  privateInputs: r1cs.nPrvInputs,
  publicInputs: r1cs.nPubInputs,
  outputs: r1cs.nOutputs,
  wires: r1cs.nVars,
};

// ---- Statistik ------------------------------------------------------------------------
// 95-%-Konfidenzintervall des Mittelwerts über die t-Verteilung (zweiseitig).
// t-Quantil per Cornish-Fisher-Näherung (für df ≥ 20 auf drei Nachkommastellen genau).
function t975(df: number) {
  const z = 1.959964;
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2);
}
function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const median = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  const t = n > 1 ? t975(n - 1) : 0;
  const half = (t * sd) / Math.sqrt(n);
  const r = (x: number) => Math.round(x * 100) / 100;
  return { n, mean: r(mean), sd: r(sd), median: r(median), min: r(s[0]), max: r(s[n - 1]), ci95: [r(mean - half), r(mean + half)] };
}
const pick = (kind: Sample["kind"], k: keyof Sample) => samples.filter((s) => s.kind === kind).map((s) => s[k] as number);
const summary = {
  provingMs: stats([...pick("erst", "provingMs"), ...pick("wieder", "provingMs")]),
  verifyOffchainMs: stats([...pick("erst", "verifyOffchainMs"), ...pick("wieder", "verifyOffchainMs")]),
  gasErstverifikation: stats(pick("erst", "gasUsed")),
  gasWiederverifikation: stats(pick("wieder", "gasUsed")),
  calldataGas: stats(pick("erst", "calldataGas")),
};

// ---- Umgebung und Ausgabe ---------------------------------------------------------------
const git = (c: string) => execSync(`git ${c}`, { cwd: ROOT }).toString().trim();
const pkg = async (p: string) => JSON.parse(await readFile(ROOT + p, "utf8")).version;
const environment = {
  date: new Date().toISOString(),
  gitCommit: git("rev-parse --short HEAD"),
  gitDirty: git("status --porcelain") !== "",
  cpu: os.cpus()[0].model,
  cpuCores: os.cpus().length,
  memoryGiB: Math.round(os.totalmem() / 2 ** 30),
  platform: `${os.platform()} ${os.release()} ${os.arch()}`,
  node: process.version,
  snarkjs: await pkg("contracts/node_modules/snarkjs/package.json"),
  hardhat: await pkg("contracts/node_modules/hardhat/package.json"),
  chain: "Hardhat-EDR (lokal, in-process)",
  hardfork,
  method: `Kaltstart separat, ${WARMUP} Aufwärmläufe verworfen, dann n=${N} Erst- und n=${N} Wiederverifikationen; ` +
    "Beweiszeit = snarkjs groth16.fullProve (Witness + Beweis), gemessen in HolderWallet.prove",
};
const result = { environment, circuit, sizes, deployGas, coldStartMs: Math.round(coldStartMs), summary, samples };

await mkdir(OUT, { recursive: true });
const stamp = environment.date.slice(0, 10);
await writeFile(`${OUT}groth16-local-${hardfork}-${stamp}.json`, JSON.stringify(result, null, 2) + "\n");
const cols = Object.keys(samples[0]) as (keyof Sample)[];
const csv = [cols.join(","), ...samples.map((s) => cols.map((c) => typeof s[c] === "number" ? Math.round((s[c] as number) * 100) / 100 : s[c]).join(","))];
await writeFile(`${OUT}groth16-local-${hardfork}-${stamp}.csv`, csv.join("\n") + "\n");

console.log(JSON.stringify({ circuit, sizes, deployGas, coldStartMs: result.coldStartMs, summary }, null, 2));
console.log(`\nGespeichert: benchmarks/results/groth16-local-${hardfork}-${stamp}.{json,csv}`);
await shutdown();

// ---- Hilfsfunktionen ------------------------------------------------------------------
async function deploymentGas(address: `0x${string}`) {
  // Deployment-Transaktion über den Block finden, in dem der Code erstmals existiert.
  const latest = await publicClient.getBlockNumber();
  for (let b = latest; b >= 0n; b--) {
    const block = await publicClient.getBlock({ blockNumber: b, includeTransactions: true });
    for (const tx of block.transactions) {
      const r = await publicClient.getTransactionReceipt({ hash: tx.hash });
      if (r.contractAddress?.toLowerCase() === address.toLowerCase()) return Number(r.gasUsed);
    }
  }
  throw new Error("Deployment nicht gefunden");
}

function toSnarkjsProof(c: GateCall) {
  const s = (x: bigint) => x.toString();
  return {
    protocol: "groth16", curve: "bn128",
    pi_a: [s(c.pA[0]), s(c.pA[1]), "1"],
    pi_b: [[s(c.pB[0][1]), s(c.pB[0][0])], [s(c.pB[1][1]), s(c.pB[1][0])], ["1", "0"]],
    pi_c: [s(c.pC[0]), s(c.pC[1]), "1"],
  };
}
