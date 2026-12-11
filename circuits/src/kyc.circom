pragma circom 2.2.2;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "../node_modules/circomlib/circuits/eddsaposeidon.circom";
include "../node_modules/circomlib/circuits/comparators.circom";
include "../node_modules/circomlib/circuits/bitify.circom";

/*
 * KYC-Nachweis ohne Offenlegung personenbezogener Daten.
 *
 * Bewiesen wird:
 *   1. Das Credential wurde vom angegebenen Issuer signiert (EdDSA/Poseidon, BabyJubJub).
 *   2. Volljährigkeit:     birthDate + minAgeYears * 10000 <= currentDate   (Datum als JJJJMMTT)
 *   3. Gültigkeit:         currentDate <= expiryDate
 *   4. EU-Wohnsitz:        residenceCountry ∈ {27 EU-Mitgliedstaaten} (ISO 3166-1 numerisch)
 *   5. Bindung an Holder:  Credential enthält Poseidon(holderSecret)
 *   6. Nullifier:          Poseidon(holderSecret, scope) – eindeutig je Holder und Anwendung
 *   7. Adressbindung:      boundAddress ist Teil der öffentlichen Eingaben; der Contract
 *                          vergleicht es mit msg.sender (Schutz gegen Front-Running).
 *
 * Öffentlich:  issuerAx, issuerAy, currentDate, minAgeYears, scope, boundAddress, nullifier (Ausgabe)
 * Privat:      birthDate, residenceCountry, expiryDate, holderSecret, Signatur (R8x, R8y, S)
 *
 * Datumsformat JJJJMMTT: Die Addition von minAgeYears * 10000 entspricht exakt
 * „minAgeYears Jahre später“ und die Ganzzahl-Ordnung entspricht der Kalender-Ordnung.
 * Ein am 29.02. Geborener (20080229 + 180000 = 20260229) gilt ab dem 01.03. als volljährig.
 */

// Prüft, ob `in` einem der 27 EU-Ländercodes entspricht (Produkt der Differenzen = 0).
template IsEuMember() {
    signal input in;

    // ISO 3166-1 numerisch, Stand: 27 Mitgliedstaaten
    var EU[27] = [
         40,  // AT Österreich
         56,  // BE Belgien
        100,  // BG Bulgarien
        191,  // HR Kroatien
        196,  // CY Zypern
        203,  // CZ Tschechien
        208,  // DK Dänemark
        233,  // EE Estland
        246,  // FI Finnland
        250,  // FR Frankreich
        276,  // DE Deutschland
        300,  // GR Griechenland
        348,  // HU Ungarn
        372,  // IE Irland
        380,  // IT Italien
        428,  // LV Lettland
        440,  // LT Litauen
        442,  // LU Luxemburg
        470,  // MT Malta
        528,  // NL Niederlande
        616,  // PL Polen
        620,  // PT Portugal
        642,  // RO Rumänien
        703,  // SK Slowakei
        705,  // SI Slowenien
        724,  // ES Spanien
        752   // SE Schweden
    ];

    signal acc[27];
    acc[0] <== in - EU[0];
    for (var i = 1; i < 27; i++) {
        acc[i] <== acc[i - 1] * (in - EU[i]);
    }
    acc[26] === 0;
}

template KycProof() {
    // ---------------- öffentliche Eingaben ----------------
    signal input issuerAx;       // öffentlicher Schlüssel des Issuers (BabyJubJub)
    signal input issuerAy;
    signal input currentDate;    // JJJJMMTT, vom Contract gegen block.timestamp geprüft
    signal input minAgeYears;    // z. B. 18
    signal input scope;          // Anwendungskennung (z. B. Contract-Adresse)
    signal input boundAddress;   // Ethereum-Adresse, die den Nachweis einreichen darf

    // ---------------- private Eingaben --------------------
    signal input birthDate;         // JJJJMMTT
    signal input residenceCountry;  // ISO 3166-1 numerisch
    signal input expiryDate;        // JJJJMMTT
    signal input holderSecret;      // nur dem Holder bekannt

    signal input sigR8x;            // EdDSA-Signatur des Issuers
    signal input sigR8y;
    signal input sigS;

    // ---------------- Ausgabe ----------------------------
    signal output nullifier;

    // 0) Bereichsprüfungen: Vergleicher setzen Eingaben < 2^32 voraus.
    //    Ohne diese Prüfung könnten Feldüberläufe den Vergleich umgehen.
    component rBirth  = Num2Bits(32); rBirth.in  <== birthDate;
    component rExpiry = Num2Bits(32); rExpiry.in <== expiryDate;
    component rNow    = Num2Bits(32); rNow.in    <== currentDate;
    component rAge    = Num2Bits(8);  rAge.in    <== minAgeYears;

    // 1) Holder-Bindung
    component holderCommitment = Poseidon(1);
    holderCommitment.inputs[0] <== holderSecret;

    // 2) Credential-Hash und Issuer-Signatur
    component credentialHash = Poseidon(4);
    credentialHash.inputs[0] <== birthDate;
    credentialHash.inputs[1] <== residenceCountry;
    credentialHash.inputs[2] <== expiryDate;
    credentialHash.inputs[3] <== holderCommitment.out;

    component sig = EdDSAPoseidonVerifier();
    sig.enabled <== 1;
    sig.Ax  <== issuerAx;
    sig.Ay  <== issuerAy;
    sig.R8x <== sigR8x;
    sig.R8y <== sigR8y;
    sig.S   <== sigS;
    sig.M   <== credentialHash.out;

    // 3) Volljährigkeit: birthDate + minAgeYears * 10000 <= currentDate
    //    birthDate < 2^32 und minAgeYears * 10000 < 2^22 → Summe < 2^33, daher 33 Bit.
    component adult = LessEqThan(33);
    adult.in[0] <== birthDate + minAgeYears * 10000;
    adult.in[1] <== currentDate;
    adult.out === 1;

    // 4) Credential nicht abgelaufen: currentDate <= expiryDate
    component notExpired = LessEqThan(32);
    notExpired.in[0] <== currentDate;
    notExpired.in[1] <== expiryDate;
    notExpired.out === 1;

    // 5) EU-Wohnsitz
    component eu = IsEuMember();
    eu.in <== residenceCountry;

    // 6) Nullifier
    component n = Poseidon(2);
    n.inputs[0] <== holderSecret;
    n.inputs[1] <== scope;
    nullifier <== n.out;

    // 7) Adressbindung: boundAddress geht in keine Prüfung ein, muss aber in einer
    //    Constraint vorkommen, damit es fest an den Beweis gebunden ist
    //    (gleiches Vorgehen wie Semaphore). Ein Beweis für Adresse A ist für Adresse B ungültig.
    signal boundAddressSquared;
    boundAddressSquared <== boundAddress * boundAddress;
}

component main { public [issuerAx, issuerAy, currentDate, minAgeYears, scope, boundAddress] } = KycProof();
