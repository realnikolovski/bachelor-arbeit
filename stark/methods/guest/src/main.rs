// Guest-Programm in der RISC-Zero-zkVM: liest die (teils privaten) Eingaben, prüft sie mit
// derselben Logik wie das Circom-Circuit und schreibt nur die öffentlichen Werte ins Journal.
// Schlägt eine Prüfung fehl, bricht das Programm ab – dann entsteht kein Beweis.
use kyc_core::{check, KycInput};
use risc0_zkvm::guest::env;

fn main() {
    let input: KycInput = env::read();
    match check(&input) {
        Ok(journal) => env::commit(&journal),
        Err(e) => panic!("Nachweis nicht möglich: {e:?}"),
    }
}
