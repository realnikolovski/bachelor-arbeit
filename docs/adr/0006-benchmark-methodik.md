# ADR-0006: Messmethodik der Benchmarks

- **Status:** akzeptiert
- **Datum:** 2026-12-13
- **Betrifft:** contracts/scripts/benchmark.ts, benchmarks/results/

## Kontext

Die technische Evaluation (Exposé, Kap. 5.2) vergleicht Beweiszeit, Verifikationskosten und
Beweisgröße. Einzelwerte aus der Demo reichen dafür nicht: Die erste Messung (≈ 1,2 s) enthielt
Effekte des Prozessstarts und war nicht wiederholt. Gebraucht wird eine reproduzierbare
Messreihe mit Streuungsmaß, deren Rohdaten im Repository liegen.

## Entscheidung

| Punkt | Festlegung | Begründung |
|---|---|---|
| Stichprobe | n = 30 je Messreihe | Im Exposé festgelegt; reicht für ein t-basiertes 95-%-Konfidenzintervall. |
| Proben | Jede Probe mit eigener Wallet (eigenes Geheimnis, eigener Nullifier) und eigener, frischer Adresse | Kein Caching-Effekt durch identische Eingaben; Erstverifikation schreibt wie in der Praxis in leere Speicherplätze. |
| Kaltstart | Erster Beweis im Prozess separat ausgewiesen, nicht in der Statistik | Enthält einmalige Initialisierung (Kurve, Worker-Threads); für die Nutzererfahrung relevant, aber kein Dauerwert. |
| Aufwärmen | 3 Läufe verworfen | JIT-Kompilierung und Speicherallokation stabilisieren sich. |
| Beweiszeit | `groth16.fullProve` (Witness + Beweis) innerhalb von `HolderWallet.prove` | Entspricht dem, was die Wallet tatsächlich tut. |
| Gas | `gasUsed` aus dem Receipt, getrennt nach Erst- und Wiederverifikation (gleiche Adresse, Folgetag) | Beide Fälle haben unterschiedliche Speicherkosten (SSTORE 0→x vs. x→y). |
| Calldata-Gas | 4 Gas je Null-Byte, 16 Gas je sonstigem Byte | Standardbepreisung; die Untergrenze aus EIP-7623 greift bei so hohem Ausführungsanteil nicht. |
| Statistik | Mittelwert, Standardabweichung (n−1), Median, Min/Max, 95-%-KI über t-Quantil | Median zusätzlich, weil Zeitmessungen rechtsschief sind (Ausreißer durch Hintergrundlast). |
| Ablage | `benchmarks/results/groth16-local-<Datum>.json` (mit Umgebung und Rohdaten) und `.csv` | Nachvollziehbarkeit; Commit-Hash und „dirty“-Flag werden mitgeschrieben. |

## Betrachtete Alternativen

- **Hardhat-Gas-Reporter:** liefert nur Gas, keine Beweiszeiten, und keine Rohdaten je Probe.
- **Witness-Berechnung und Beweis getrennt messen:** genauer, aber die Wallet ruft beides
  zusammen auf; getrennte Werte bringen für die Forschungsfrage wenig.
- **Messung im Browser/auf dem Smartphone:** realistischer für eine EUDI-Wallet, aber im
  Zeitrahmen nicht umsetzbar (siehe Konsequenzen).

## Konsequenzen

- Gemessen wird auf einem Entwicklungsrechner (Apple M1, 8 Kerne, Node mit Worker-Threads).
  Smartphones sind deutlich langsamer; die Werte sind eine **untere Schranke** für die Beweiszeit.
- Die Gaswerte stammen aus der lokalen Hardhat-EVM mit den Regeln des eingestellten Hardforks.
  ~~Der Gasverbrauch ist auf Sepolia und Mainnet gleich.~~ **Falsch, siehe Nachtrag.** Die Kosten
  in Euro hängen vom Gaspreis ab und werden separat mit Datum und Quelle angegeben.
- Hintergrundlast auf dem Rechner beeinflusst die Zeiten. Deshalb Median und Ausreißer berichten.
- Die finale Messreihe für die Arbeit wird nach dem Code-Freeze (18.12.) auf einem sauberen
  Commit wiederholt (`gitDirty: false`).

## Nachtrag 2026-12-13: Zwei Regelwerke

Beim Sepolia-Deployment (ADR-0007) lag der Gasverbrauch weit über den lokalen Werten. Ursache:
Sepolia läuft bereits mit dem Hardfork Glamsterdam („amsterdam“), der das Anlegen von Zustand
(neue Speicherplätze, Contract-Code) deutlich teurer macht (EIP-8037). Mainnet und der
Standard von Hardhat 3.25 nutzen noch „osaka“.

| Entscheidung | Begründung |
|---|---|
| Messreihe für beide Hardforks (`BENCH_HARDFORK=amsterdam`) | Osaka = heutiges Mainnet, Amsterdam = absehbares Mainnet und heutiges Sepolia. |
| Hardfork im Dateinamen und in `environment.hardfork` | Messungen sind sonst nicht zuzuordnen. Die erste Datei wurde umbenannt und nachträglich ergänzt. |

Kontrolle: Das Verifier-Deployment kostet lokal mit „amsterdam“ exakt so viel wie auf Sepolia
(3 161 350 Gas). Hardhat kennzeichnet „amsterdam“ als experimentell; die Werte gelten für den
Stand der EIPs in Hardhat 3.25 und können sich bis zur Mainnet-Aktivierung ändern.
