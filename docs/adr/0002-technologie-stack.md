# ADR-0002: Technologie-Stack des Prototyps

- **Status:** akzeptiert
- **Datum:** 2026-12-03
- **Betrifft:** circuits, contracts, wallet, stark

## Kontext

Das Exposé fordert einen ZK-Circuit für Attributnachweise (Alter ≥ 18, EU-Wohnsitz) mit
Nullifier, einen On-Chain-Verifier auf einem Ethereum-Testnetz, eine simulierte EUDI-Wallet
mit W3C Verifiable Credentials sowie einen Vergleich Groth16 vs. zk-STARK.

## Entscheidung

| Bereich | Technologie |
|---|---|
| SNARK-Circuit | Circom 2 + snarkjs (Groth16; ~~PLONK als Zusatzmessung~~ gestrichen, siehe Nachtrag 2026-12-15) |
| Smart Contracts | Solidity, Hardhat, TypeScript-Tests, Testnetz Sepolia |
| Wallet/Issuer | TypeScript (Node.js), W3C VC Data Model 2.0 |
| STARK | RISC Zero (Rust), identische Prüflogik |

## Betrachtete Alternativen

| Option | Vorteile | Nachteile |
|---|---|---|
| Hardhat | eine Sprache (TS) für Tests, Wallet und Proofs; Gas-Reporter | langsamere Tests |
| Foundry | schnelle Solidity-Tests, präzise Gasmessung | zweite Toolchain neben TS |
| Noir statt Circom | modernere Sprache | Exposé nennt Circom/snarkjs; weniger Literatur |
| Cairo statt RISC Zero | native STARK-Sprache | neue Sprache; RISC Zero erlaubt Rust |

## Konsequenzen

- STARK-Teil ist das größte Zeitrisiko → Timebox bis 2026-12-14; danach Fallback auf Literaturwerte (wird im Entwicklungslog dokumentiert).
- ~~Unterschiedliche Hash-Funktionen (Poseidon in Circom vs. SHA-256 in RISC Zero) erschweren den 1:1-Vergleich; muss in Kap. 5 diskutiert werden.~~ **Überholt, siehe Nachtrag.**

## Nachtrag 2026-12-14: Hashfunktion im STARK-Teil

Der RISC-Zero-Gast verwendet ebenfalls Poseidon (circom-kompatibel) und BabyJubJub, nicht SHA-256.
Damit beweisen beide Systeme exakt dieselbe Aussage und liefern denselben Nullifier. Der Preis ist
eine deutlich längere STARK-Beweiszeit, weil diese Operationen im Gast nicht beschleunigt sind.
Begründung und Folgen in ADR-0008.

## Nachtrag 2026-12-15: PLONK-Zusatzmessung gestrichen

Die optionale PLONK-Messung wird nicht umgesetzt. Die Forschungsfrage (TF3) vergleicht Groth16 mit einem
transparenten Verfahren; diese Rolle übernimmt der zk-STARK (ADR-0008). PLONK hätte ein universelles statt
eines circuitspezifischen Setups gezeigt, aber weiterhin Pairings und ein Trusted Setup vorausgesetzt.
Den Aufwand (Setup, zweiter Verifier, Messreihe, Tabellen) rechtfertigt das kurz vor dem Code-Freeze nicht.
Folge: Die Arbeit erwähnt PLONK höchstens als Ausblick, nicht als Messergebnis.
