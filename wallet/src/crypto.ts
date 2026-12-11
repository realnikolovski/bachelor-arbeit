// Gemeinsame Kryptografie: Poseidon-Hash und EdDSA auf BabyJubJub (circomlibjs).
import { buildEddsa, buildPoseidon } from "circomlibjs";
import { randomBytes } from "node:crypto";

type Crypto = {
  eddsa: any;
  F: any;
  hash: (xs: bigint[]) => bigint;
};

let cached: Promise<Crypto> | undefined;

export function getCrypto(): Promise<Crypto> {
  cached ??= (async () => {
    const eddsa = await buildEddsa();
    const poseidon = await buildPoseidon();
    const F = poseidon.F;
    return { eddsa, F, hash: (xs: bigint[]) => F.toObject(poseidon(xs)) as bigint };
  })();
  return cached;
}

/** Zufälliges Geheimnis < 2^248 (liegt sicher im Skalarfeld von BN254). */
export function randomFieldElement(): bigint {
  return BigInt("0x" + randomBytes(31).toString("hex"));
}

export const toHex = (x: bigint) => "0x" + x.toString(16);
export const fromHex = (s: string) => BigInt(s);
