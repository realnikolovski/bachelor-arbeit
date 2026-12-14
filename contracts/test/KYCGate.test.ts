// Integrationstests: echte Groth16-Beweise gegen den generierten Verifier und KYCGate.
// Voraussetzung: `npm run build` in ../circuits und `npm run sync-verifier` hier.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { network } from "hardhat";
import { getAddress } from "viem";
import { createIssuer, prove, shutdown, type Issuer, type Attributes, type GateCall } from "./proof.ts";

const { viem, networkHelpers } = await network.create();
const { time, loadFixture } = networkHelpers;

// Testdatum relativ zur echten Uhr: Der lokale Knoten startet mit der aktuellen Zeit,
// und Blockzeiten können nur vorwärts gestellt werden. Daher: in 30 Tagen, 12:00 UTC.
const DAY = 86400n;
const ymd = (ts: bigint) => {
  const d = new Date(Number(ts) * 1000);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
};
const NOON = (BigInt(Math.floor(Date.now() / 1000)) / DAY + 30n) * DAY + 12n * 3600n;
const TODAY = ymd(NOON);
const YESTERDAY = ymd(NOON - DAY);
const TOMORROW = ymd(NOON + DAY);
const DAY_BEFORE_YESTERDAY = ymd(NOON - 2n * DAY);
const ADULT_DE: Attributes = { birthDate: 19990415, residenceCountry: 276, expiryDate: 20310101 };

let issuer: Issuer;
before(async () => { issuer = await createIssuer(); });
after(shutdown);

async function deploy() {
  await time.increaseTo(NOON - 3600n);
  const [alice, mallory] = await viem.getWalletClients();
  const verifier = await viem.deployContract("Groth16Verifier");
  const [ax, ay] = issuer.issuerPubKey.map((c: unknown) => issuer.eddsa.F.toObject(c) as bigint);
  const gate = await viem.deployContract("KYCGate", [verifier.address, ax, ay, 18]);
  const scope = await gate.read.scope();
  const asMallory = await viem.getContractAt("KYCGate", gate.address, { client: { wallet: mallory } });
  return { gate, asMallory, alice, mallory, scope };
}

function submit(gate: { write: { verify: Function } }, c: GateCall) {
  return gate.write.verify([c.pA, c.pB, c.pC, c.nullifier, c.currentDate]);
}

describe("KYCGate", () => {
  it("gültiger Beweis: Adresse wird verifiziert, Ereignis und Nullifier gespeichert", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    const call = await prove(issuer, {
      attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(),
      currentDate: TODAY, scope, boundAddress: alice.account.address,
    });
    await time.setNextBlockTimestamp(NOON);

    await viem.assertions.emitWithArgs(submit(gate, call), gate, "KycVerified", [
      alice.account.address, call.nullifier, BigInt(TODAY),
    ]);
    assert.equal(await gate.read.isVerified([alice.account.address]), true);
    assert.equal(await gate.read.nullifierOwner([call.nullifier]), getAddress(alice.account.address));
  });

  it("Gasverbrauch von verify() wird gemessen", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    const call = await prove(issuer, {
      attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(),
      currentDate: TODAY, scope, boundAddress: alice.account.address,
    });
    await time.setNextBlockTimestamp(NOON);
    const hash = await submit(gate, call);
    const publicClient = await viem.getPublicClient();
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    console.log(`    Gas verify(): ${receipt.gasUsed}`);
    assert.ok(receipt.gasUsed < 400_000n);
  });

  it("Front-Running: fremde Adresse kann einen abgefangenen Beweis nicht nutzen", async () => {
    const { gate, asMallory, alice, scope } = await loadFixture(deploy);
    const call = await prove(issuer, {
      attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(),
      currentDate: TODAY, scope, boundAddress: alice.account.address,
    });
    await time.setNextBlockTimestamp(NOON);
    await viem.assertions.revertWithCustomError(submit(asMallory, call), gate, "InvalidProof");
  });

  it("Sybil-Schutz: dasselbe Credential kann keine zweite Adresse verifizieren", async () => {
    const { gate, asMallory, alice, mallory, scope } = await loadFixture(deploy);
    const holderSecret = issuer.newHolderSecret();
    const base = { attrs: ADULT_DE, holderSecret, currentDate: TODAY, scope };
    await time.setNextBlockTimestamp(NOON);
    await submit(gate, await prove(issuer, { ...base, boundAddress: alice.account.address }));

    const second = await prove(issuer, { ...base, boundAddress: mallory.account.address });
    await viem.assertions.revertWithCustomErrorWithArgs(
      submit(asMallory, second), gate, "NullifierAlreadyUsed",
      [second.nullifier, alice.account.address],
    );
  });

  it("Erneute Prüfung derselben Adresse aktualisiert das Datum", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    const holderSecret = issuer.newHolderSecret();
    await time.setNextBlockTimestamp(NOON);
    await submit(gate, await prove(issuer, {
      attrs: ADULT_DE, holderSecret, currentDate: TODAY, scope, boundAddress: alice.account.address,
    }));

    const later = NOON + 30n * DAY;
    await time.setNextBlockTimestamp(later);
    await submit(gate, await prove(issuer, {
      attrs: ADULT_DE, holderSecret, currentDate: ymd(later), scope, boundAddress: alice.account.address,
    }));
    assert.equal(await gate.read.verifiedOn([alice.account.address]), BigInt(ymd(later)));
  });

  it("Datum: gestern wird akzeptiert (Beweis kurz vor Mitternacht erzeugt)", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    const call = await prove(issuer, {
      attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(),
      currentDate: TODAY, scope, boundAddress: alice.account.address,
    });
    await time.setNextBlockTimestamp(NOON + 12n * 3600n + 30n); // nächster Tag, 00:00:30 UTC
    await submit(gate, call);
    assert.equal(await gate.read.isVerified([alice.account.address]), true);
  });

  it("Datum: vorgestern und morgen werden abgelehnt", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    for (const date of [DAY_BEFORE_YESTERDAY, TOMORROW]) {
      const call = await prove(issuer, {
        attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(),
        currentDate: date, scope, boundAddress: alice.account.address,
      });
      await time.setNextBlockTimestamp((await time.latest()) + 1);
      await viem.assertions.revertWithCustomErrorWithArgs(
        submit(gate, call), gate, "InvalidDate", [BigInt(date), BigInt(TODAY)],
      );
    }
  });

  it("Beweis mit niedrigerem Mindestalter (16) wird abgelehnt", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    const call = await prove(issuer, {
      attrs: { ...ADULT_DE, birthDate: TODAY - 170000 }, // genau 17 Jahre alt
      holderSecret: issuer.newHolderSecret(), minAgeYears: 16,
      currentDate: TODAY, scope, boundAddress: alice.account.address,
    });
    await time.setNextBlockTimestamp(NOON);
    await viem.assertions.revertWithCustomError(submit(gate, call), gate, "InvalidProof");
  });

  it("Credential eines fremden Issuers wird abgelehnt", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    const call = await prove(issuer, {
      attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(), signWith: randomBytes(32),
      currentDate: TODAY, scope, boundAddress: alice.account.address,
    });
    await time.setNextBlockTimestamp(NOON);
    await viem.assertions.revertWithCustomError(submit(gate, call), gate, "InvalidProof");
  });

  it("Beweis für eine andere Anwendung (anderer Scope) wird abgelehnt", async () => {
    const { gate, alice } = await loadFixture(deploy);
    const call = await prove(issuer, {
      attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(),
      currentDate: TODAY, scope: 0xC0FFEEn, boundAddress: alice.account.address,
    });
    await time.setNextBlockTimestamp(NOON);
    await viem.assertions.revertWithCustomError(submit(gate, call), gate, "InvalidProof");
  });

  it("Beweis gilt nur auf einer Chain: gleiche Contract-Adresse, andere Chain-ID → abgelehnt", async () => {
    const { gate, alice, scope } = await loadFixture(deploy);
    // Zweite, unabhängige Chain mit anderer Chain-ID. Gleiche Konten und gleiche Deploy-Reihenfolge
    // ergeben dieselbe Contract-Adresse; der Scope unterscheidet sich dann nur durch die Chain-ID.
    const other = await network.create({ override: { chainId: 31338 } });
    await other.networkHelpers.time.increaseTo(NOON - 3600n);
    const verifierB = await other.viem.deployContract("Groth16Verifier");
    const [ax, ay] = issuer.issuerPubKey.map((c: unknown) => issuer.eddsa.F.toObject(c) as bigint);
    const gateB = await other.viem.deployContract("KYCGate", [verifierB.address, ax, ay, 18]);
    assert.equal(gateB.address, gate.address);
    assert.notEqual(await gateB.read.scope(), scope);

    const call = await prove(issuer, {
      attrs: ADULT_DE, holderSecret: issuer.newHolderSecret(),
      currentDate: TODAY, scope, boundAddress: alice.account.address,
    });
    await other.networkHelpers.time.setNextBlockTimestamp(NOON);
    await other.viem.assertions.revertWithCustomError(submit(gateB, call), gateB, "InvalidProof");
    // Gegenprobe: derselbe Beweis ist auf der ursprünglichen Chain gültig
    await time.setNextBlockTimestamp(NOON);
    await submit(gate, call);
    assert.equal(await gate.read.isVerified([alice.account.address]), true);
    await other.close?.();
  });
});

describe("DateLib", () => {
  async function deployHarness() {
    return viem.deployContract("DateLibHarness");
  }

  // Erwartungswert aus der JavaScript-Datumsberechnung (UTC)
  const expected = (ts: number) => {
    const d = new Date(ts * 1000);
    return BigInt(d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate());
  };

  it("Sonderfälle: Epoche, Schalttage, Jahrhundertjahre, Tagesgrenzen", async () => {
    const lib = await loadFixture(deployHarness);
    const cases = [
      Date.UTC(1970, 0, 1), Date.UTC(2000, 1, 29), Date.UTC(2024, 1, 29), Date.UTC(2024, 2, 1),
      Date.UTC(2026, 11, 31, 23, 59, 59), Date.UTC(2027, 0, 1), Date.UTC(2100, 1, 28),
      Date.UTC(2100, 2, 1), // 2100 ist kein Schaltjahr
    ].map((ms) => ms / 1000);
    for (const ts of cases) {
      assert.equal(await lib.read.toYYYYMMDD([BigInt(ts)]), expected(ts), new Date(ts * 1000).toISOString());
    }
  });

  it("stimmt für 500 zufällige Zeitpunkte (1970–2200) mit JavaScript überein", async () => {
    const lib = await loadFixture(deployHarness);
    const max = Date.UTC(2200, 0, 1) / 1000;
    for (let i = 0; i < 500; i++) {
      const ts = Math.floor(Math.random() * max);
      assert.equal(await lib.read.toYYYYMMDD([BigInt(ts)]), expected(ts), String(ts));
    }
  });
});
