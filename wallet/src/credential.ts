// Datenmodell des KYC-Credentials nach W3C Verifiable Credentials Data Model 2.0.
// Abweichung (ADR-0005): Der Proof-Typ ist eine eigene EdDSA-Poseidon-Signatur und keine
// standardisierte Data-Integrity-Cryptosuite, damit das Circuit sie prüfen kann.
import { getCrypto } from "./crypto.ts";
import { countryToNumeric, dateToInt } from "./encoding.ts";

export const PROOF_TYPE = "ZkKycEdDSAPoseidon";

export type KycSubject = {
  birthDate: string;         // ISO-Datum, z. B. "1999-04-15"
  residenceCountry: string;  // ISO 3166-1 alpha-2, z. B. "DE"
  holderCommitment: string;  // Poseidon(holderSecret) als Hex
};

export type KycCredential = {
  "@context": string[];
  type: string[];
  issuer: { id: string; name: string };
  validFrom: string;
  validUntil: string;
  credentialSubject: KycSubject;
  proof: {
    type: typeof PROOF_TYPE;
    created: string;
    verificationMethod: { Ax: string; Ay: string }; // öffentlicher BabyJubJub-Schlüssel
    proofPurpose: "assertionMethod";
    proofValue: { R8x: string; R8y: string; S: string };
  };
};

/** Die Zahlen, über die der Issuer signiert und die das Circuit privat erhält. */
export function circuitAttributes(vc: Pick<KycCredential, "credentialSubject" | "validUntil">) {
  return {
    birthDate: dateToInt(vc.credentialSubject.birthDate),
    residenceCountry: countryToNumeric(vc.credentialSubject.residenceCountry),
    expiryDate: dateToInt(vc.validUntil),
    holderCommitment: BigInt(vc.credentialSubject.holderCommitment),
  };
}

/** Poseidon(birthDate, residenceCountry, expiryDate, holderCommitment) – identisch zum Circuit. */
export async function credentialHash(vc: Pick<KycCredential, "credentialSubject" | "validUntil">) {
  const { hash } = await getCrypto();
  const a = circuitAttributes(vc);
  return hash([BigInt(a.birthDate), BigInt(a.residenceCountry), BigInt(a.expiryDate), a.holderCommitment]);
}

/** Prüft die Issuer-Signatur außerhalb des Circuits (z. B. beim Empfang in der Wallet). */
export async function verifyCredentialSignature(vc: KycCredential): Promise<boolean> {
  if (vc.proof?.type !== PROOF_TYPE) return false;
  const { eddsa, F } = await getCrypto();
  try {
    const msg = F.e(await credentialHash(vc));
    const pub = [F.e(BigInt(vc.proof.verificationMethod.Ax)), F.e(BigInt(vc.proof.verificationMethod.Ay))];
    const sig = {
      R8: [F.e(BigInt(vc.proof.proofValue.R8x)), F.e(BigInt(vc.proof.proofValue.R8y))],
      S: BigInt(vc.proof.proofValue.S),
    };
    return eddsa.verifyPoseidon(msg, sig, pub);
  } catch {
    return false;
  }
}
