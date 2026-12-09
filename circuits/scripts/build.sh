#!/usr/bin/env bash
# Kompiliert das Circuit und führt das Groth16-Setup aus.
# Ausgabe: build/  (wasm, r1cs, zkey, verification_key.json, Groth16Verifier.sol)
#
# ACHTUNG: Die Powers-of-Tau-Phase wird hier lokal mit einem einzigen Beitrag erzeugt.
# Das ist für Tests und Messungen ausreichend, aber NICHT vertrauenswürdig für den
# Produktivbetrieb (wer die Zufallswerte kennt, kann Beweise fälschen). Siehe ADR-0003.
set -euo pipefail
cd "$(dirname "$0")/.."

CIRCUIT=kyc
PTAU_POWER=${PTAU_POWER:-14}
OUT=build
SNARKJS="npx --no-install snarkjs"
CIRCOM=${CIRCOM:-circom}

mkdir -p "$OUT"

echo "==> Kompiliere $CIRCUIT.circom"
$CIRCOM "src/$CIRCUIT.circom" --r1cs --wasm --sym -o "$OUT"
$SNARKJS r1cs info "$OUT/$CIRCUIT.r1cs"

PTAU="$OUT/pot${PTAU_POWER}_final.ptau"
if [[ ! -f "$PTAU" ]]; then
  echo "==> Powers of Tau (2^$PTAU_POWER, lokal, 1 Beitrag)"
  $SNARKJS powersoftau new bn128 "$PTAU_POWER" "$OUT/pot_0000.ptau"
  $SNARKJS powersoftau contribute "$OUT/pot_0000.ptau" "$OUT/pot_0001.ptau" \
    --name="lokaler Beitrag" -e="$(head -c 64 /dev/urandom | xxd -p | tr -d '\n')"
  $SNARKJS powersoftau prepare phase2 "$OUT/pot_0001.ptau" "$PTAU"
  rm -f "$OUT/pot_0000.ptau" "$OUT/pot_0001.ptau"
fi

echo "==> Groth16 Setup (Phase 2)"
$SNARKJS groth16 setup "$OUT/$CIRCUIT.r1cs" "$PTAU" "$OUT/${CIRCUIT}_0000.zkey"
$SNARKJS zkey contribute "$OUT/${CIRCUIT}_0000.zkey" "$OUT/$CIRCUIT.zkey" \
  --name="lokaler Beitrag" -e="$(head -c 64 /dev/urandom | xxd -p | tr -d '\n')"
rm -f "$OUT/${CIRCUIT}_0000.zkey"

$SNARKJS zkey export verificationkey "$OUT/$CIRCUIT.zkey" "$OUT/verification_key.json"
$SNARKJS zkey export solidityverifier "$OUT/$CIRCUIT.zkey" "$OUT/Groth16Verifier.sol"

echo "==> Fertig: $OUT/"
