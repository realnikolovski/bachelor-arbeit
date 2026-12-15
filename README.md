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

- Node.js ≥ 22.10, npm
- Circom 2.2.2 (snarkjs kommt über npm)
- Rust (stable) und die RISC-Zero-Toolchain 3.1.0 (für `stark/`)

## Schnellstart: Circuit

```bash
cargo install --locked --git https://github.com/iden3/circom.git --tag v2.2.2 circom
cd circuits
npm install
npm run build   # Kompilieren + Groth16-Setup (ca. 4 min beim ersten Mal)
npm test        # 16 Tests: gültige und manipulierte Nachweise, Feldüberlauf je Datum
```

## Schnellstart: Contracts

Setzt einen fertigen Circuit-Build voraus (Verifier und Beweis-Artefakte aus `circuits/build`).

```bash
cd contracts
npm install
npm test        # 13 Tests mit echten Beweisen: Front-Running, Sybil-Schutz, Datum, Chain-Bindung, Gas
```

## Schnellstart: Wallet und Gesamtablauf

```bash
cd wallet && npm install && npm test   # 9 Tests: Ausstellung, Empfang, Vorprüfung, Beweis
cd ../contracts && npm run demo        # Ausstellerstelle → Wallet → Beweis → KYCGate (lokale Chain)
```

## Benchmarks

```bash
cd contracts && npm run benchmark      # n = 30, Dauer ca. 1 min; BENCH_N=5 für einen Schnelltest
BENCH_HARDFORK=amsterdam npm run benchmark   # Gasregeln von Glamsterdam (wie Sepolia)
```

Ergebnisse mit Rohdaten und Messumgebung liegen in `benchmarks/results/`, die Methodik in ADR-0006.

## STARK-Vergleich (RISC Zero)

Dieselbe Prüflogik wie das Circuit (EdDSA-Poseidon auf BabyJubJub, gleicher Nullifier), als Gast-Programm
der RISC-Zero-zkVM 3.1.0. Voraussetzung: Rust und die RISC-Zero-Toolchain.

```bash
curl -L https://risczero.com/install | bash                   # einmalig: rzup
rzup install cargo-risczero 3.1.0 && rzup install r0vm 3.1.0
cd stark
cargo test -p kyc-core                    # 3 Tests: Testvektoren, Nullifier = Groth16, Formbarkeit der Signatur
cargo build --release -p host
cargo run --release -p host -- exec       # nur Ausführung: Negativfälle + Zyklenzahl (Sekunden)
cargo run --release -p host               # ein Beweis (Composite + Succinct), auf einem M1 ca. 1,5 h
cargo run --release -p host -- bench 10   # Messreihe → benchmarks/results/stark-risc0-<Zeit>.json
```

Die Messreihe läuft viele Stunden: nur am Netzteil starten, z. B. mit `caffeinate -i -s` davor (macOS).
Testvektoren neu erzeugen (nach Änderungen an Wallet oder Circuit, setzt einen Circuit-Build voraus):

```bash
node stark/scripts/vectors.ts             # aus dem Repo-Wurzelordner → stark/testdata/vectors.json
```

Entscheidungen und Einschränkungen in ADR-0008.

## Sepolia-Testnetz

Voraussetzung: RPC-URL und Schlüssel eines **reinen Testkontos** im Hardhat-Keystore, etwas Sepolia-ETH.

```bash
cd contracts
npx hardhat keystore set SEPOLIA_RPC_URL
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
npm run sepolia                          # deployt einmalig, danach 10 Verifikationen (SEPOLIA_N=…)
```

Adressen stehen in `contracts/deployments/sepolia.json`, Entscheidungen in ADR-0007.
`circuits/build/kyc.zkey` und `contracts/secrets/` sichern: ohne sie ist der deployte Contract nicht mehr nutzbar.

## Hinweis

Forschungsprototyp, **nicht für den Produktivbetrieb** geeignet. Der Trusted Setup ist
nicht produktionsreif, Contracts sind nicht auditiert.

## Lizenz

GPL-3.0-or-later, siehe [`LICENSE`](LICENSE). Grund: Der von snarkjs erzeugte Verifier und die verwendeten
circomlib-Templates stehen unter GPL-3.0 (ADR-0004, Nachtrag).

## Autor

Niko Nikolovski
