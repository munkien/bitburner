import { describe, expect, it } from "vitest";
import {
  planPostInstallReclimb,
  planProgression,
} from "../../packages/suite/src/progression/planner";
import {
  createLedger,
  recordAugmentationInstall,
  recordAugmentationPurchase,
} from "../../packages/suite/src/orchestrator/ledger";
import {
  GEN1,
  GEN2,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures";

const NOW = 1_000;

function progressionConfig(overrides: Parameters<typeof makeConfig>[0] = {}) {
  return makeConfig({
    spending: { ...makeConfig().spending, reserve: 0 },
    augmentations: { priority: [GEN1, GEN2], keepReserve: 0 },
    ...overrides,
  });
}

function cyberSecObservation(overrides: Parameters<typeof makeObservation>[0] = {}) {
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

describe("progression planner", () => {
  it("routes to rep work when the game's augmentation gate is unmet", () => {
    const observation = cyberSecObservation({
      factions: [makeFaction({ name: "CyberSec", rep: 5_000, augmentations: [GEN1] })],
    });
    const plan = planProgression(observation, progressionConfig(), createLedger("run", 0));

    expect(plan.phase).toBe("rep");
    expect(plan.intent).toMatchObject({
      kind: "work",
      faction: "CyberSec",
      targetRep: 10_000,
      workType: "hacking",
    });
    expect(plan.nextGoal).toContain("10000");
  });

  it("routes to a budgeted purchase when rep and reserve both allow it", () => {
    const plan = planProgression(
      cyberSecObservation(),
      progressionConfig(),
      createLedger("run", 0),
    );

    expect(plan.phase).toBe("augments");
    expect(plan.intent).toMatchObject({
      kind: "purchase",
      name: GEN1,
      faction: "CyberSec",
      price: 70_000_000,
    });
    expect(plan.reason).toMatch(/reserve/i);
  });

  it("routes to money when the next augmentation is unaffordable", () => {
    const observation = cyberSecObservation({
      player: { money: 1_000, hackingLevel: 10, portOpeners: [] },
    });
    const plan = planProgression(observation, progressionConfig(), createLedger("run", 0));

    expect(plan.phase).toBe("money");
    expect(plan.intent).toEqual({ kind: "farm", reason: expect.any(String) });
    expect(plan.nextGoal).toContain("afford");
    expect(plan.nextGoal).toContain(GEN1);
  });

  it("refuses to purchase when the cap is reached even with nothing pending", () => {
    const observation = cyberSecObservation();
    const ledger = createLedger("run", 0);
    const config = progressionConfig({
      spending: { ...makeConfig().spending, reserve: 0, augmentations: { cap: 0 } },
    });

    const plan = planProgression(observation, config, ledger);

    expect(plan.phase).toBe("money");
    expect(plan.intent).toMatchObject({ kind: "farm" });
    expect(plan.reason).toMatch(/cap reached/i);
  });

  it("routes to install when the configured augmentation cap is reached", () => {
    const observation = cyberSecObservation({ ownedAugmentations: [GEN1] });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), GEN1, "CyberSec", NOW);
    const config = progressionConfig({
      spending: { ...makeConfig().spending, reserve: 0, augmentations: { cap: 1 } },
    });

    const plan = planProgression(observation, config, ledger);

    expect(plan.phase).toBe("augments");
    expect(plan.intent).toMatchObject({ kind: "install", names: [GEN1] });
  });

  it("installs pending purchases when nothing else in the priority list is actionable", () => {
    const observation = cyberSecObservation({ ownedAugmentations: [GEN1] });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), GEN1, "CyberSec", NOW);
    const config = progressionConfig({ augmentations: { priority: [GEN1], keepReserve: 0 } });

    const plan = planProgression(observation, config, ledger);

    expect(plan.intent).toMatchObject({ kind: "install", names: [GEN1] });
  });

  it("uses the configured faction target when the game exposes no augmentation gate", () => {
    const observation = makeObservation({
      factions: [makeFaction({ name: "CyberSec", rep: 0, augmentations: [] })],
    });
    const config = makeConfig({
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 5_000 } },
      augmentations: { priority: [], keepReserve: 0 },
      spending: { ...makeConfig().spending, reserve: 0 },
    });

    const plan = planProgression(observation, config, createLedger("run", 0));

    expect(plan.phase).toBe("rep");
    expect(plan.intent).toMatchObject({ kind: "work", faction: "CyberSec", targetRep: 5_000 });
  });

  it("farms money when no faction or augmentation is actionable", () => {
    const observation = makeObservation({
      factions: [],
      augmentations: [],
    });
    const config = makeConfig({
      factions: { priority: [], repTargets: {} },
      augmentations: { priority: [], keepReserve: 0 },
      spending: { ...makeConfig().spending, reserve: 0 },
    });

    const plan = planProgression(observation, config, createLedger("run", 0));

    expect(plan.phase).toBe("money");
    expect(plan.intent).toMatchObject({ kind: "farm" });
  });

  it("re-derives the route from a fresh observation instead of cached state", () => {
    const config = progressionConfig({
      augmentations: { priority: [GEN2], keepReserve: 0 },
    });
    const ledger = createLedger("run", 0);
    const base = cyberSecObservation({
      factions: [makeFaction({ name: "CyberSec", rep: 18_750, augmentations: [GEN2] })],
      augmentations: [
        makeAugmentation({
          name: GEN2,
          price: 125_000_000,
          repRequirement: 18_750,
          factions: ["CyberSec"],
        }),
      ],
    });

    const poor = planProgression(
      { ...base, player: { money: 1_000, hackingLevel: 10, portOpeners: [] } },
      config,
      ledger,
    );
    const rich = planProgression(
      { ...base, player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] } },
      config,
      ledger,
    );

    expect(poor.intent).toMatchObject({ kind: "farm" });
    expect(rich.intent).toMatchObject({ kind: "purchase", name: GEN2 });
  });
});

describe("progression planner: post-install re-climb", () => {
  it("models the reset as a money-phase re-climb that requires a fresh observation", () => {
    const reclimb = planPostInstallReclimb([GEN2, GEN1, GEN1]);

    expect(reclimb).toMatchObject({
      phase: "money",
      installed: [GEN1, GEN2],
      requiresObservation: true,
    });
    expect(reclimb.dropped).toEqual(
      expect.arrayContaining(["money", "hackingLevel", "servers", "ramUsed", "factionRep"]),
    );
    expect(reclimb.reason).toMatch(/re-derive/i);
  });

  it("returns to money after an install and never re-installs from the stale ledger", () => {
    const ledger = recordAugmentationInstall(createLedger("run", 0), [GEN1], NOW);
    const observation = makeObservation({
      installedAugmentations: [GEN1],
      ownedAugmentations: [GEN1],
      factions: [],
      augmentations: [],
    });
    const config = makeConfig({
      factions: { priority: [], repTargets: {} },
      augmentations: { priority: [GEN1], keepReserve: 0 },
      spending: { ...makeConfig().spending, reserve: 0 },
    });

    const plan = planProgression(observation, config, ledger);

    expect(plan.phase).toBe("money");
    expect(plan.intent).toMatchObject({ kind: "farm" });
    expect(plan.intent.kind).not.toBe("install");
  });
});
