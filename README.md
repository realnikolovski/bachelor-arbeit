# DSGVO-konformes KYC für dezentrale Finanzprotokolle

Prototyp zur Bachelorarbeit (B.Sc. Informatik, IU Internationale Hochschule).

> **Design und Evaluation eines Zero-Knowledge-Proof-Systems auf Basis von EUDI-Wallet-konformen Verifiable Credentials**

Der Prototyp zeigt, wie Nutzer:innen eines DeFi-Protokolls KYC-relevante Eigenschaften
(Volljährigkeit, Wohnsitz in der EU) nachweisen, **ohne personenbezogene Daten on-chain
preiszugeben**. Ein Zero-Knowledge-Proof wird lokal aus einem W3C Verifiable Credential
erzeugt und von einem Smart Contract geprüft; ein Nullifier verhindert Mehrfachnutzung.

## Architektur

| Schicht | Komponente | Ordner |
|---|---|---|
| Off-Chain | Simulierte EUDI-Ausstellerstelle (W3C VC Data Model 2.0) | `wallet/` |
| Lokal | Wallet-Simulation, Proof-Erzeugung (Circom/Groth16) | `wallet/`, `circuits/` |
| On-Chain | Groth16-Verifier + `KYCGate`-Contract (Sepolia) | `contracts/` |
| Vergleich | Gleiche Prüflogik als zk-STARK (RISC Zero) | `stark/` |
| Messungen | Benchmarks Proof-Zeit, Gas, Proof-Größe | `benchmarks/` |

## Dokumentation

- [`docs/adr/`](docs/adr/) – Architecture Decision Records
- [`docs/ENTWICKLUNGSLOG.md`](docs/ENTWICKLUNGSLOG.md) – offenes Protokoll zu Problemen, Fehlschlägen und Fehlinformationen
- [`docs/DISCLAIMER.md`](docs/DISCLAIMER.md) – Hinweis zum Einsatz von KI-Hilfsmitteln

## Voraussetzungen

- Node.js ≥ 20, npm
- Circom 2.2.2 (snarkjs kommt über npm)
- Rust (für `stark/`)

## Schnellstart: Circuit

```bash
cargo install --locked --git https://github.com/iden3/circom.git --tag v2.2.2 circom
cd circuits
npm install
npm run build   # Kompilieren + Groth16-Setup (ca. 4 min beim ersten Mal)
npm test        # 13 Tests: gültige und manipulierte Nachweise
```

Weitere Anleitungen folgen in den jeweiligen Unterordnern.

## Hinweis

Forschungsprototyp, **nicht für den Produktivbetrieb** geeignet. Der Trusted Setup ist
nicht produktionsreif, Contracts sind nicht auditiert.

## Autor

Niko Nikolovski
