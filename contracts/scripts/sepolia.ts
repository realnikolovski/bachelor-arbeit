// Deployment und Messung auf einem echten Netz (Sepolia), lokal testbar:
//   npx hardhat run scripts/sepolia.ts                      (lokale Chain, Probelauf)
//   npx hardhat run scripts/sepolia.ts --network sepolia    (fragt nach dem Keystore-Passwort)
//   SEPOLIA_N=3 …                                            (Anzahl der Verifikationen, Standard 10)
//
// 1) Deployt Groth16Verifier und KYCGate – oder verwendet ein früheres Deployment
//    (deployments/<netz>.json).
// 2) Erzeugt je Probe eine neue Wallet und eine frische Einmal-Adresse, die vom Deployer genau
//    die Gebühr für die geschätzte Gasmenge erhält, und reicht den Beweis ein. Gemessen werden Gas, Kosten und die Zeit bis zur
//    Aufnahme in einen Block.
// Ergebnis: benchmarks/results/<netz>-<Datum>T<Uhrzeit>.json (UTC)
import { createHash, randomBytes } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { network } from "hardhat";
import { createWalletClient, custom, formatEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { DEFAULT_ARTIFACTS, HolderWallet, Issuer, shutdown, timestampToInt } from "../../wallet/src/index.ts";

const N = Number(process.env.SEPOLIA_N ?? 10);
const ROOT = new URL("../../", import.meta.url).pathname;
const BUILD = ROOT + "circuits/build/";

const connection = await network.create();
const { viem, networkName } = connection;
const publicClient = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const chainId = await publicClient.getChainId();
const isLocal = networkName === "default"; // In-Process-Chain: nichts speichern
const log = (s = "") => console.log(s);
const explorer = (kind: "tx" | "address", v: string) =>
  chainId === 11155111 ? `https://sepolia.etherscan.io/${kind}/${v}` : v;

log(`Netz: ${networkName} (chainId ${chainId}) · Deployer: ${deployer.account.address}`);
log(`Guthaben: ${formatEther(await publicClient.getBalance({ address: deployer.account.address }))} ETH`);

// ---- 1) Ausstellerstelle: Schlüssel muss zum deployten Contract passen und wird gespeichert --
// Nur Testnetz-Schlüssel einer simulierten Stelle; liegt in contracts/secrets/ (gitignored).
const issuerFile = `${ROOT}contracts/secrets/issuer-${networkName}.json`;
const deploymentFile = `${ROOT}contracts/deployments/${networkName}.json`;
let issuer: Issuer;
if (!isLocal && existsSync(issuerFile)) {
  const { privateKey } = JSON.parse(await readFile(issuerFile, "utf8"));
  issuer = await Issuer.create({ privateKey: Buffer.from(privateKey, "hex") });
} else {
  const privateKey = randomBytes(32);
  issuer = await Issuer.create({ privateKey });
  if (!isLocal) {
    await mkdir(`${ROOT}contracts/secrets`, { recursive: true });
    await writeFile(issuerFile, JSON.stringify({ privateKey: privateKey.toString("hex") }, null, 2), { mode: 0o600 });
  }
}

// ---- 2) Deployment (oder Wiederverwendung) ------------------------------------------------
const sha256 = async (p: string) => createHash("sha256").update(await readFile(p)).digest("hex");
const artifactHashes = {
  zkey: await sha256(DEFAULT_ARTIFACTS.zkey),
  verificationKey: await sha256(BUILD + "verification_key.json"),
};

type Deployment = {
  network: string; chainId: number; deployer: string; date: string; gitCommit: string;
  issuer: { Ax: string; Ay: string }; minAgeYears: number; artifactHashes: typeof artifactHashes;
  Groth16Verifier: { address: `0x${string}`; tx: string; gasUsed: number; block: number };
  KYCGate: { address: `0x${string}`; tx: string; gasUsed: number; block: number };
};
let deployment: Deployment | undefined =
  !isLocal && existsSync(deploymentFile) ? JSON.parse(await readFile(deploymentFile, "utf8")) : undefined;

if (deployment) {
  if (deployment.artifactHashes.zkey !== artifactHashes.zkey) {
    throw new Error("Lokaler zkey passt nicht zum deployten Verifier (Circuit neu gebaut?). Siehe ADR-0007.");
  }
  if (deployment.issuer.Ax !== issuer.publicKey.Ax.toString()) {
    throw new Error(`Ausstellerschlüssel in ${issuerFile} passt nicht zum Deployment.`);
  }
  log(`\nVorhandenes Deployment: KYCGate ${explorer("address", deployment.KYCGate.address)}`);
} else {
  log("\nDeploye Groth16Verifier …");
  const v = await deploy("Groth16Verifier", []);
  log(`  ${explorer("address", v.address)} (${v.gasUsed} Gas)`);
  log("Deploye KYCGate …");
  const g = await deploy("KYCGate", [v.address, issuer.publicKey.Ax, issuer.publicKey.Ay, 18]);
  log(`  ${explorer("address", g.address)} (${g.gasUsed} Gas)`);
  deployment = {
    network: networkName, chainId, deployer: deployer.account.address, date: new Date().toISOString(),
    gitCommit: execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim(),
    issuer: { Ax: issuer.publicKey.Ax.toString(), Ay: issuer.publicKey.Ay.toString() },
    minAgeYears: 18, artifactHashes, Groth16Verifier: v, KYCGate: g,
  };
  if (!isLocal) {
    await mkdir(`${ROOT}contracts/deployments`, { recursive: true });
    await writeFile(deploymentFile, JSON.stringify(deployment, null, 2) + "\n");
    log(`Gespeichert: contracts/deployments/${networkName}.json`);
  }
}
const gate = await viem.getContractAt("KYCGate", deployment.KYCGate.address);
const base = {
  issuerAx: await gate.read.issuerAx(),
  issuerAy: await gate.read.issuerAy(),
  minAgeYears: Number(await gate.read.minAgeYears()),
  scope: await gate.read.scope(),
};

// ---- 3) Verifikationen von frischen Einmal-Adressen ----------------------------------------
type Sample = {
  run: number; account: string; tx: string; block: number;
  provingMs: number; inclusionMs: number; gasUsed: number; effectiveGasPriceWei: string; costEth: string;
};
const samples: Sample[] = [];
log(`\n${N} Verifikationen:`);
for (let i = 1; i <= N; i++) {
  const account = privateKeyToAccount(generatePrivateKey());
  const wallet = HolderWallet.create();
  await wallet.receive(await issuer.issue({
    birthDate: "1999-04-15", residenceCountry: "DE",
    holderCommitment: await wallet.commitment(), validUntil: new Date("2031-01-01T00:00:00Z"),
  }));
  const today = timestampToInt((await publicClient.getBlock()).timestamp);
  const { call, provingTimeMs } = await wallet.prove({ ...base, address: account.address, today });
  const args = [call.pA, call.pB, call.pC, call.nullifier, call.currentDate] as const;

  // Gas und Gebühren ausdrücklich festlegen und die Einmal-Adresse genau dafür ausstatten.
  // (Erster Lauf scheiterte, weil die Wallet beim Senden höhere Gebühren ansetzte als geschätzt.)
  const gas = ((await gate.estimateGas.verify(args, { account: account.address })) * 12n) / 10n;
  const { baseFeePerGas } = await publicClient.getBlock();
  const maxPriorityFeePerGas = 1_000_000n; // 0,001 Gwei
  const maxFeePerGas = (baseFeePerGas ?? 0n) * 3n + maxPriorityFeePerGas;
  const fundHash = await deployer.sendTransaction({ to: account.address, value: gas * maxFeePerGas });
  await publicClient.waitForTransactionReceipt({ hash: fundHash });

  const client = createWalletClient({ account, chain: publicClient.chain, transport: custom(connection.provider) });
  const asHolder = await viem.getContractAt("KYCGate", gate.address, { client: { wallet: client } });
  const t0 = performance.now();
  const hash = await asHolder.write.verify(args, { gas, maxFeePerGas, maxPriorityFeePerGas });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  const inclusionMs = performance.now() - t0;
  if (r.status !== "success") throw new Error(`verify() fehlgeschlagen: ${hash}`);

  samples.push({
    run: i, account: account.address, tx: hash, block: Number(r.blockNumber),
    provingMs: Math.round(provingTimeMs), inclusionMs: Math.round(inclusionMs),
    gasUsed: Number(r.gasUsed), effectiveGasPriceWei: r.effectiveGasPrice.toString(),
    costEth: formatEther(r.gasUsed * r.effectiveGasPrice),
  });
  log(`  ${String(i).padStart(2)}: ${r.gasUsed} Gas · Block nach ${(inclusionMs / 1000).toFixed(1)} s · ${explorer("tx", hash)}`);
}

// ---- 4) Ergebnis ------------------------------------------------------------------------
const gasList = samples.map((s) => s.gasUsed);
const incl = samples.map((s) => s.inclusionMs).sort((a, b) => a - b);
const summary = {
  n: N,
  gasMin: Math.min(...gasList), gasMax: Math.max(...gasList),
  gasMean: Math.round(gasList.reduce((a, b) => a + b, 0) / N),
  inclusionMsMedian: incl[Math.floor((N - 1) / 2)], inclusionMsMin: incl[0], inclusionMsMax: incl[N - 1],
};
log(`\nGas ${summary.gasMin}–${summary.gasMax} (Mittel ${summary.gasMean}) · ` +
  `Aufnahme in Block: Median ${(summary.inclusionMsMedian / 1000).toFixed(1)} s`);
log(`Restguthaben Deployer: ${formatEther(await publicClient.getBalance({ address: deployer.account.address }))} ETH`);

if (!isLocal) {
  const out = `${ROOT}benchmarks/results/${networkName}-${new Date().toISOString().slice(0, 16).replace(":", "")}.json`;
  await writeFile(out, JSON.stringify({ deployment, summary, samples }, null, 2) + "\n");
  log(`Gespeichert: ${out.replace(ROOT, "")}`);
}
await shutdown();

// ---- Hilfsfunktion ------------------------------------------------------------------------
async function deploy(name: "Groth16Verifier" | "KYCGate", args: unknown[]) {
  const { contract, deploymentTransaction } = await viem.sendDeploymentTransaction(name as any, args as any);
  const r = await publicClient.waitForTransactionReceipt({ hash: deploymentTransaction.hash });
  if (r.status !== "success") throw new Error(`Deployment von ${name} fehlgeschlagen`);
  return { address: contract.address, tx: deploymentTransaction.hash, gasUsed: Number(r.gasUsed), block: Number(r.blockNumber) };
}
