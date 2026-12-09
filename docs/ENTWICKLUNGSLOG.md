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
