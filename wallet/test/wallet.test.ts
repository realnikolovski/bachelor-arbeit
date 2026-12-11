// Tests für Ausstellerstelle und Wallet. Voraussetzung: `npm run build` in ../circuits.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as snarkjs from "snarkjs";
import {
  Issuer, HolderWallet, shutdown, verifyCredentialSignature, dateToInt, timestampToInt,
  countryToNumeric, EU_MEMBERS, type ProofRequest, type KycCredential,
} from "../src/index.ts";

const VKEY = JSON.parse(readFileSync(new URL("../../circuits/build/verification_key.json", import.meta.url), "utf8"));
const TODAY = 20261211;
const ADDRESS = "0x70997970C51812dc3A010C7d01b75e8d3dc79C88" as const;

let issuer: Issuer;
before(async () => { issuer = await Issuer.create(); });
after(shutdown);

async function walletWith(birthDate = "1999-04-15", residenceCountry = "DE", validUntil = "2031-01-01") {
  const w = HolderWallet.create();
  const vc = await issuer.issue({
    birthDate, residenceCountry, holderCommitment: await w.commitment(), validUntil: new Date(validUntil),
  });
  await w.receive(vc);
  return { w, vc };
}

const request = (over: Partial<ProofRequest> = {}): ProofRequest => ({
  issuerAx: issuer.publicKey.Ax, issuerAy: issuer.publicKey.Ay,
  minAgeYears: 18, scope: 0xC0FFEEn, address: ADDRESS, today: TODAY, ...over,
});

// ---------------- Kodierung ----------------

test("Datumskodierung: ISO → JJJJMMTT, ungültige Daten werden abgelehnt", () => {
  assert.equal(dateToInt("1999-04-15"), 19990415);
  assert.equal(dateToInt("2031-01-01T00:00:00.000Z"), 20310101);
  assert.equal(dateToInt("2024-02-29"), 20240229);
  assert.throws(() => dateToInt("2025-02-29"), /Kein gültiges Kalenderdatum/);
  assert.throws(() => dateToInt("15.04.1999"), /Ungültiges Datum/);
  assert.equal(timestampToInt(Date.UTC(2026, 11, 11, 23, 59, 59) / 1000), 20261211);
});

test("Ländercodes: 27 EU-Staaten, alpha-2 → numerisch wie im Circuit", () => {
  assert.equal(EU_MEMBERS.size, 27);
  assert.equal(countryToNumeric("de"), 276);
  assert.equal(EU_MEMBERS.has("CH"), false);
  assert.throws(() => countryToNumeric("XX"), /Unbekannter Ländercode/);
});

// ---------------- Ausstellung ----------------

test("Credential entspricht dem W3C-VC-2.0-Grundgerüst und ist gültig signiert", async () => {
  const { vc } = await walletWith();
  assert.deepEqual(vc["@context"], ["https://www.w3.org/ns/credentials/v2"]);
  assert.ok(vc.type.includes("VerifiableCredential"));
  assert.ok(vc.issuer.id && vc.validFrom && vc.validUntil);
  assert.equal(await verifyCredentialSignature(vc), true);
});

test("Credential enthält nur das Commitment, nicht das Holder-Geheimnis", async () => {
  const { w, vc } = await walletWith();
  const dir = await mkdtemp(join(tmpdir(), "zk-kyc-"));
  await w.save(join(dir, "w.json"));
  const secret = JSON.parse(readFileSync(join(dir, "w.json"), "utf8")).holderSecret;
  assert.ok(!JSON.stringify(vc).includes(secret.slice(2)));
});

test("Wallet lehnt manipuliertes Credential ab", async () => {
  const { vc } = await walletWith();
  const forged: KycCredential = structuredClone(vc);
  forged.credentialSubject.birthDate = "1990-01-01";
  await assert.rejects(HolderWallet.create().receive(forged), /Signatur des Credentials ungültig/);
});

test("Wallet lehnt Credential ab, das für ein anderes Geheimnis ausgestellt wurde", async () => {
  const { vc } = await walletWith();
  await assert.rejects(HolderWallet.create().receive(vc), /anderes Holder-Geheimnis/);
});

// ---------------- Vorprüfung ----------------

test("Vorprüfung liefert verständliche Gründe statt eines Circuit-Fehlers", async () => {
  const minor = (await walletWith("2010-01-01")).w;
  assert.deepEqual(minor.check(request()), ["Jünger als 18 Jahre"]);

  const swiss = (await walletWith("1999-04-15", "CH")).w;
  assert.deepEqual(swiss.check(request()), ["Wohnsitz nicht in der EU"]);

  const expired = (await walletWith("1999-04-15", "DE", "2026-12-10")).w;
  assert.deepEqual(expired.check(request()), ["Credential ist abgelaufen"]);

  const other = await Issuer.create();
  const ok = (await walletWith()).w;
  assert.deepEqual(ok.check(request({ issuerAx: other.publicKey.Ax, issuerAy: other.publicKey.Ay })),
    ["Credential stammt nicht von der geforderten Ausstellerstelle"]);

  await assert.rejects(minor.prove(request()), /Nachweis nicht möglich: Jünger als 18 Jahre/);
});

// ---------------- Beweis ----------------

test("Beweis wird erzeugt, verifiziert und enthält keine personenbezogenen Daten", async () => {
  const { w, vc } = await walletWith();
  const { call, publicSignals, provingTimeMs } = await w.prove(request());
  assert.equal(await snarkjs.groth16.verify(VKEY, publicSignals, unexport(call, publicSignals)), true);
  assert.ok(provingTimeMs > 0);

  const pii = [String(dateToInt(vc.credentialSubject.birthDate)), "276", String(dateToInt(vc.validUntil))];
  for (const v of pii) assert.ok(!publicSignals.includes(v), `öffentliches Signal enthält ${v}`);
  assert.equal(publicSignals[6], BigInt(ADDRESS).toString());
});

test("Wallet lässt sich speichern und wieder laden (gleicher Nullifier)", async () => {
  const { w } = await walletWith();
  const dir = await mkdtemp(join(tmpdir(), "zk-kyc-"));
  const file = join(dir, "wallet.json");
  await w.save(file);
  assert.equal((await stat(file)).mode & 0o777, 0o600);

  const restored = await HolderWallet.load(file);
  const [a, b] = [await w.prove(request()), await restored.prove(request())];
  assert.equal(a.call.nullifier, b.call.nullifier);
});

// Rückumwandlung der Solidity-Calldata in das snarkjs-Proof-Format (pi_b ist dort vertauscht).
function unexport(c: { pA: bigint[]; pB: bigint[][]; pC: bigint[] }, _pub: string[]) {
  const s = (x: bigint) => x.toString();
  return {
    protocol: "groth16", curve: "bn128",
    pi_a: [s(c.pA[0]), s(c.pA[1]), "1"],
    pi_b: [[s(c.pB[0][1]), s(c.pB[0][0])], [s(c.pB[1][1]), s(c.pB[1][0])], ["1", "0"]],
    pi_c: [s(c.pC[0]), s(c.pC[1]), "1"],
  };
}
