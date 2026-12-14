//! Prüflogik des KYC-Nachweises für die RISC-Zero-zkVM.
//!
//! Prüft exakt dieselbe Aussage wie `circuits/src/kyc.circom`:
//!   1. Issuer-Signatur (EdDSA-Poseidon auf BabyJubJub, kompatibel zu circomlib)
//!   2. Volljährigkeit: birthDate + minAgeYears * 10000 <= currentDate (JJJJMMTT)
//!   3. Gültigkeit:     currentDate <= expiryDate
//!   4. EU-Wohnsitz:    residenceCountry in den 27 Mitgliedstaaten (ISO 3166-1 numerisch)
//!   5. Holder-Bindung: Credential enthält Poseidon(holderSecret)
//!   6. Nullifier:      Poseidon(holderSecret, scope)
//!   7. Adressbindung:  boundAddress steht im öffentlichen Journal
//!
//! Unterschied zum Circuit: Die Bereichsprüfungen (Num2Bits) entfallen, weil Datumswerte als
//! `u32` und das Mindestalter als `u8` eingelesen werden – größere Werte sind nicht darstellbar.

use ark_bn254::Fr;
use ark_ff::{AdditiveGroup, BigInteger, Field, PrimeField};
use light_poseidon::{Poseidon, PoseidonHasher};
use serde::{Deserialize, Serialize};
use std::str::FromStr;

/// ISO 3166-1 numerisch, 27 EU-Mitgliedstaaten (wie im Circuit).
pub const EU: [u32; 27] = [
    40, 56, 100, 191, 196, 203, 208, 233, 246, 250, 276, 300, 348, 372, 380, 428, 440, 442, 470,
    528, 616, 620, 642, 703, 705, 724, 752,
];

/// Eingaben des Beweises. Feldelemente als Dezimalzahlen (wie bei snarkjs).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KycInput {
    // öffentlich
    pub issuer_ax: String,
    pub issuer_ay: String,
    pub current_date: u32,
    pub min_age_years: u8,
    pub scope: String,
    pub bound_address: String,
    // privat
    pub birth_date: u32,
    pub residence_country: u32,
    pub expiry_date: u32,
    pub holder_secret: String,
    pub sig_r8x: String,
    pub sig_r8y: String,
    pub sig_s: String,
}

/// Öffentliches Ergebnis (Journal). Entspricht den öffentlichen Signalen des Groth16-Beweises.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KycJournal {
    pub nullifier: [u8; 32],
    pub issuer_ax: [u8; 32],
    pub issuer_ay: [u8; 32],
    pub current_date: u32,
    pub min_age_years: u8,
    pub scope: [u8; 32],
    pub bound_address: [u8; 32],
}

#[derive(Debug, PartialEq, Eq)]
pub enum KycError {
    BadInput(&'static str),
    InvalidSignature,
    TooYoung,
    Expired,
    NotEu,
}

/// Führt alle Prüfungen aus; bei Erfolg das Journal, sonst der erste fehlgeschlagene Punkt.
pub fn check(input: &KycInput) -> Result<KycJournal, KycError> {
    let fe = |s: &str, what| parse_fr(s).ok_or(KycError::BadInput(what));
    let ax = fe(&input.issuer_ax, "issuerAx")?;
    let ay = fe(&input.issuer_ay, "issuerAy")?;
    let scope = fe(&input.scope, "scope")?;
    let bound = fe(&input.bound_address, "boundAddress")?;
    let secret = fe(&input.holder_secret, "holderSecret")?;
    let r8 = Point::new(fe(&input.sig_r8x, "sigR8x")?, fe(&input.sig_r8y, "sigR8y")?);
    let s = parse_scalar(&input.sig_s).ok_or(KycError::BadInput("sigS"))?;

    // 1) Holder-Bindung und Credential-Hash
    let holder_commitment = poseidon(&[secret]);
    let msg = poseidon(&[
        Fr::from(input.birth_date),
        Fr::from(input.residence_country),
        Fr::from(input.expiry_date),
        holder_commitment,
    ]);
    if !verify_eddsa_poseidon(&Point::new(ax, ay), &r8, &s, msg) {
        return Err(KycError::InvalidSignature);
    }

    // 2) Volljährigkeit (u64, kein Überlauf möglich)
    if input.birth_date as u64 + input.min_age_years as u64 * 10_000 > input.current_date as u64 {
        return Err(KycError::TooYoung);
    }
    // 3) Gültigkeit
    if input.current_date > input.expiry_date {
        return Err(KycError::Expired);
    }
    // 4) EU-Wohnsitz
    if !EU.contains(&input.residence_country) {
        return Err(KycError::NotEu);
    }
    // 6) Nullifier
    let nullifier = poseidon(&[secret, scope]);

    Ok(KycJournal {
        nullifier: to_bytes(nullifier),
        issuer_ax: to_bytes(ax),
        issuer_ay: to_bytes(ay),
        current_date: input.current_date,
        min_age_years: input.min_age_years,
        scope: to_bytes(scope),
        bound_address: to_bytes(bound),
    })
}

// ---------------------------------------------------------------------------------------
// Poseidon (circomlib-Parameter)

pub fn poseidon(inputs: &[Fr]) -> Fr {
    Poseidon::<Fr>::new_circom(inputs.len())
        .expect("Poseidon-Parameter")
        .hash(inputs)
        .expect("Poseidon-Hash")
}

// ---------------------------------------------------------------------------------------
// BabyJubJub (circomlib): a·x² + y² = 1 + d·x²·y² über dem Skalarfeld von BN254

const A: u64 = 168_700;
const D: u64 = 168_696;
const BASE8_X: &str = "5299619240641551281634865583518297030282874472190772894086521144482721001553";
const BASE8_Y: &str = "16950150798460657717958625567821834550301663161624707787222815936182638968203";
/// Ordnung der von Base8 erzeugten Untergruppe (circomlib `babyJub.subOrder`).
const SUB_ORDER: &str = "2736030358979909402780800718157159386076813972158567259200215660948447373041";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Point {
    pub x: Fr,
    pub y: Fr,
}

impl Point {
    pub fn new(x: Fr, y: Fr) -> Self {
        Self { x, y }
    }
    pub fn on_curve(&self) -> bool {
        let (x2, y2) = (self.x.square(), self.y.square());
        Fr::from(A) * x2 + y2 == Fr::ONE + Fr::from(D) * x2 * y2
    }
}

/// Projektive Koordinaten (X:Y:Z) mit x = X/Z, y = Y/Z; vermeidet Inversionen in der Schleife.
#[derive(Clone, Copy)]
struct Proj {
    x: Fr,
    y: Fr,
    z: Fr,
}

impl Proj {
    const IDENTITY: Proj = Proj { x: Fr::ZERO, y: Fr::ONE, z: Fr::ONE };

    fn from_affine(p: &Point) -> Self {
        Proj { x: p.x, y: p.y, z: Fr::ONE }
    }

    /// Vollständige Additionsformel für Twisted-Edwards-Kurven
    /// (Bernstein et al. 2008, „add-2008-bbjlp“); gilt auch für Verdopplung.
    fn add(&self, o: &Proj) -> Proj {
        let a = self.z * o.z;
        let b = a.square();
        let c = self.x * o.x;
        let d = self.y * o.y;
        let e = Fr::from(D) * c * d;
        let f = b - e;
        let g = b + e;
        Proj {
            x: a * f * ((self.x + self.y) * (o.x + o.y) - c - d),
            y: a * g * (d - Fr::from(A) * c),
            z: f * g,
        }
    }

    fn mul(&self, k: &[bool]) -> Proj {
        // Bits von höchstwertig zu niedrigstwertig (Double-and-Add)
        let mut acc = Proj::IDENTITY;
        for &bit in k {
            acc = acc.add(&acc);
            if bit {
                acc = acc.add(self);
            }
        }
        acc
    }

    fn to_affine(self) -> Point {
        let zi = self.z.inverse().expect("Z != 0 bei vollständiger Formel");
        Point::new(self.x * zi, self.y * zi)
    }
}

/// Wie `eddsa.verifyPoseidon` in circomlibjs:
/// S < subOrder, R8 und A auf der Kurve, S·Base8 == R8 + (8·Poseidon(R8, A, M))·A.
pub fn verify_eddsa_poseidon(pk: &Point, r8: &Point, s: &ScalarBits, msg: Fr) -> bool {
    if !s.below_sub_order || !pk.on_curve() || !r8.on_curve() {
        return false;
    }
    let base8 = Point::new(parse_fr(BASE8_X).unwrap(), parse_fr(BASE8_Y).unwrap());
    let hm = poseidon(&[r8.x, r8.y, pk.x, pk.y, msg]);

    let left = Proj::from_affine(&base8).mul(&s.bits).to_affine();
    // (8·hm)·A = 8·(hm·A): dreimal verdoppeln
    let mut ha = Proj::from_affine(pk).mul(&bits_be(&hm.into_bigint().to_bits_be()));
    for _ in 0..3 {
        ha = ha.add(&ha);
    }
    let right = Proj::from_affine(r8).add(&ha).to_affine();
    left == right
}

// ---------------------------------------------------------------------------------------
// Hilfsfunktionen

/// Skalar S der Signatur als Bitfolge (höchstwertig zuerst) plus Bereichsprüfung.
pub struct ScalarBits {
    bits: Vec<bool>,
    below_sub_order: bool,
}

fn parse_scalar(s: &str) -> Option<ScalarBits> {
    // S < subOrder < r, daher reicht der Vergleich als Feldelement-Ganzzahl.
    let v = parse_fr(s)?.into_bigint();
    let limit = parse_fr(SUB_ORDER)?.into_bigint();
    // Werte >= r würden beim Parsen schon abgelehnt (siehe parse_fr).
    Some(ScalarBits { bits: bits_be(&v.to_bits_be()), below_sub_order: v < limit })
}

/// Dezimalzahl → Feldelement; lehnt Werte >= r ab (keine stille Reduktion).
pub fn parse_fr(s: &str) -> Option<Fr> {
    let f = Fr::from_str(s).ok()?;
    (f.into_bigint().to_string() == s.trim_start_matches('0') || (s.chars().all(|c| c == '0') && !s.is_empty()))
        .then_some(f)
}

fn bits_be(bits: &[bool]) -> Vec<bool> {
    // führende Nullen weglassen spart Verdopplungen
    let first = bits.iter().position(|&b| b).unwrap_or(bits.len());
    bits[first..].to_vec()
}

pub fn to_bytes(f: Fr) -> [u8; 32] {
    let v = f.into_bigint().to_bytes_be();
    let mut out = [0u8; 32];
    out.copy_from_slice(&v);
    out
}

pub fn to_decimal(b: &[u8; 32]) -> String {
    Fr::from_be_bytes_mod_order(b).into_bigint().to_string()
}
