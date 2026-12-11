// Simulierte Ausstellerstelle (in der EUDI-Welt: PID-Provider bzw. Attestation-Provider).
// Prüft die Identität hier nicht – sie stellt nur aus, was ihr übergeben wird.
import { randomBytes } from "node:crypto";
import { getCrypto, toHex } from "./crypto.ts";
import { credentialHash, PROOF_TYPE, type KycCredential } from "./credential.ts";
import { dateToInt } from "./encoding.ts";

// Hinweis: keine Konstruktor-Parameter-Properties, da Node sie beim nativen
// TypeScript-Type-Stripping nicht unterstützt (Entwicklungslog 11.12.).
export class Issuer {
  readonly id: string;
  readonly name: string;
  readonly publicKey: { Ax: bigint; Ay: bigint };
  readonly #privateKey: Buffer;

  private constructor(id: string, name: string, privateKey: Buffer, publicKey: { Ax: bigint; Ay: bigint }) {
    this.id = id;
    this.name = name;
    this.#privateKey = privateKey;
    this.publicKey = publicKey;
  }

  static async create(opts: { id?: string; name?: string; privateKey?: Buffer } = {}) {
    const { eddsa, F } = await getCrypto();
    const privateKey = opts.privateKey ?? randomBytes(32);
    const [ax, ay] = eddsa.prv2pub(privateKey);
    return new Issuer(
      opts.id ?? "urn:zk-kyc:issuer:demo",
      opts.name ?? "Simulierte EUDI-Ausstellerstelle",
      privateKey,
      { Ax: F.toObject(ax), Ay: F.toObject(ay) },
    );
  }

  async issue(req: {
    birthDate: string;
    residenceCountry: string;
    holderCommitment: bigint;
    validFrom?: Date;
    validUntil: Date;
  }): Promise<KycCredential> {
    const { eddsa, F } = await getCrypto();
    const validFrom = req.validFrom ?? new Date();
    const unsigned = {
      validUntil: req.validUntil.toISOString(),
      credentialSubject: {
        birthDate: req.birthDate,
        residenceCountry: req.residenceCountry.toUpperCase(),
        holderCommitment: toHex(req.holderCommitment),
      },
    };
    if (dateToInt(req.birthDate) >= dateToInt(unsigned.validUntil)) {
      throw new Error("Ablaufdatum liegt vor dem Geburtsdatum");
    }
    const sig = eddsa.signPoseidon(this.#privateKey, F.e(await credentialHash(unsigned)));

    return {
      "@context": ["https://www.w3.org/ns/credentials/v2"],
      type: ["VerifiableCredential", "KycAttestation"],
      issuer: { id: this.id, name: this.name },
      validFrom: validFrom.toISOString(),
      ...unsigned,
      proof: {
        type: PROOF_TYPE,
        created: new Date().toISOString(),
        verificationMethod: { Ax: toHex(this.publicKey.Ax), Ay: toHex(this.publicKey.Ay) },
        proofPurpose: "assertionMethod",
        proofValue: {
          R8x: toHex(F.toObject(sig.R8[0])),
          R8y: toHex(F.toObject(sig.R8[1])),
          S: toHex(sig.S),
        },
      },
    };
  }
}
