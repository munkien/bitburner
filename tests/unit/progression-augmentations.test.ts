import { describe, expect, it } from "vitest";
import {
  capReached,
  evaluateNextAugmentation,
  installLedgerFirst,
  installTargets,
  nextPurchase,
  pendingAugmentations,
  planAugmentationPurchase,
  planInstall,
} from "../../packages/suite/src/progression/augmentations";
import { LEDGER_PATH, createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { createFakeNs, type FakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { DEFAULTS } from "../../packages/suite/src/config/defaults";
import {
  GEN1,
  GEN2,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures";

function setup() {
  const fixture = loadBn1Fixture("sf4");
  const fake = createFakeNs({ fixture, scriptRam: {} });
  return { fixture, fake };
}

function failingWrite(ns: FakeNs): FakeNs {
  return new Proxy(ns, {
    get(target, prop, receiver) {
      if (prop === "write") {
        return (): void => {
          throw new Error("disk full");
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as FakeNs;
}

function cyberSecObservation(overrides: NonNullable<Parameters<typeof makeObservation>[0]> = {}) {
  return makeObservation({
    player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] },
    factions: [makeFaction({ name: "CyberSec", rep: 10_000, augmentations: [GEN1, GEN2] })],
    augmentations: [
      makeAugmentation({
        name: GEN1,
        price: 70_000_000,
        repRequirement: 10_000,
        factions: ["CyberSec"],
      }),
      makeAugmentation({
        name: GEN2,
        price: 125_000_000,
        repRequirement: 18_750,
        prerequisites: [GEN1],
        factions: ["CyberSec"],
      }),
    ],
    ...overrides,
  });
}

describe("default augmentation priority", () => {
  it("names only augmentations that exist in the v3.0.1 catalogue", () => {
    const catalogue = new Set(loadBn1Fixture("sf4").augmentations.map((aug) => aug.name));
    // The Blade's Simulacrum is a Bladeburner-faction special, not part of the
    // BN1 fixture's faction catalogue, but it exists in v3.0.1.
    catalogue.add("The Blade's Simulacrum");
    for (const name of DEFAULTS.augmentations.priority) {
      expect(catalogue.has(name), name).toBe(true);
    }
  });
});

describe("progression augmentations: planning", () => {
  it("walks the configured priority order and skips owned augmentations", () => {
    const config = makeConfig({
      augmentations: { priority: [GEN1, GEN2], keepReserve: 0 },
      spending: { ...makeConfig().spending, reserve: 0 },
    });

    const first = nextPurchase(cyberSecObservation(), createLedger("run", 0), config);
    expect(first).toMatchObject({ kind: "purchase", name: GEN1, faction: "CyberSec" });

    const second = nextPurchase(
      cyberSecObservation({ ownedAugmentations: [GEN1] }),
      createLedger("run", 0),
      config,
    );
    expect(second).toMatchObject({ kind: "needRep", name: GEN2, repRequirement: 18_750 });
  });

  it("does not offer an augmentation whose prerequisites are missing", () => {
    const config = makeConfig({ augmentations: { priority: [GEN2] } });
    const step = nextPurchase(cyberSecObservation(), createLedger("run", 0), config);
    expect(step.kind).toBe("none");
  });

  it("requires the game-reported reputation before a purchase", () => {
    const config = makeConfig({ augmentations: { priority: [GEN1] } });
    const observation = cyberSecObservation({
      factions: [makeFaction({ name: "CyberSec", rep: 999, augmentations: [GEN1] })],
    });
    const step = nextPurchase(observation, createLedger("run", 0), config);
    expect(step).toMatchObject({
      kind: "needRep",
      repRequirement: 10_000,
      reason: expect.stringContaining("10000"),
    });
  });

  it("refuses when the budget function says the reserve would be breached", () => {
    const config = makeConfig({
      augmentations: { priority: [GEN1], keepReserve: 0 },
      spending: { ...makeConfig().spending, reserve: 950_000_000 },
    });
    const observation = cyberSecObservation({
      player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] },
    });
    const step = nextPurchase(observation, createLedger("run", 0), config);
    expect(step).toMatchObject({ kind: "needMoney", name: GEN1 });
    expect(step.reason).toMatch(/below reserve/i);
  });

  it("maps the purchase step to the planner evaluation shape", () => {
    const config = makeConfig({
      spending: { ...makeConfig().spending, reserve: 0 },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });
    const evaluation = evaluateNextAugmentation(
      cyberSecObservation(),
      config,
      createLedger("run", 0),
    );

    expect(evaluation).toMatchObject({
      state: "purchasable",
      name: GEN1,
      faction: expect.objectContaining({ name: "CyberSec" }),
      augmentation: expect.objectContaining({ name: GEN1, price: 70_000_000 }),
    });
  });

  it("counts the current install cycle against the configured augmentation cap", () => {
    const observation = cyberSecObservation({ ownedAugmentations: [GEN1] });
    const ledger = createLedger("run", 0);
    const capped = makeConfig({
      spending: { ...makeConfig().spending, augmentations: { cap: 1 } },
    });
    const room = makeConfig({ spending: { ...makeConfig().spending, augmentations: { cap: 2 } } });

    expect(capReached(observation, ledger, capped)).toBe(true);
    expect(capReached(observation, ledger, room)).toBe(false);
  });

  it("plans a purchase only when the balance stays above the effective reserve", () => {
    const config = makeConfig({
      spending: { ...makeConfig().spending, reserve: 500 },
      augmentations: { priority: [GEN1], keepReserve: 900 },
    });
    const allowed = planAugmentationPurchase({
      name: GEN1,
      faction: "CyberSec",
      price: 100,
      balance: 1_000,
      config,
    });
    const refused = planAugmentationPurchase({
      name: GEN1,
      faction: "CyberSec",
      price: 200,
      balance: 1_000,
      config,
    });

    expect(allowed).toMatchObject({ allowed: true, reserve: 900, balanceAfter: 900 });
    expect(refused).toMatchObject({ allowed: false, balanceAfter: 800 });
    expect(refused.reason).toMatch(/below reserve/i);
  });
});

describe("progression augmentations: install is ledger-first", () => {
  it("writes the ledger before calling installAugmentations and records the install", () => {
    const { fake } = setup();
    const observation = makeObservation({ ownedAugmentations: [GEN1] });
    const ledger = createLedger("run", 0);

    const outcome = installLedgerFirst(fake.ns, observation, ledger, [GEN1], 9_000);

    expect(outcome.ok).toBe(true);
    expect(outcome.ledger.augmentations).toEqual([
      expect.objectContaining({ name: GEN1, installedAt: 9_000 }),
    ]);
    // The fake records every call before executing it: this is the exact order
    // the game sees, not an inferred one.
    expect(fake.calls.map((call) => call.method)).toEqual([
      "write",
      "singularity.installAugmentations",
    ]);
    expect(fake.calls.at(-1)?.args).toEqual(["main.ts"]);
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      augmentations: { name: string; installedAt: number | null }[];
    };
    expect(onDisk.augmentations).toEqual([
      expect.objectContaining({ name: GEN1, installedAt: 9_000 }),
    ]);
  });

  it("refuses to install when the ledger write fails, and never calls the game", () => {
    const { fake } = setup();
    const observation = makeObservation({ ownedAugmentations: [GEN1] });

    const outcome = installLedgerFirst(
      failingWrite(fake.ns),
      observation,
      createLedger("run", 0),
      [GEN1],
      9_000,
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.ok === false ? outcome.reason : "").toMatch(/durable ledger write/i);
    expect(fake.calls.some((call) => call.method === "singularity.installAugmentations")).toBe(
      false,
    );
    expect(fake.inspect().installedAugmentations).toEqual([]);
  });

  it("cannot install the same augmentation twice across a simulated restart", () => {
    const { fake } = setup();
    const observation = makeObservation({ ownedAugmentations: [GEN1] });
    const first = installLedgerFirst(fake.ns, observation, createLedger("run", 0), [GEN1], 9_000);
    expect(first.ok).toBe(true);

    // Simulated restart: a fresh orchestrator loads the persisted ledger and
    // replays a stale install decision. The ledger filter makes it a no-op.
    const persisted = JSON.parse(fake.fs.read(LEDGER_PATH)) as typeof first.ledger;
    const callsBefore = fake.calls.length;
    const second = installLedgerFirst(fake.ns, observation, persisted, [GEN1], 10_000);

    expect(second.ok).toBe(false);
    expect(second.ok === false ? second.reason : "").toMatch(/nothing to install/i);
    expect(fake.calls.length).toBe(callsBefore);
    expect(
      fake.calls.filter((call) => call.method === "singularity.installAugmentations"),
    ).toHaveLength(1);
  });

  it("installs observed pending purchases even when the action carries no names", () => {
    const observation = makeObservation({ ownedAugmentations: [GEN1, GEN2] });
    const ledger = createLedger("run", 0);

    expect(installTargets([], observation, ledger)).toEqual([GEN1, GEN2]);
    expect(planInstall(observation, ledger)).toMatchObject({
      allowed: true,
      names: [GEN1, GEN2],
    });
    expect(pendingAugmentations(observation, ledger)).toEqual([GEN1, GEN2]);
  });
});
