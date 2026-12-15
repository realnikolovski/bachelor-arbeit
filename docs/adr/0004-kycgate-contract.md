# ADR-0004: Smart Contract KYCGate

- **Status:** akzeptiert
- **Datum:** 2026-12-10
- **Betrifft:** contracts

## Kontext

Der Beweis aus dem Circuit (ADR-0003) muss on-chain geprüft werden. Dabei muss der Contract
alles absichern, was das Circuit selbst nicht leisten kann: das aktuelle Datum, das
geforderte Mindestalter, den vertrauenswürdigen Issuer, die Einmaligkeit des Nullifiers und
die Bindung an die einreichende Adresse.

## Entscheidung

Hardhat 3.25 mit `hardhat-toolbox-viem` (Tests mit dem Node-Test-Runner, wie bei `circuits/`),
Solidity 0.8.28, Optimizer 200 Runs.

| Baustein | Umsetzung |
|---|---|
| Verifier | `Groth16Verifier.sol`, von snarkjs aus dem lokalen zkey erzeugt, per `npm run sync-verifier` kopiert (nicht versioniert) |
| Öffentliche Signale | Der Contract setzt `issuerAx/Ay`, `minAgeYears`, `scope` und `boundAddress = msg.sender` selbst; der Nutzer liefert nur Beweis, Nullifier und Datum |
| Datum | `DateLib.toYYYYMMDD(block.timestamp)` (Algorithmus „civil_from_days“ nach H. Hinnant); akzeptiert werden heute **und gestern** (UTC) |
| Scope | `keccak256(chainid, address(this)) mod r`: Nullifier verschiedener Anwendungen sind nicht verknüpfbar |
| Sybil-Schutz | `nullifierOwner[nullifier]`: ein Credential verifiziert genau eine Adresse je Anwendung |
| Erneuerung | Dieselbe Adresse darf mit demselben Nullifier erneut prüfen; `verifiedOn` wird aktualisiert |
| Fehler | Custom Errors `InvalidDate`, `NullifierAlreadyUsed`, `InvalidProof` |

Gemessen (lokal, Hardhat/EDR): `verify()` ≈ **308 000 Gas**.

## Betrachtete Alternativen

| Option | Vorteile | Nachteile |
|---|---|---|
| Hardhat 3 + viem (gewählt) | gleicher Test-Runner wie `circuits/`, TypeScript durchgängig | Hardhat 3 ist jünger, weniger Beispiele |
| Foundry | schnelle Solidity-Tests, Fuzzing | Beweiserzeugung (snarkjs) läge außerhalb der Tests |
| Datum frei wählbar, nur Plausibilitätsprüfung | einfacher | Nutzer könnte ein beliebiges Datum wählen und so Alters-/Ablaufprüfung umgehen |
| Nur „heute“ akzeptieren | strenger | kurz vor Mitternacht erzeugte Beweise scheitern |
| Nullifier → bool | einfacher | keine Erneuerung der Prüfung möglich |

## Konsequenzen

- **Toleranz von einem Tag:** Ein Credential, das genau heute abläuft, wird noch bis Ende
  des Folgetags akzeptiert; ein Beweis mit gestrigem Datum ist für Personen, die heute
  18 werden, strenger (nicht lockerer). Bewusst in Kauf genommen.
- **Zeitzone:** Alle Daten in UTC. Wer in Mitteleuropa um 00:30 Uhr Ortszeit 18 wird,
  ist laut Contract erst ab 01:00/02:00 Uhr volljährig.
- **`block.timestamp`** kann vom Block-Proposer um wenige Sekunden verschoben werden;
  für eine Auflösung in Tagen unerheblich.
- **Kein Ablauf der Verifikation:** `isVerified` bleibt dauerhaft `true`. Anwendungen können
  über `verifiedOn` selbst eine maximale Gültigkeit verlangen. Das Ablaufdatum des Credentials
  bleibt privat und ist dem Contract daher nicht bekannt.
- **Issuer-Schlüssel unveränderlich** (`immutable`): kein Schlüsselwechsel und kein Widerruf
  ohne Neu-Deployment. Für den Prototyp gewollt (keine Admin-Rechte).
- ~~**Lizenz:** Der von snarkjs erzeugte Verifier steht unter GPL-3.0; vor einer
  Veröffentlichung des Repos die Gesamtlizenz klären.~~ **Geklärt, siehe Nachtrag 2026-12-15.**
- Verifier gehört zum lokalen zkey: Nach jedem `npm run build` in `circuits/` muss der
  Contract neu deployt werden.

## Nachtrag 2026-12-15: Lizenz des Repositorys

Das gesamte Repository steht unter **GPL-3.0-or-later** (`LICENSE`, SPDX-Kennung in den eigenen
Solidity-Dateien, `license` in den `package.json`). Gründe: Der generierte Verifier (snarkjs-Vorlage) und die
eingebundenen circomlib-Templates stehen unter GPL-3.0; eine einheitliche Lizenz vermeidet eine gemischte
Lizenzlage. Die eigenen Contracts trugen vorher die Kennung MIT.

- Der auf Sepolia deployte Code (ADR-0007) wurde noch mit der MIT-Kennung kompiliert. Die Änderung betrifft nur
  den Kommentar und damit den Metadaten-Hash im Bytecode, nicht die Logik.
- Die Rust-Crates in `stark/` erhalten keinen eigenen `license`-Eintrag, damit sich das Gast-Programm und seine
  Image-ID gegenüber der Messreihe (ADR-0008) nicht ändern; es gilt die `LICENSE` im Wurzelordner.

## Review

- Code geprüft am: 2026-12-10
- Tests: `cd contracts && npm test` (12 Tests mit echten Beweisen, alle bestanden), `npm run typecheck` ohne Fehler
