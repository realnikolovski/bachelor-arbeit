// Erzeugt Testvektoren für die Rust-Prüflogik mit der echten Wallet (circomlibjs).
// Bei gültigen Fällen wird der Nullifier zusätzlich aus einem echten Groth16-Beweis übernommen,
// damit beide Implementierungen nachweislich dasselbe berechnen.
//   node stark/scripts/vectors.ts   (aus dem Repo-Wurzelordner; wallet/ muss installiert sein)
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HolderWallet, Issuer, circuitAttributes, shutdown } from "../../wallet/src/index.ts";

const OUT = new URL("../testdata/vectors.json", import.meta.url).pathname;
const TODAY = 20261214;
const SCOPE = 123456789n;
const ADDRESS = "0x1111111111111111111111111111111111111111" as const;

const issuer = await Issuer.create();
const other = await Issuer.create();

async function makeCase(name: string, opts: {
  birthDate?: string; country?: string; validUntil?: string; signer?: Issuer; tamper?: boolean;
  expect: "ok" | "InvalidSignature" | "TooYoung" | "Expired" | "NotEu";
}) {
  const wallet = HolderWallet.create();
  const vc = await (opts.signer ?? issuer).issue({
    birthDate: opts.birthDate ?? "1999-04-15",
    residenceCountry: opts.country ?? "DE",
    holderCommitment: await wallet.commitment(),
    validUntil: new Date(opts.validUntil ?? "2031-01-01T00:00:00Z"),
  });
  // Geheimnis über die Speicherfunktion auslesen (nur für Testvektoren)
  const dir = await mkdtemp(join(tmpdir(), "zk-kyc-vec-"));
  await wallet.save(join(dir, "w.json"));
  const secret = BigInt(JSON.parse(await readFile(join(dir, "w.json"), "utf8")).holderSecret);

  const a = circuitAttributes(vc);
  const input = {
    issuerAx: issuer.publicKey.Ax.toString(),
    issuerAy: issuer.publicKey.Ay.toString(),
    currentDate: TODAY,
    minAgeYears: 18,
    scope: SCOPE.toString(),
    boundAddress: BigInt(ADDRESS).toString(),
    birthDate: a.birthDate + (opts.tamper ? 1 : 0), // manipuliertes Attribut
    residenceCountry: a.residenceCountry,
    expiryDate: a.expiryDate,
    holderSecret: secret.toString(),
    sigR8x: BigInt(vc.proof.proofValue.R8x).toString(),
    sigR8y: BigInt(vc.proof.proofValue.R8y).toString(),
    sigS: BigInt(vc.proof.proofValue.S).toString(),
  };

  let nullifier: string | null = null;
  if (opts.expect === "ok") {
    await wallet.receive(vc);
    const { publicSignals } = await wallet.prove({
      issuerAx: issuer.publicKey.Ax, issuerAy: issuer.publicKey.Ay, minAgeYears: 18,
      scope: SCOPE, address: ADDRESS, today: TODAY,
    });
    nullifier = publicSignals[0]; // aus dem Groth16-Beweis
  }
  return { name, expect: opts.expect, nullifier, input };
}

const cases = [
  await makeCase("gültig 1", { expect: "ok" }),
  await makeCase("gültig 2 (Frankreich)", { country: "FR", expect: "ok" }),
  await makeCase("gültig 3 (genau 18 heute)", { birthDate: "2008-12-14", expect: "ok" }),
  await makeCase("Attribut manipuliert", { tamper: true, expect: "InvalidSignature" }),
  await makeCase("fremder Issuer", { signer: other, expect: "InvalidSignature" }),
  await makeCase("einen Tag zu jung", { birthDate: "2008-12-15", expect: "TooYoung" }),
  await makeCase("abgelaufen", { validUntil: "2026-12-13T00:00:00Z", expect: "Expired" }),
  await makeCase("Schweiz", { country: "CH", expect: "NotEu" }),
];
await writeFile(OUT, JSON.stringify(cases, null, 2) + "\n");
console.log(`${cases.length} Testvektoren → stark/testdata/vectors.json`);
await shutdown();
