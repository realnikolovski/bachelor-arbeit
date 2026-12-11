// End-to-End-Ablauf auf einer lokalen Chain:
// Ausstellerstelle → Wallet → Beweis → KYCGate. Zeigt, was on-chain sichtbar wird.
//   npx hardhat run scripts/demo.ts
import { network } from "hardhat";
import { Issuer, HolderWallet, shutdown, timestampToInt } from "../../wallet/src/index.ts";

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();
const [, alice, mallory] = await viem.getWalletClients();
const log = (s = "") => console.log(s);

// 1) Ausstellerstelle und Contracts
const issuer = await Issuer.create();
const verifier = await viem.deployContract("Groth16Verifier");
const gate = await viem.deployContract("KYCGate", [verifier.address, issuer.publicKey.Ax, issuer.publicKey.Ay, 18]);
log(`KYCGate:      ${gate.address}`);

// 2) Wallet erhält ein Credential (Commitment statt Geheimnis an die Ausstellerstelle)
const wallet = HolderWallet.create();
const vc = await issuer.issue({
  birthDate: "1999-04-15",
  residenceCountry: "DE",
  holderCommitment: await wallet.commitment(),
  validUntil: new Date("2031-01-01T00:00:00Z"),
});
await wallet.receive(vc);
log("\nCredential (bleibt in der Wallet):");
log(JSON.stringify(vc.credentialSubject, null, 2));

// 3) Anforderungen aus dem Contract lesen, Datum aus der Blockzeit
const block = await publicClient.getBlock();
const request = {
  issuerAx: await gate.read.issuerAx(),
  issuerAy: await gate.read.issuerAy(),
  minAgeYears: Number(await gate.read.minAgeYears()),
  scope: await gate.read.scope(),
  address: alice.account.address,
  today: timestampToInt(block.timestamp),
};

// 4) Beweis lokal erzeugen und einreichen
const { call, provingTimeMs } = await wallet.prove(request);
log(`\nBeweis erzeugt in ${provingTimeMs.toFixed(0)} ms`);
// 4b) Angriff: Mallory sieht den Beweis im Mempool und reicht ihn zuerst ein (Front-Running)
const asMallory = await viem.getContractAt("KYCGate", gate.address, { client: { wallet: mallory } });
try {
  await asMallory.write.verify([call.pA, call.pB, call.pC, call.nullifier, call.currentDate]);
  log("\nFront-Running: NICHT abgewehrt (Fehler!)");
} catch (e) {
  const name = (e as any).walk?.((x: any) => x?.data?.errorName)?.data?.errorName;
  log(`\nFront-Running abgewehrt: ${name ?? (e as Error).message.split("\n")[0]}`);
}

const asAlice = await viem.getContractAt("KYCGate", gate.address, { client: { wallet: alice } });
const hash = await asAlice.write.verify([call.pA, call.pB, call.pC, call.nullifier, call.currentDate]);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
log(`\nverify() durch Alice: ${receipt.status}, ${receipt.gasUsed} Gas`);

// 5) Was steht on-chain?
const tx = await publicClient.getTransaction({ hash });
log("\nOn-chain sichtbar:");
log(`  Absender:   ${tx.from}`);
log(`  Calldata:   ${(tx.input.length - 2) / 2} Byte (Beweis, Nullifier, Datum)`);
log(`  Nullifier:  0x${call.nullifier.toString(16)}`);
log(`  Datum:      ${call.currentDate}`);
log(`  verifiziert: ${await gate.read.isVerified([alice.account.address])}`);
const leaks = ["19990415", "276", "20310101"].filter((v) => tx.input.includes(BigInt(v).toString(16).padStart(64, "0")));
log(`  Geburtsdatum/Land/Ablaufdatum in Calldata: ${leaks.length ? "JA: " + leaks : "nein"}`);

await shutdown();
