// Tests des KYC-Circuits. Voraussetzung: `npm run build`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import * as snarkjs from "snarkjs";
import { setup, WASM, ZKEY, VKEY, type Attributes } from "./helpers.ts";

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup(); });
// snarkjs hält Worker-Threads der Kurve offen; ohne terminate() beendet sich der Prozess nicht.
after(async () => { await (globalThis as any).curve_bn128?.terminate(); });

const TODAY = 20261209;
const SCOPE = 0xC0FFEEn;
const ADULT_DE: Attributes = { birthDate: 19990415, residenceCountry: 276, expiryDate: 20310101 };

// Erwartet, dass die Witness-Berechnung an einer Constraint scheitert.
async function assertRejected(input: Record<string, string>) {
  await assert.rejects(
    snarkjs.wtns.calculate(input, WASM, { type: "mem" }),
    /Assert Failed|Error in template/,
  );
}

function valid(attrs = ADULT_DE, extra: Partial<Parameters<typeof h.circuitInput>[0]> = {}) {
  const holderSecret = h.newHolderSecret();
  const sig = h.issue(attrs, holderSecret);
  return h.circuitInput({ attrs, holderSecret, sig, currentDate: TODAY, scope: SCOPE, ...extra });
}

test("gültiger Nachweis: Proof wird erzeugt und verifiziert", async () => {
  const input = valid();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
  const vkey = JSON.parse(readFileSync(VKEY, "utf8"));
  assert.equal(await snarkjs.groth16.verify(vkey, publicSignals, proof), true);

  // Reihenfolge: Ausgaben zuerst, dann öffentliche Eingaben
  const expectedNullifier = h.hash([BigInt(input.holderSecret), SCOPE]);
  assert.deepEqual(publicSignals, [
    expectedNullifier.toString(), input.issuerAx, input.issuerAy,
    input.currentDate, input.minAgeYears, input.scope, input.boundAddress,
  ]);
  // Keine privaten Attribute in den öffentlichen Signalen
  for (const secret of [input.birthDate, input.residenceCountry, input.holderSecret]) {
    assert.ok(!publicSignals.includes(secret));
  }
});

test("manipulierte öffentliche Signale werden vom Verifier abgelehnt", async () => {
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(valid(), WASM, ZKEY);
  const vkey = JSON.parse(readFileSync(VKEY, "utf8"));
  const tampered = [...publicSignals];
  tampered[4] = "16"; // minAgeYears 18 → 16
  assert.equal(await snarkjs.groth16.verify(vkey, tampered, proof), false);
});

test("Adressbindung: Beweis für Adresse A ist mit Adresse B ungültig (Front-Running)", async () => {
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(valid(), WASM, ZKEY);
  const vkey = JSON.parse(readFileSync(VKEY, "utf8"));
  const stolen = [...publicSignals];
  stolen[6] = (0x2222222222222222222222222222222222222222n).toString();
  assert.equal(await snarkjs.groth16.verify(vkey, stolen, proof), false);
});

test("Volljährigkeit: genau am 18. Geburtstag gültig", async () => {
  await snarkjs.wtns.calculate(valid({ ...ADULT_DE, birthDate: 20081209 }), WASM, { type: "mem" });
});

test("Volljährigkeit: einen Tag vor dem 18. Geburtstag abgelehnt", async () => {
  await assertRejected(valid({ ...ADULT_DE, birthDate: 20081210 }));
});

test("Volljährigkeit: am 29.02. Geborene gelten ab 01.03. als volljährig", async () => {
  const leap: Attributes = { ...ADULT_DE, birthDate: 20080229 };
  await assertRejected(valid(leap, { currentDate: 20260228 }));
  await snarkjs.wtns.calculate(valid(leap, { currentDate: 20260301 }), WASM, { type: "mem" });
});

test("EU-Wohnsitz: alle 27 Mitgliedstaaten akzeptiert", async () => {
  const eu = [40, 56, 100, 191, 196, 203, 208, 233, 246, 250, 276, 300, 348, 372, 380,
              428, 440, 442, 470, 528, 616, 620, 642, 703, 705, 724, 752];
  assert.equal(eu.length, 27);
  for (const c of eu) {
    await snarkjs.wtns.calculate(valid({ ...ADULT_DE, residenceCountry: c }), WASM, { type: "mem" });
  }
});

test("EU-Wohnsitz: Nicht-EU-Staaten abgelehnt (CH, NO, GB, US, 0)", async () => {
  for (const c of [756, 578, 826, 840, 0]) {
    await assertRejected(valid({ ...ADULT_DE, residenceCountry: c }));
  }
});

test("abgelaufenes Credential wird abgelehnt", async () => {
  await assertRejected(valid({ ...ADULT_DE, expiryDate: 20261208 }));
});

test("Credential eines fremden Issuers wird abgelehnt", async () => {
  const holderSecret = h.newHolderSecret();
  const sig = h.issue(ADULT_DE, holderSecret, randomBytes(32)); // anderer Schlüssel
  await assertRejected(h.circuitInput({ attrs: ADULT_DE, holderSecret, sig, currentDate: TODAY, scope: SCOPE }));
});

test("nachträglich geändertes Geburtsdatum bricht die Signatur", async () => {
  const holderSecret = h.newHolderSecret();
  const minor = { ...ADULT_DE, birthDate: 20120101 };
  const sig = h.issue(minor, holderSecret);
  await assertRejected(h.circuitInput({ attrs: ADULT_DE, holderSecret, sig, currentDate: TODAY, scope: SCOPE }));
});

test("fremdes Holder-Geheimnis passt nicht zum Credential", async () => {
  const sig = h.issue(ADULT_DE, h.newHolderSecret());
  await assertRejected(h.circuitInput({
    attrs: ADULT_DE, holderSecret: h.newHolderSecret(), sig, currentDate: TODAY, scope: SCOPE,
  }));
});

// Feldüberlauf: p - 1 wäre ohne Bereichsprüfung ein „negatives“ Datum, das jeden Vergleich besteht
// (z. B. Geburtsdatum p - 1 + 180000 ≡ 179999 ≤ heute). Der Issuer signiert hier den Überlaufwert selbst,
// damit die Signatur gültig ist und der Test genau die Bereichsprüfung trifft. Erwartet wird ein Abbruch
// in der Zeile des jeweiligen Num2Bits(32) in kyc.circom (Zeilennummer wird dort nachgeschlagen).
const P = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const CIRCUIT_SRC = readFileSync(new URL("../src/kyc.circom", import.meta.url), "utf8").split("\n");
const lineOf = (marker: string) => CIRCUIT_SRC.findIndex((l) => l.includes(marker)) + 1;

async function assertRangeCheck(input: Record<string, string>, marker: string) {
  const line = lineOf(marker);
  assert.ok(line > 0, `Bereichsprüfung ${marker} nicht im Circuit gefunden`);
  await assert.rejects(
    snarkjs.wtns.calculate(input, WASM, { type: "mem" }),
    new RegExp(`Num2Bits_\\d+ line: \\d+\\s+Error in template KycProof_\\d+ line: ${line}\\b`),
  );
}

function signedWith(attrs: Attributes, currentDate: number | bigint = TODAY) {
  const holderSecret = h.newHolderSecret();
  return h.circuitInput({ attrs, holderSecret, sig: h.issue(attrs, holderSecret), currentDate, scope: SCOPE });
}

test("Feldüberlauf: Geburtsdatum p − 1 scheitert an der Bereichsprüfung, nicht an der Signatur", async () => {
  await assertRangeCheck(signedWith({ ...ADULT_DE, birthDate: P - 1n }), "rBirth.in");
});

test("Feldüberlauf: Ablaufdatum p − 1 scheitert an der Bereichsprüfung", async () => {
  await assertRangeCheck(signedWith({ ...ADULT_DE, expiryDate: P - 1n }), "rExpiry.in");
});

test("Feldüberlauf: aktuelles Datum p − 1 scheitert an der Bereichsprüfung", async () => {
  await assertRangeCheck(signedWith(ADULT_DE, P - 1n), "rNow.in");
});

test("Nullifier: gleich für gleichen Holder und Scope, verschieden je Scope", async () => {
  const s = h.newHolderSecret();
  assert.equal(h.hash([s, 1n]), h.hash([s, 1n]));
  assert.notEqual(h.hash([s, 1n]), h.hash([s, 2n]));
});
