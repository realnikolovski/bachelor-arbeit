// Wallet des Holders: verwahrt Geheimnis und Credential, erzeugt Beweise lokal.
// Personenbezogene Daten verlassen die Wallet nie – nach außen gehen nur Beweis und
// öffentliche Signale (Nullifier, Datum).
import { readFile, writeFile } from "node:fs/promises";
import * as snarkjs from "snarkjs";
import { getCrypto, randomFieldElement, toHex } from "./crypto.ts";
import { circuitAttributes, verifyCredentialSignature, type KycCredential } from "./credential.ts";
import { EU_MEMBERS } from "./encoding.ts";

const BUILD = new URL("../../circuits/build/", import.meta.url).pathname;
export const DEFAULT_ARTIFACTS = { wasm: BUILD + "kyc_js/kyc.wasm", zkey: BUILD + "kyc.zkey" };

/** Was die prüfende Anwendung (der Contract) vorgibt. */
export type ProofRequest = {
  issuerAx: bigint;
  issuerAy: bigint;
  minAgeYears: number;
  scope: bigint;
  address: `0x${string}`; // Adresse, die den Beweis einreichen wird
  today: number;          // JJJJMMTT, sollte aus der Blockzeit stammen
};

/** Argumente für KYCGate.verify(). */
export type GateCall = {
  pA: [bigint, bigint];
  pB: [[bigint, bigint], [bigint, bigint]];
  pC: [bigint, bigint];
  nullifier: bigint;
  currentDate: bigint;
};

export type ProofResult = { call: GateCall; publicSignals: string[]; provingTimeMs: number };

export class HolderWallet {
  readonly #secret: bigint;
  #credential: KycCredential | undefined;

  private constructor(secret: bigint) {
    this.#secret = secret;
  }

  static create() {
    return new HolderWallet(randomFieldElement());
  }

  /** Commitment, das die Ausstellerstelle ins Credential schreibt. Das Geheimnis bleibt hier. */
  async commitment(): Promise<bigint> {
    const { hash } = await getCrypto();
    return hash([this.#secret]);
  }

  /** Nimmt ein Credential an, wenn Signatur und Holder-Bindung stimmen. */
  async receive(vc: KycCredential): Promise<void> {
    if (!(await verifyCredentialSignature(vc))) throw new Error("Signatur des Credentials ungültig");
    if (BigInt(vc.credentialSubject.holderCommitment) !== (await this.commitment())) {
      throw new Error("Credential ist an ein anderes Holder-Geheimnis gebunden");
    }
    this.#credential = vc;
  }

  get storedCredential(): KycCredential | undefined {
    return this.#credential;
  }

  /**
   * Prüft die Bedingungen vorab ohne Beweis, um verständliche Fehlermeldungen zu liefern.
   * Das Circuit würde in diesen Fällen ohnehin keinen Beweis erzeugen.
   */
  check(req: ProofRequest): string[] {
    const vc = this.#credential;
    if (!vc) return ["Kein Credential vorhanden"];
    const a = circuitAttributes(vc);
    const problems: string[] = [];
    if (BigInt(vc.proof.verificationMethod.Ax) !== req.issuerAx ||
        BigInt(vc.proof.verificationMethod.Ay) !== req.issuerAy) {
      problems.push("Credential stammt nicht von der geforderten Ausstellerstelle");
    }
    if (a.birthDate + req.minAgeYears * 10000 > req.today) problems.push(`Jünger als ${req.minAgeYears} Jahre`);
    if (req.today > a.expiryDate) problems.push("Credential ist abgelaufen");
    if (!EU_MEMBERS.has(vc.credentialSubject.residenceCountry)) problems.push("Wohnsitz nicht in der EU");
    return problems;
  }

  async prove(req: ProofRequest, artifacts = DEFAULT_ARTIFACTS): Promise<ProofResult> {
    const problems = this.check(req);
    if (problems.length) throw new Error("Nachweis nicht möglich: " + problems.join("; "));
    const vc = this.#credential!;
    const a = circuitAttributes(vc);

    const input = {
      issuerAx: req.issuerAx.toString(),
      issuerAy: req.issuerAy.toString(),
      currentDate: req.today.toString(),
      minAgeYears: req.minAgeYears.toString(),
      scope: req.scope.toString(),
      boundAddress: BigInt(req.address).toString(),
      birthDate: a.birthDate.toString(),
      residenceCountry: a.residenceCountry.toString(),
      expiryDate: a.expiryDate.toString(),
      holderSecret: this.#secret.toString(),
      sigR8x: BigInt(vc.proof.proofValue.R8x).toString(),
      sigR8y: BigInt(vc.proof.proofValue.R8y).toString(),
      sigS: BigInt(vc.proof.proofValue.S).toString(),
    };

    const t0 = performance.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, artifacts.wasm, artifacts.zkey);
    const provingTimeMs = performance.now() - t0;

    const calldata = await snarkjs.groth16.exportSolidityCallData(proof, publicSignals);
    const [pA, pB, pC] = JSON.parse(`[${calldata}]`, (_k, v) => (typeof v === "string" ? BigInt(v) : v));
    return {
      call: { pA, pB, pC, nullifier: BigInt(publicSignals[0]), currentDate: BigInt(publicSignals[3]) },
      publicSignals,
      provingTimeMs,
    };
  }

  // ---- Speicherung (Prototyp: unverschlüsselte JSON-Datei, siehe ADR-0005) ----

  async save(path: string): Promise<void> {
    const data = { version: 1, holderSecret: toHex(this.#secret), credential: this.#credential ?? null };
    await writeFile(path, JSON.stringify(data, null, 2), { mode: 0o600 });
  }

  static async load(path: string): Promise<HolderWallet> {
    const data = JSON.parse(await readFile(path, "utf8"));
    const w = new HolderWallet(BigInt(data.holderSecret));
    if (data.credential) await w.receive(data.credential);
    return w;
  }
}

/** snarkjs hält Worker-Threads offen; vor Prozessende aufrufen. */
export async function shutdown() {
  await (globalThis as any).curve_bn128?.terminate();
}
