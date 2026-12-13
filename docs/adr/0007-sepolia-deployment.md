# ADR-0007: Deployment und Messung auf Sepolia

- **Status:** akzeptiert
- **Datum:** 2026-12-13
- **Betrifft:** contracts/scripts/sepolia.ts, contracts/deployments/, benchmarks/results/

## Kontext

Die lokale Messreihe (ADR-0006) zeigt Gasverbrauch und Beweiszeit, aber nicht, ob der Ablauf
in einem öffentlichen Netz funktioniert und wie lange eine Verifikation bis zur Aufnahme in
einen Block braucht. Außerdem soll der Contract für Prüfende öffentlich einsehbar sein.

## Entscheidung

| Punkt | Festlegung | Begründung |
|---|---|---|
| Netz | Ethereum Sepolia | Offizielles Testnetz mit gleichen Opcode-Preisen wie Mainnet, kostenloses Test-ETH. |
| Zugang | RPC-URL (Alchemy) und Deployer-Schlüssel nur im verschlüsselten Hardhat-Keystore | Keine Geheimnisse im Repo, in der Shell-Historie oder in Umgebungsdateien. |
| Deployer | Eigenes Testkonto, ausschließlich für dieses Projekt | Ein Leck betrifft nur Test-ETH. |
| Ausstellerschlüssel | Zufällig erzeugt, in `contracts/secrets/issuer-sepolia.json` (gitignored, Modus 0600) | Muss zum öffentlichen Schlüssel im Contract passen, damit spätere Läufe Credentials ausstellen können. |
| Wiederverwendung | Deployment in `contracts/deployments/sepolia.json` (versioniert); spätere Läufe deployen nicht neu | Gleiche Contract-Adresse für alle Messungen und für die Arbeit. |
| Artefakt-Bindung | SHA-256 von zkey und Verification Key im Deployment-Eintrag; Skript bricht bei Abweichung ab | Der deployte Verifier passt nur zum lokal erzeugten zkey (ADR-0004). |
| Proben | Je Verifikation neue Wallet und frische Einmal-Adresse, vom Deployer mit der doppelten erwarteten Gebühr ausgestattet | Erstverifikation wie in der Praxis; nur ein finanziertes Konto nötig. |
| Messgrößen | Gas, effektiver Gaspreis, Kosten in ETH, Zeit vom Senden bis zum Receipt, Beweiszeit | Ergänzt die lokale Messung um die Netzlatenz. |
| Stichprobe | Standard n = 10 | Gas ist bereits lokal mit n = 30 vermessen; hier geht es um Bestätigung und Latenz. Schont den Faucet. |

## Betrachtete Alternativen

- **Hardhat Ignition:** übernimmt Deployment-Verwaltung, aber nicht die Messung; zwei Werkzeuge
  für einen Ablauf wären unübersichtlicher.
- **Fester, im Repo hinterlegter Ausstellerschlüssel:** einfacher, aber dann könnte jeder
  gültige Credentials für den öffentlichen Contract ausstellen.
- **Alle Verifikationen vom Deployer-Konto:** spart Überweisungen, misst aber ab der zweiten
  Probe eine Wiederverifikation mit anderen Speicherkosten.

## Konsequenzen

- **Geht `circuits/build/kyc.zkey` verloren, ist der Sepolia-Contract nicht mehr nutzbar.**
  zkey und `contracts/secrets/` müssen außerhalb des Repos gesichert werden.
- Einmal-Adressen behalten Restguthaben (höchstens die einfache erwartete Gebühr je Adresse).
- Die Latenz hängt von der Netzlast und dem RPC-Anbieter ab und ist nur eine Momentaufnahme.
- Die Euro-Kosten auf Mainnet lassen sich aus Sepolia nicht ablesen (dort ist Gas fast kostenlos);
  sie werden mit Gaspreis und Kurs zu einem Stichtag berechnet.

## Nachtrag 2026-12-13: Erster Lauf

- Deployment erfolgreich (Adressen in `contracts/deployments/sepolia.json`), aber mit
  3 161 350 bzw. 3 524 453 Gas statt lokal 466 090 bzw. 520 603. Grund: Sepolia nutzt den
  Hardfork Glamsterdam (ADR-0006, Nachtrag).
- Die erste Verifikation scheiterte: Die Einmal-Adresse war zu knapp ausgestattet, weil die
  Wallet beim Senden höhere Gebühren ansetzte als vorher geschätzt. Jetzt werden Gaslimit
  (Schätzung + 20 %) und Gebühren ausdrücklich gesetzt und die Adresse genau dafür ausgestattet.
- Das Deployment bleibt gültig; spätere Läufe verwenden es wieder.

## Nachtrag 2026-12-13: Messlauf (n = 10)

Ergebnis in `benchmarks/results/sepolia-2026-12-13T2055.json`:

- Gas `verify()`: 478 724 – 478 772 (Mittel 478 755). Identischer Bereich wie die lokale
  Messreihe mit Hardfork „amsterdam“ – die lokale Messung bildet Sepolia exakt ab.
- Zeit vom Senden bis zum Receipt: Median 12,5 s (12,5 – 13,0 s), also ein Slot.
- Kosten bei 0,001 Gwei Gaspreis: ≈ 0,0000005 Sepolia-ETH je Verifikation (Testnetz, nicht übertragbar).
