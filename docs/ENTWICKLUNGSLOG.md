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
