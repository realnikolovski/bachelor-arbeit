# Entwicklungslog – Probleme, Fehlschläge, Fehlinformationen

Offenes Protokoll über alles, was bei der Entwicklung des Prototyps nicht wie geplant
funktioniert hat.

**Kategorien:** `Problem` · `Fehlschlag` · `Fehlinformation` · `Schwäche` · `Abweichung`

| Datum | Kategorie | Bereich | Beschreibung | Ursache | Lösung / Umgang |
|---|---|---|---|---|---|
| 2026-12-03 | Problem | Toolchain | Auf dem Entwicklungsrechner waren Circom und snarkjs nicht installiert. | Neues Setup | Werden mit dem Projekt installiert (siehe README). |
| 2026-12-09 | Problem | circuits/Tests | Testlauf endete nicht (> 10 min), obwohl alle Tests durch waren. | snarkjs hält Worker-Threads der BN128-Kurve offen. | `curve_bn128.terminate()` im `after`-Hook. |
| 2026-12-09 | Problem | circuits/Tests | `node --test test/` fand keine Tests. | Node 24 erwartet Dateimuster statt Ordner. | Skript auf `test/*.test.ts` geändert. |
| 2026-12-09 | Schwäche | circuits | Signaturverfahren weicht von der EUDI-Wallet ab (EdDSA/BabyJubJub statt ECDSA P-256). | P-256 im Circuit wäre > 1 Mio. Constraints. | Bewusste Vereinfachung, ADR-0003. |
| 2026-12-09 | Schwäche | circuits | Trusted Setup lokal mit nur einem Beitrag; keine Revocation; Credential-Sharing möglich. | Prototyp-Umfang | Dokumentiert in ADR-0003. |
| 2026-12-09 | Schwäche | circuits | Powers-of-Tau-Erzeugung (2^14) dauert ca. 4 min. | Lokale Erzeugung statt öffentlicher Zeremonie | Datei wird wiederverwendet, solange `build/` besteht. |
| 2026-12-10 | Fehlschlag | circuits | Beweis war an keine Adresse gebunden; ein abgefangener Beweis hätte von fremder Adresse eingereicht werden können (Front-Running). Erst beim Contract-Entwurf bemerkt. | Circuit isoliert entworfen, ohne den Angreifer im Mempool zu betrachten | Öffentliche Eingabe `boundAddress` ergänzt, neues Setup, Test hinzugefügt (ADR-0003, Nachtrag). |
| 2026-12-10 | Fehlschlag | contracts/Tests | Alle Tests scheiterten mit „Timestamp … is lower than the previous block's timestamp“. | Fest eingetragenes Testdatum (09.12.2026) lag vor der echten Uhrzeit, mit der der lokale Knoten startet. | Testdaten relativ zur aktuellen Zeit (+30 Tage). |
| 2026-12-10 | Problem | contracts/Tests | Adressvergleich schlug fehl. | viem liefert Adressen aus dem Contract im Checksum-Format (Groß-/Kleinschreibung). | Vergleich mit `getAddress()`. |
| 2026-12-10 | Schwäche | contracts | Datumstoleranz von einem Tag, UTC statt Ortszeit, Verifikation läuft nicht ab, Issuer-Schlüssel unveränderlich. | Prototyp-Umfang, Abwägung in ADR-0004 | Dokumentiert in ADR-0004. |
| 2026-12-10 | Abweichung | contracts | Generierter Verifier steht unter GPL-3.0. | Vorgabe von snarkjs | Lizenzfrage vor Veröffentlichung klären (ADR-0004). |
| 2026-12-11 | Problem | wallet | Tests brachen mit `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` ab. | Node unterstützt beim nativen Type-Stripping keine Konstruktor-Parameter-Properties (`private readonly x` im Konstruktor). | Explizite Felder mit `#private`. |
| 2026-12-11 | Problem | wallet | `tsc` kannte `node:crypto`, `Buffer` und `URL` nicht. | TypeScript 7 bindet `@types/node` nicht mehr automatisch ein. | `"types": ["node"]` in der `tsconfig.json`. |
| 2026-12-11 | Fehlschlag | contracts/Demo | Der Front-Running-Versuch scheiterte in der Demo zwar, aber am Nullifier statt an der Adressbindung. | Angriff wurde *nach* der Transaktion des Opfers ausgeführt; echtes Front-Running geschieht davor. | Reihenfolge korrigiert, jetzt `InvalidProof`. |
| 2026-12-11 | Abweichung | wallet | Credential folgt W3C VC 2.0, nutzt aber einen eigenen Proof-Typ statt einer Standard-Cryptosuite; EUDI-PID wäre SD-JWT VC oder mdoc. | Signatur muss im Circuit prüfbar sein (ADR-0003). | ADR-0005. |
| 2026-12-11 | Schwäche | wallet | Holder-Geheimnis unverschlüsselt gespeichert; Ausstellerstelle prüft keine Identität. | Prototyp-Umfang | ADR-0005. |
| 2026-12-13 | Fehlinformation | wallet/Demo | Die in ADR-0005 genannte Beweiszeit von 1,1–1,2 s war ein Einzelwert aus der Demo und zu hoch. Die Messreihe (n = 30) ergibt im Mittel 0,70 s, der Kaltstart 0,88 s. | Einzelmessung im ersten Beweis des Prozesses, also mit Initialisierung der Kurve und der Worker-Threads | Methodik in ADR-0006; ADR-0005 korrigiert. |
| 2026-12-13 | Schwäche | Benchmarks | Messungen nur auf einem Laptop (Apple M1), nicht auf einem Smartphone oder im Browser. | Zeitrahmen | Werte als untere Schranke ausweisen (ADR-0006). |
| 2026-12-13 | Schwäche | Benchmarks | Erste Messreihe lief mit nicht committeten Änderungen (`gitDirty: true`). | Skript wurde im selben Arbeitsschritt geschrieben | Finale Messreihe nach dem Code-Freeze auf sauberem Commit wiederholen. |
| 2026-12-13 | Problem | Sepolia | Der Alchemy-Faucet verweigerte Test-ETH, weil die neue Adresse kein Mainnet-Guthaben hatte. | Schutz der Faucets gegen Missbrauch | Anderen Faucet verwendet; kein echtes ETH gekauft. |
| 2026-12-13 | Fehlschlag | Sepolia-Skript | Beim Probelauf überschrieb ein zweiter Lauf am selben Tag die Ergebnisdatei des ersten. | Dateiname enthielt nur das Datum | Uhrzeit (UTC) in den Dateinamen aufgenommen. |
| 2026-12-13 | Schwäche | Sepolia | Der deployte Verifier passt nur zum lokal erzeugten zkey; geht er verloren, ist der Contract unbrauchbar. | Lokaler Trusted Setup (ADR-0004) | SHA-256 im Deployment-Eintrag, Abbruch bei Abweichung, Sicherung außerhalb des Repos (ADR-0007). |
| 2026-12-13 | Fehlinformation | Benchmarks/Doku | ADR-0006 und die Notizen behaupteten, der Gasverbrauch sei auf Sepolia und Mainnet gleich. Auf Sepolia kostete `verify()` rund 479 000 statt 308 000 Gas, das Deployment etwa 7-mal so viel. | Sepolia läuft seit Oktober 2026 mit Glamsterdam (EIP-8037: Zustandsanlage teurer), Mainnet noch mit Osaka. Annahme vorher nicht geprüft. | Ursache lokal reproduziert (Hardfork „amsterdam“ ergibt exakt das Sepolia-Gas), Messreihe für beide Hardforks, ADR-0006 korrigiert. |
| 2026-12-13 | Fehlschlag | Sepolia-Skript | Erste Verifikation auf Sepolia scheiterte mit „total cost … exceeds the balance“. | Einmal-Adresse mit geschätzten Gebühren ausgestattet, die Wallet setzte beim Senden höhere an. | Gaslimit und Gebühren ausdrücklich gesetzt (ADR-0007, Nachtrag). |
