// Hilfsfunktionen: simulierter Issuer (signiert Credential) und Eingaben für das Circuit.
import { buildEddsa, buildPoseidon } from "circomlibjs";
import { randomBytes } from "node:crypto";

export const BUILD = new URL("../build/", import.meta.url).pathname;
export const WASM = BUILD + "kyc_js/kyc.wasm";
export const ZKEY = BUILD + "kyc.zkey";
export const VKEY = BUILD + "verification_key.json";

export type Attributes = {
  birthDate: number | bigint;   // JJJJMMTT (bigint nur für Überlauf-Tests)
  residenceCountry: number;     // ISO 3166-1 numerisch
  expiryDate: number | bigint;  // JJJJMMTT
};

export async function setup() {
  const eddsa = await buildEddsa();
  const poseidon = await buildPoseidon();
  const F = poseidon.F;
  const hash = (xs: bigint[]): bigint => F.toObject(poseidon(xs));

  const issuerPrivKey = randomBytes(32);
  const issuerPubKey = eddsa.prv2pub(issuerPrivKey);

  // Zufälliges Holder-Geheimnis im Skalarfeld (< 2^248 genügt)
  const newHolderSecret = (): bigint => BigInt("0x" + randomBytes(31).toString("hex"));

  function issue(attrs: Attributes, holderSecret: bigint, privKey = issuerPrivKey) {
    const holderCommitment = hash([holderSecret]);
    const msg = hash([
      BigInt(attrs.birthDate),
      BigInt(attrs.residenceCountry),
      BigInt(attrs.expiryDate),
      holderCommitment,
    ]);
    const sig = eddsa.signPoseidon(privKey, F.e(msg));
    return {
      R8x: F.toObject(sig.R8[0]) as bigint,
      R8y: F.toObject(sig.R8[1]) as bigint,
      S: sig.S as bigint,
    };
  }

  function circuitInput(opts: {
    attrs: Attributes;
    holderSecret: bigint;
    sig: { R8x: bigint; R8y: bigint; S: bigint };
    currentDate: number | bigint;
    minAgeYears?: number;
    scope: bigint;
    boundAddress?: bigint;
    pubKey?: typeof issuerPubKey;
  }) {
    const pk = opts.pubKey ?? issuerPubKey;
    return {
      issuerAx: F.toObject(pk[0]).toString(),
      issuerAy: F.toObject(pk[1]).toString(),
      currentDate: opts.currentDate.toString(),
      minAgeYears: (opts.minAgeYears ?? 18).toString(),
      scope: opts.scope.toString(),
      boundAddress: (opts.boundAddress ?? 0x1111111111111111111111111111111111111111n).toString(),
      birthDate: opts.attrs.birthDate.toString(),
      residenceCountry: opts.attrs.residenceCountry.toString(),
      expiryDate: opts.attrs.expiryDate.toString(),
      holderSecret: opts.holderSecret.toString(),
      sigR8x: opts.sig.R8x.toString(),
      sigR8y: opts.sig.R8y.toString(),
      sigS: opts.sig.S.toString(),
    };
  }

  return { eddsa, hash, issue, circuitInput, newHolderSecret, issuerPubKey };
}
