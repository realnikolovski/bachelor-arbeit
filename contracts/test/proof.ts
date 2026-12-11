// Erzeugt echte Groth16-Beweise mit den Artefakten aus ../circuits/build.
// Der simulierte Issuer stammt aus den Circuit-Tests, damit es nur eine Implementierung gibt.
import * as snarkjs from "snarkjs";
import { setup, WASM, ZKEY, type Attributes } from "../../circuits/test/helpers.ts";

export type Issuer = Awaited<ReturnType<typeof setup>>;
export { setup as createIssuer, type Attributes };

export type GateCall = {
  pA: [bigint, bigint];
  pB: [[bigint, bigint], [bigint, bigint]];
  pC: [bigint, bigint];
  nullifier: bigint;
  currentDate: bigint;
};

export async function prove(
  issuer: Issuer,
  opts: {
    attrs: Attributes;
    holderSecret: bigint;
    currentDate: number;
    scope: bigint;
    boundAddress: `0x${string}`;
    minAgeYears?: number;
    signWith?: Buffer; // anderer Issuer-Schlüssel (für Negativtests)
  },
): Promise<GateCall> {
  const sig = issuer.issue(opts.attrs, opts.holderSecret, opts.signWith);
  const pubKey = opts.signWith ? issuer.eddsa.prv2pub(opts.signWith) : undefined;
  const input = issuer.circuitInput({
    attrs: opts.attrs,
    holderSecret: opts.holderSecret,
    sig,
    currentDate: opts.currentDate,
    minAgeYears: opts.minAgeYears,
    scope: opts.scope,
    boundAddress: BigInt(opts.boundAddress),
    pubKey,
  });
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
  // snarkjs liefert die Argumente bereits in der Reihenfolge des Solidity-Verifiers
  // (inkl. vertauschter Koordinaten von pi_b).
  const calldata = await snarkjs.groth16.exportSolidityCallData(proof, publicSignals);
  const [pA, pB, pC] = JSON.parse(`[${calldata}]`, (_k, v) =>
    typeof v === "string" ? BigInt(v) : v,
  );
  return {
    pA, pB, pC,
    nullifier: BigInt(publicSignals[0]),
    currentDate: BigInt(publicSignals[3]),
  };
}

export async function shutdown() {
  // snarkjs hält Worker-Threads offen (siehe Entwicklungslog)
  await (globalThis as any).curve_bn128?.terminate();
}
