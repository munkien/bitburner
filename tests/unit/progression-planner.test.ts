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
  makeBitnodeObservation,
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
    expect(plan.reason).toMatch(/cap reached/i);
  });

  it("holds a single pending augmentation below minInstallCount while the next is unaffordable", () => {
    const observation = cyberSecObservation({
      player: { money: 1_000, hackingLevel: 10, portOpeners: [] },
      factions: [makeFaction({ name: "CyberSec", rep: 20_000, augmentations: [GEN1, GEN2] })],
      ownedAugmentations: [GEN1],
    });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), GEN1, "CyberSec", NOW);

    const held = planProgression(observation, progressionConfig(), ledger);
    expect(held.phase).toBe("money");
    expect(held.intent).toMatchObject({ kind: "farm" });
    expect(held.nextGoal).toContain(`afford ${GEN2}`);

    const forced = planProgression(
      observation,
      progressionConfig({
        augmentations: { priority: [GEN1, GEN2], keepReserve: 0, minInstallCount: 1 },
      }),
      ledger,
    );
    expect(forced.phase).toBe("augments");
    expect(forced.intent).toMatchObject({ kind: "install", names: [GEN1] });
  });

  it("installs once pending count reaches minInstallCount and config override changes the trigger", () => {
    const GEN3 = "Cranial Signal Processors - Gen III";
    const observation = cyberSecObservation({
      player: { money: 1_000, hackingLevel: 10, portOpeners: [] },
      factions: [
        makeFaction({ name: "CyberSec", rep: 30_000, augmentations: [GEN1, GEN2, GEN3] }),
      ],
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
        makeAugmentation({
          name: GEN3,
          price: 200_000_000,
          repRequirement: 20_000,
          prerequisites: [GEN2],
          factions: ["CyberSec"],
        }),
      ],
      ownedAugmentations: [GEN1, GEN2],
    });
    let ledger = createLedger("run", 0);
    ledger = recordAugmentationPurchase(ledger, GEN1, "CyberSec", NOW);
    ledger = recordAugmentationPurchase(ledger, GEN2, "CyberSec", NOW);

    const held = planProgression(
      observation,
      progressionConfig({
        augmentations: { priority: [GEN1, GEN2, GEN3], keepReserve: 0, minInstallCount: 3 },
      }),
      ledger,
    );
    expect(held.intent).toMatchObject({ kind: "farm" });
    expect(held.nextGoal).toContain(`afford ${GEN3}`);

    const installed = planProgression(
      observation,
      progressionConfig({
        augmentations: { priority: [GEN1, GEN2, GEN3], keepReserve: 0, minInstallCount: 2 },
      }),
      ledger,
    );
    expect(installed.phase).toBe("augments");
    expect(installed.intent).toMatchObject({ kind: "install", names: [GEN1, GEN2] });
    expect(installed.reason).toMatch(/minInstallCount 2/);
  });

  it("installs pending purchases when nothing else in the priority list is actionable", () => {
    const observation = cyberSecObservation({ ownedAugmentations: [GEN1] });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), GEN1, "CyberSec", NOW);
    const config = progressionConfig({ augmentations: { priority: [GEN1], keepReserve: 0 } });

    const plan = planProgression(observation, config, ledger);

    expect(plan.intent).toMatchObject({ kind: "install", names: [GEN1] });
  });

  it("uses the per-BitNode minInstallCount override (BN1 vs BN6)", () => {
    const GEN3 = "Cranial Signal Processors - Gen III";
    const observationFor = (node: number) =>
      cyberSecObservation({
        player: { money: 1_000, hackingLevel: 10, portOpeners: [] },
        factions: [
          makeFaction({ name: "CyberSec", rep: 30_000, augmentations: [GEN1, GEN2, GEN3] }),
        ],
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
          makeAugmentation({
            name: GEN3,
            price: 200_000_000,
            repRequirement: 20_000,
            prerequisites: [GEN2],
            factions: ["CyberSec"],
          }),
        ],
        ownedAugmentations: [GEN1, GEN2],
        bitnode: makeBitnodeObservation(node),
      });
    let ledger = createLedger("run", 0);
    ledger = recordAugmentationPurchase(ledger, GEN1, "CyberSec", NOW);
    ledger = recordAugmentationPurchase(ledger, GEN2, "CyberSec", NOW);
    const config = progressionConfig({
      augmentations: {
        priority: [GEN1, GEN2, GEN3],
        keepReserve: 0,
        minInstallCount: 3,
        bitnodeOverrides: { "6": { minInstallCount: 2 } },
      },
    });

    const bn1 = planProgression(observationFor(1), config, ledger);
    const bn6 = planProgression(observationFor(6), config, ledger);

    expect(bn1.intent).toMatchObject({ kind: "farm" });
    expect(bn6.intent).toMatchObject({ kind: "install", names: [GEN1, GEN2] });
  });

  it("uses the configured faction target when the game exposes no augmentation gate", () => {
    const observation = makeObservation({
      factions: [makeFaction({ name: "CyberSec", rep: 0, augmentations: [] })],
    });
    const config = makeConfig({
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 5_000 } },
      augmentations: { priority: ["Future Augmentation"], keepReserve: 0 },
      spending: { ...makeConfig().spending, reserve: 0 },
    });

    const plan = planProgression(observation, config, createLedger("run", 0));

    expect(plan.phase).toBe("rep");
    expect(plan.intent).toMatchObject({ kind: "work", faction: "CyberSec", targetRep: 5_000 });
  });

  it("stops configured faction rep targets once every configured augmentation is owned", () => {
    const observation = cyberSecObservation({
      factions: [makeFaction({ name: "CyberSec", rep: 0, augmentations: [GEN1, GEN2] })],
      installedAugmentations: [GEN1, GEN2],
      ownedAugmentations: [GEN1, GEN2],
    });
    const config = progressionConfig({
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 5_000 } },
    });
    const ledger = recordAugmentationInstall(createLedger("run", 0), [GEN1, GEN2], NOW);

    const plan = planProgression(observation, config, ledger);

    expect(plan.phase).toBe("money");
    expect(plan.intent).toMatchObject({ kind: "farm" });
    expect(plan.reason).toMatch(/all configured augmentations are owned or installed/i);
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

  it("routes augmentation priority from the active BitNode override (BN1 vs BN6)", () => {
    const observationFor = (node: number) =>
      cyberSecObservation({
        player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] },
        factions: [makeFaction({ name: "CyberSec", rep: 20_000, augmentations: [GEN1, GEN2] })],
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
            factions: ["CyberSec"],
          }),
        ],
        bitnode: makeBitnodeObservation(node),
      });
    const config = progressionConfig({
      augmentations: {
        priority: [GEN1, GEN2],
        keepReserve: 0,
        minInstallCount: 3,
        bitnodeOverrides: { "6": { priority: [GEN2, GEN1] } },
      },
    });

    const bn1 = planProgression(observationFor(1), config, createLedger("run", 0));
    const bn6 = planProgression(observationFor(6), config, createLedger("run", 0));

    expect(bn1.intent).toMatchObject({ kind: "purchase", name: GEN1 });
    expect(bn6.intent).toMatchObject({ kind: "purchase", name: GEN2 });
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
