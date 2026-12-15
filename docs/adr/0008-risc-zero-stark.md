# ADR-0008: Vergleichsimplementierung als zk-STARK mit RISC Zero

- **Status:** akzeptiert
- **Datum:** 2026-12-14
- **Betrifft:** stark/, benchmarks/results/

## Kontext

Das Exposé verlangt einen Vergleich Groth16 vs. zk-STARK (Beweiszeit, Verifikationsaufwand,
Beweisgröße, Vertrauensannahmen). ADR-0002 legt RISC Zero (Rust) mit identischer Prüflogik fest.
Offen war, *wie* identisch die Aussage sein soll, ob der STARK-Beweis auch on-chain geprüft wird
und wie gemessen wird. Ein STARK über dieselbe Aussage ist nur aussagekräftig, wenn er
dieselben Eingaben akzeptiert und ablehnt wie das Circom-Circuit.

## Entscheidung

| Punkt | Festlegung | Begründung |
|---|---|---|
| Aussage | Exakt die Aussage aus `circuits/src/kyc.circom`: EdDSA-Poseidon-Signatur des Issuers auf BabyJubJub, Alter, Gültigkeit, EU-Wohnsitz, Holder-Bindung, Nullifier = Poseidon(Geheimnis, Scope), Adressbindung | Nur so sind Zeiten und Größen vergleichbar; ein Credential der Wallet funktioniert in beiden Systemen. |
| Hashfunktion | Poseidon (circom-kompatibel, `light-poseidon` 0.4 mit `new_circom`) statt SHA-256 | Gleicher Nullifier wie bei Groth16 – sonst wären es zwei verschiedene Sybil-Schutz-Systeme. Weicht von der Annahme in ADR-0002 ab (siehe dort, Nachtrag). |
| Kurve | BabyJubJub selbst implementiert (Twisted Edwards, a = 168700, d = 168696, projektive Addition) auf `ark-bn254`-Körperelementen | Für BabyJubJub gibt es keine fertige Rust-Bibliothek, die mit circomlib übereinstimmt und im Gast läuft. Prüfung entspricht `verifyPoseidon` aus circomlibjs, inkl. S < subOrder. |
| Code-Aufteilung | Prüflogik in `stark/core` (gewöhnliche Rust-Bibliothek), Gast ruft nur `check()` auf | Logik ist ohne zkVM in Millisekunden testbar. |
| Abgleich | `scripts/vectors.ts` erzeugt mit der echten Wallet 8 Testfälle (3 gültig, 5 ungültig); bei gültigen stammt der erwartete Nullifier aus einem echten Groth16-Beweis | Belegt, dass beide Systeme dieselben Fälle annehmen/ablehnen und denselben Nullifier liefern. |
| Ablehnung | Ungültige Eingabe → Gast bricht ab (`panic`), es entsteht kein Beweis | Entspricht dem Circuit: Für falsche Aussagen gibt es keinen Beweis. |
| Version | `risc0-zkvm` 3.1.0, fest gepinnt (`=3.1.0`), `Cargo.lock` wird versioniert | Reproduzierbarkeit; 3.1.0 enthält laut Release-Notes Korrekturen an der Soundness früherer Versionen (Quelle vor dem Zitieren prüfen). |
| Dev-Mode | Feature `disable-dev-mode` im Host | Verhindert, dass versehentlich Schein-Beweise (ohne Kryptographie) gemessen werden. |
| Prover | Lokal auf der CPU (`r0vm`), kein Bonsai/Boundless, keine GPU | Gleiche Hardware wie die Groth16-Messung (ADR-0006); keine Daten an Dritte. |
| Receipt-Arten | Je Lauf ein Composite-Beweis (ein STARK je Segment) und dessen Kompression zu einem Succinct-Receipt; Zeiten getrennt | Composite ist der direkte Beweis, Succinct die für die Weitergabe sinnvolle Form. |
| Einsatzort | Nur off-chain gemessen, kein Solidity-Verifier | Siehe Alternativen. |
| Stichprobe | n = 10 statt n = 30 | Ein Lauf dauert auf dem M1 ~~rund 1,5 h; n = 30 wären ≈ 45 h~~ im Median 102,8 min (≈ 1,7 h, gemessen); n = 30 wären ≈ 51 h. ~~Abweichung vom Exposé,~~ Abweichung vom eigenen Plan (ADR-0006; das Exposé nennt kein n), in der Arbeit offen zu benennen. Siehe Nachtrag 2026-12-15b. |
| Ablage | `benchmarks/results/stark-risc0-<Unixzeit>.json`, nach jedem Lauf gesichert, mit Image-ID und Zyklenzahl | Abbruch verliert keine fertigen Läufe; Image-ID belegt, welcher Gast-Code bewiesen wurde. |

## Betrachtete Alternativen

| Option | Vorteile | Nachteile |
|---|---|---|
| Vereinfachte Aussage (SHA-256, ECDSA oder ohne Signatur) | Deutlich schneller, RISC Zero beschleunigt SHA-256 und gängige Kurven | Nicht mehr dieselbe Aussage; Vergleich würde Hashfunktionen statt Beweissysteme messen. |
| On-Chain-Verifikation über den RISC-Zero-Groth16-Wrapper | Gas auf Sepolia messbar | Der Wrapper erzeugt einen Groth16-Beweis über den STARK-Verifier – on-chain würde wieder Groth16 gemessen (mit Trusted Setup von RISC Zero). Zusätzlich x86-Docker nötig, auf dem M1 nur emuliert. |
| Cairo / Stone / Stwo | Native STARK-Sprache | Neue Sprache, BabyJubJub und Poseidon-BN254 müssten nachgebaut werden (ADR-0002). |
| Bonsai/Boundless (entfernte Prover) | Minuten statt Stunden | Eingaben (inkl. Holder-Geheimnis) verlassen den Rechner; Hardware nicht vergleichbar; Konto nötig. |
| n = 30 ~~wie im Exposé~~ wie bei Groth16 (ADR-0006) | Gleiche Methodik wie Groth16 | ~~≈ 45 h~~ ≈ 51 h reine Rechenzeit, im Zeitplan nicht unterzubringen. |

## Konsequenzen

- Der Vergleich ist fair in der Aussage, aber **nicht** in der Optimierung: Circom ist für
  BN254-Arithmetik gebaut, im RISC-V-Gast wird jede Körperoperation in Software gerechnet
  (27,7 Mio. Zyklen, 29 Segmente). Ein STARK-System mit nativer Poseidon/BabyJubJub-Unterstützung
  wäre schneller. Das gehört in die Diskussion (Kap. 5.2), nicht als Ergebnis „STARKs sind langsam“.
- Die Beweiszeit (Stunden statt < 1 s) schließt in dieser Form den Einsatz in einer
  Smartphone-Wallet aus; die Werte gelten nur für diese Implementierung und diese Hardware.
- Ohne On-Chain-Verifier fehlen Gaswerte für den STARK; der Vergleich der Verifikation erfolgt
  über Prüfzeit und Receipt-Größe off-chain, ergänzt um Literaturwerte zum Wrapper.
- Vorteil, der sich nicht messen lässt: kein Trusted Setup (nur Hashfunktionen, transparent) –
  im Gegensatz zum lokalen Ein-Personen-Setup des Groth16-Circuits (ADR-0004).
- Bereichsprüfungen (Num2Bits) entfallen im Gast, weil Rust-Typen (`u32`, `u8`) größere Werte
  nicht zulassen; Körperelemente ≥ r werden beim Einlesen abgelehnt.
- Die Messreihe läuft rund 15 h am Netzteil; Hintergrundlast auf dem Rechner verfälscht die
  Zeiten etwas (Median berichten).
- Die Timebox aus ADR-0002 (14.12.) ist für die Implementierung eingehalten; die Messung endet
  einen Tag später. Ein Fallback auf Literaturwerte ist nicht nötig.

## Nachtrag 2026-12-15: Ergebnis der Messreihe

Messreihe vom 14.12., 11:46, bis 15.12.2026, 05:24, am Netzteil. Zuvor lehnte der Gast alle 5
Negativfälle ab. Rohdaten: `benchmarks/results/stark-risc0-1797245220.json`, Konsolenausgabe:
`benchmarks/results/stark-risc0-1797245220.log`. Alle 10 Läufe sind vollständig.

| Kennzahl (n = 10) | Mittelwert | Median | SD | 95 %-KI (t, df = 9) | Min–Max |
|---|---|---|---|---|---|
| Composite-Beweis | 88,98 min | 85,71 min | 6,75 min | [84,15; 93,81] | 82,20–101,12 |
| Composite-Prüfung | 467,6 ms | 459,4 ms | 32,6 ms | [444,3; 490,9] | 446,8–557,7 |
| Kompression zu Succinct | 16,70 min | 16,02 min | 1,31 min | [15,76; 17,64] | 15,57–19,51 |
| Succinct-Prüfung | 15,04 ms | 14,49 ms | 1,26 ms | [14,14; 15,94] | 14,16–18,05 |

- Größen: Composite-Receipt 8 147 782–8 370 524 B (29 bzw. 30 Segmente, je nach Eingabe;
  27,7–28,4 Mio. Zyklen im Gast), Succinct-Receipt immer 224 522 B.
- **Lauf 6 ist gestört:** In diese Zeit fielen eigene Testläufe (Circuit- und Contract-Tests,
  ca. 1,5 min CPU-Last). Lauf 6 hat die längste Beweiszeit (101,1 min) und die mit Abstand
  längste Prüfzeit (557,7 ms; sonst ≤ 470 ms). Er bleibt in der Auswertung, weil auch ungestörte
  Läufe stark streuen (Lauf 3: 98,3 min, Lauf 5: 95,7 min). Berichtet wird deshalb der
  **Median**. Ohne Lauf 6 läge der Mittelwert bei 87,6 min bzw. 457,6 ms.
- ~~Die Schätzung „rund 1,5 h je Lauf“ (siehe Stichprobe) bestätigt sich: Composite und Kompression
  zusammen im Mittel ≈ 106 min.~~ **Falsch, siehe Nachtrag 2026-12-15b:** 106 min sind ≈ 1,8 h; die
  Schätzung von 1,5 h war zu niedrig.

## Nachtrag 2026-12-15b: Stichprobe und Laufzeit richtiggestellt

- **n = 30 steht nicht im Exposé.** Das Exposé nennt keine Stichprobengröße (PDF geprüft am 15.12.2026);
  n = 30 ist eine eigene Festlegung aus `thesis/PLAN.md` (ADR-0006, Nachtrag 2026-12-15b). n = 10 ist
  daher eine Abweichung vom eigenen Plan und wird in der Arbeit als methodische Einschränkung begründet,
  nicht als Exposé-Abweichung.
- **Laufzeit je Lauf** (Composite + Kompression, aus den Rohdaten): Median 102,8 min, Mittel 105,7 min,
  Spanne 97,8–117,9 min. Die frühere Angabe „rund 1,5 h“ entsprach nur dem Composite-Beweis allein
  (Median 85,7 min). Hochgerechnet wären n = 30 ≈ 51 h statt ≈ 45 h.
- Reine Beweiszeit der gesamten Reihe: 17,6 h (Schätzung in „Konsequenzen“: rund 15 h).
- **Neue Exposé-Abweichung, bisher nicht benannt:** Das Exposé verlangt als Kriterium „Verifikationszeit
  und Gas-Kosten: Aufwand der on-chain Verifikation“ für beide Verfahren. Der STARK wurde nur off-chain
  geprüft (Entscheidung „Einsatzort“ oben). Das ist in der Arbeit als Abweichung vom Exposé zu nennen.

## Review

- Code geprüft am: 2026-12-14
- Tests: `cd stark && cargo test -p kyc-core` (3 Tests: Testvektoren inkl. Nullifier-Abgleich,
  Signatur-Formbarkeit S + subOrder, Geheimnis = r); Negativfälle zusätzlich in der zkVM bei jedem Host-Start
- Bezug in der Arbeit: Kap. 4 (Implementierung), Kap. 5.2 (Vergleich)
