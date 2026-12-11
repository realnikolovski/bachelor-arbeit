# ADR-0003: Design des KYC-Circuits

- **Status:** akzeptiert
- **Datum:** 2026-12-09
- **Betrifft:** circuits

## Kontext

Ein DeFi-Protokoll soll prüfen können, dass eine Person volljährig ist und ihren Wohnsitz
in der EU hat, ohne Geburtsdatum, Land oder eine wiederverwendbare Kennung zu erfahren
(Datenminimierung, Art. 5 Abs. 1 lit. c DSGVO). Gleichzeitig darf ein Credential pro
Anwendung nur einmal verwendet werden, und gefälschte Attribute müssen ausgeschlossen sein.

## Entscheidung

Circuit `circuits/src/kyc.circom` (Circom 2.2.2, circomlib 2.0.5), 9 966 Constraints:

| Baustein | Umsetzung |
|---|---|
| Echtheit | Issuer signiert `Poseidon(birthDate, residenceCountry, expiryDate, Poseidon(holderSecret))` mit EdDSA auf BabyJubJub; Prüfung im Circuit (`EdDSAPoseidonVerifier`) |
| Volljährigkeit | `birthDate + minAgeYears·10000 ≤ currentDate`, Datum als Ganzzahl JJJJMMTT |
| Gültigkeit | `currentDate ≤ expiryDate` |
| EU-Wohnsitz | `∏(country − EUᵢ) = 0` über 27 ISO-3166-1-Codes |
| Holder-Bindung | Credential enthält Commitment `Poseidon(holderSecret)` |
| Einmaligkeit | Nullifier `Poseidon(holderSecret, scope)` als öffentliche Ausgabe |
| Feldüberlauf | `Num2Bits(32)` auf alle Datumswerte vor den Vergleichen |
| Adressbindung | öffentliche Eingabe `boundAddress`, in einer Constraint verwendet (Nachtrag, s. u.) |

Öffentlich: `nullifier, issuerAx, issuerAy, currentDate, minAgeYears, scope, boundAddress`.
Privat: Geburtsdatum, Land, Ablaufdatum, Holder-Geheimnis, Signatur.

## Betrachtete Alternativen

| Option | Vorteile | Nachteile |
|---|---|---|
| EdDSA/BabyJubJub + Poseidon (gewählt) | ~10 k Constraints, Proof in ~1–2 s | Nicht das Signaturverfahren der EUDI-Wallet |
| ECDSA P-256 im Circuit (wie EUDI/SD-JWT, mdoc) | echte EUDI-Kompatibilität | > 1 Mio. Constraints, nicht in 3 Wochen machbar |
| Alter als Tageszahl seit 1970 | einfache Arithmetik | Schaltjahre nicht exakt; Geburten vor 1970 negativ |
| Datum JJJJMMTT (gewählt) | „+18 Jahre“ = `+180000`, exakt inkl. 29.02. | Contract muss `block.timestamp` in JJJJMMTT umrechnen |
| Merkle-Baum der EU-Länder | flexibel änderbar | aufwendiger; Liste ist faktisch statisch |

## Konsequenzen

- **Abweichung von EUDI:** Der simulierte Issuer signiert mit BabyJubJub statt ECDSA P-256.
  Eine echte EUDI-Wallet müsste ihr Credential über eine vertrauenswürdige Zwischenstelle
  „re-issuen“ oder es bräuchte einen (teuren) P-256-Circuit. → Limitation in der Arbeit.
- **Trusted Setup:** `scripts/build.sh` erzeugt Powers of Tau und Phase 2 lokal mit je einem
  Beitrag. Für Tests ausreichend, für den Produktivbetrieb nicht vertrauenswürdig.
- **Keine Widerrufsprüfung (Revocation)** im Circuit.
- **Credential-Sharing:** Wer `holderSecret` und Credential weitergibt, ermöglicht einer
  anderen Person den Nachweis. Der Nullifier verhindert nur die Mehrfachnutzung pro `scope`.
- Die Prüfung von `currentDate` gegen die echte Zeit muss der Contract übernehmen.

## Nachtrag 2026-12-10: Adressbindung

Beim Entwurf des Contracts (ADR-0004) fiel auf, dass der Beweis an keine Adresse gebunden war.
Ein Angreifer hätte eine Transaktion im Mempool abfangen und denselben Beweis von seiner
Adresse einreichen können (Front-Running): Seine Adresse wäre verifiziert und der Nullifier
des echten Nutzers verbraucht. Lösung nach dem Vorbild von Semaphore: zusätzliche öffentliche
Eingabe `boundAddress`, die über `boundAddress²` in einer Constraint vorkommt. Der Contract
setzt dafür `msg.sender` ein. Kosten: 1 Constraint, neues Trusted Setup.

## Review

- Code geprüft am: 2026-12-09, Nachtrag 2026-12-10
- Tests: `cd circuits && npm run build && npm test` (14 Tests, alle bestanden)
