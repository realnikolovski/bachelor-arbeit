# ADR-0005: Ausstellerstelle und Wallet-Simulation

- **Status:** akzeptiert
- **Datum:** 2026-12-11
- **Betrifft:** wallet

## Kontext

Für den durchgängigen Ablauf fehlen die Off-Chain-Rollen des VC-Modells: eine Ausstellerstelle
(in der EUDI-Welt PID- bzw. Attestation-Provider), die ein Credential ausstellt, und eine
Wallet, die es verwahrt und daraus lokal einen Beweis für einen bestimmten Contract erzeugt.
Eine echte EUDI-Wallet kann das nicht, weil ihr Signaturverfahren nicht zum Circuit passt
(ADR-0003). Die Simulation soll trotzdem so nah wie möglich am Datenmodell bleiben.

## Entscheidung

TypeScript-Bibliothek `wallet/` (Node ≥ 22.10, natives Type-Stripping, circomlibjs, snarkjs).

| Baustein | Umsetzung |
|---|---|
| Credential-Format | JSON nach W3C VC Data Model 2.0: `@context` v2, `type`, `issuer`, `validFrom`, `validUntil`, `credentialSubject` |
| Attribute | `birthDate` (ISO-Datum), `residenceCountry` (ISO 3166-1 alpha-2 wie in der EUDI-PID), `holderCommitment` |
| Signatur | eigener Proof-Typ `ZkKycEdDSAPoseidon`: EdDSA/Poseidon über `Poseidon(birthDate, country, expiry, commitment)` |
| Holder-Bindung | Wallet erzeugt das Geheimnis und schickt nur `Poseidon(secret)` an die Ausstellerstelle |
| Empfang | Wallet prüft Signatur und Commitment, bevor sie ein Credential annimmt |
| Vorprüfung | `check()` nennt den Grund (zu jung, abgelaufen, kein EU-Wohnsitz, falscher Issuer), bevor das Circuit mit einer unverständlichen Constraint-Meldung scheitert |
| Beweis | `prove()` liest Issuer, Mindestalter und Scope aus dem Contract, das Datum aus der Blockzeit, und liefert die Argumente für `KYCGate.verify()` |
| Speicherung | JSON-Datei mit Dateirechten 0600 |
| Demo | `contracts/scripts/demo.ts`: ganzer Ablauf auf lokaler Chain inkl. Front-Running-Versuch |

## Betrachtete Alternativen

| Option | Vorteile | Nachteile |
|---|---|---|
| W3C VC 2.0 als JSON (gewählt) | im Exposé vorgesehen, leicht lesbar | eigener Proof-Typ statt Standard-Cryptosuite |
| SD-JWT VC (RFC 9901) | Format der EUDI-PID | Signatur ECDSA, Salted Hashes über JSON – im Circuit nicht effizient prüfbar |
| ISO mdoc (18013-5) | zweites EUDI-Format | CBOR/COSE, gleiches Signaturproblem |
| Browser-Wallet (UI) | anschaulich | kein Mehrwert für die Messungen, Zeitaufwand |
| Verschlüsselte Speicherung | realistischer | für den Prototyp ohne Erkenntnisgewinn |

## Konsequenzen

- **Kein standardisierter Proof:** Ein Standard-Verifier für VCs kann das Credential nicht
  prüfen. Die Felder folgen dem Datenmodell, die Signatur nicht.
- **JSON-LD:** Die Attribute sind in keinem eigenen `@context` definiert; der v2-Kontext
  erlaubt aussteller-spezifische Begriffe über ein `@vocab` → im Standard nachprüfen.
- **Ausstellerstelle prüft keine Identität:** Sie signiert, was ihr übergeben wird. Die
  Identitätsprüfung (z. B. per eID) ist außerhalb des Umfangs.
- **Holder-Geheimnis unverschlüsselt** auf der Platte; wer die Datei hat, kann Beweise erzeugen.
- **Datum aus der Blockzeit:** Die Wallet nutzt nicht die lokale Uhr, damit Beweis und
  Contract-Prüfung dasselbe Datum sehen.
- Gemessen in der Demo (MacBook, lokal, Einzelwert inkl. Kaltstart): Beweis ≈ 1,1–1,2 s; systematische Messung in ADR-0006 (Mittelwert ≈ 0,70 s, Kaltstart ≈ 0,9 s), `verify()` ≈ 308 000 Gas,
  Calldata 324 Byte. Belastbare Werte erst mit den Benchmarks (n = 30).

## Review

- Code geprüft am: 2026-12-11
- Tests: `cd wallet && npm test` (9 Tests), `cd contracts && npm test` (12 Tests), `npm run demo`
