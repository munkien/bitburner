import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/config-schema/src/index";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import type { Ledger, Observation, Phase } from "../../packages/suite/src/orchestrator/types";
import {
  createLedger,
  recordAugmentationInstall,
  recordAugmentationPurchase,
} from "../../packages/suite/src/orchestrator/ledger";
import {
  DAEDALUS,
  GEN1,
  INSTALLED_30,
  RED_PILL,
  WORLD_DAEMON,
  deepFreeze,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
  makeServer,
} from "./orchestrator-fixtures";

const NOW = 1_000;

describe("orchestrator decide: purity", () => {
  it("returns the same decision for the same observation, config and ledger", () => {
    const observation = makeObservation();
    const config = makeConfig();
    const ledger = createLedger("run-1", 0);
    const first = decide(observation, config, ledger);
    const second = decide(observation, config, ledger);
    expect(second).toEqual(first);
  });

  it("does not mutate its inputs", () => {
    const observation = deepFreeze(makeObservation());
    const config = deepFreeze(structuredClone(makeConfig()));
    const ledger = deepFreeze(createLedger("run-1", 0));
    expect(() => decide(observation, config, ledger)).not.toThrow();
    expect(observation.servers[0]?.hasAdminRights).toBe(false);
  });

  it("has no NS access in its source", () => {
    const source = readFileSync(
      new URL("../../packages/suite/src/orchestrator/decide.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/\bns\.[A-Za-z_]/);
    expect(source).not.toMatch(/from "\.\/ns"/);
    expect(source).not.toMatch(/from "\.\/observe"/);
  });

  it("never reads /data/status.json", () => {
    const source = readFileSync(
      new URL("../../packages/suite/src/orchestrator/decide.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toContain("status.json");
    expect(source).not.toContain("STATUS_PATH");
  });
});

describe("orchestrator decide: phase postconditions", () => {
  it("starts in money and roots the easiest reachable server", () => {
    const decision = decide(makeObservation(), makeConfig(), createLedger("run", 0));
    expect(decision.phase).toBe("money");
    expect(decision.actions[0]).toEqual(
      expect.objectContaining({ type: "rootServer", target: "n00dles" }),
    );
    expect(decision.parked).toBe(false);
  });

  it("farms a rooted, in-level server in the money phase", () => {
    const observation = makeObservation({
      servers: [
        makeServer({
          hostname: "n00dles",
          hasAdminRights: true,
          moneyAvailable: 1_750_000,
          moneyMax: 1_750_000,
        }),
        makeServer({ hostname: "foodnstuff", moneyAvailable: 10, moneyMax: 50_000_000 }),
      ],
    });
    const decision = decide(observation, makeConfig(), createLedger("run", 0));
    expect(decision.phase).toBe("money");
    expect(decision.actions[0]).toMatchObject({ type: "runBatches", target: "n00dles" });
  });

  it("enters rep when the next augmentation's reputation is unmet", () => {
    const observation = makeObservation({
      player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] },
      factions: [makeFaction({ name: "CyberSec", rep: 0, augmentations: [GEN1] })],
      augmentations: [
        makeAugmentation({
          name: GEN1,
          price: 70_000_000,
          repRequirement: 10_000,
          factions: ["CyberSec"],
        }),
      ],
    });
    const config = makeConfig({
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });
    const decision = decide(observation, config, createLedger("run", 0));
    expect(decision.phase).toBe("rep");
    expect(decision.nextGoal).toContain("10000");
    expect(decision.actions[0]).toMatchObject({ type: "workForFaction", faction: "CyberSec" });
    // Cloud-server upkeep must still run during rep work so servers keep
    // buying up to the configured count cap.
    expect(decision.actions.map((action) => action.type)).toContain("purchaseCloudServer");
  });

  it("enters augments and buys when rep and reserve allow it", () => {
    const observation = makeObservation({
      player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] },
      factions: [makeFaction({ name: "CyberSec", rep: 10_000, augmentations: [GEN1] })],
      augmentations: [
        makeAugmentation({
          name: GEN1,
          price: 70_000_000,
          repRequirement: 10_000,
          factions: ["CyberSec"],
        }),
      ],
    });
    const config = makeConfig({
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
      spending: { reserve: 0 },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });
    const decision = decide(observation, config, createLedger("run", 0));
    expect(decision.phase).toBe("augments");
    expect(decision.actions[0]).toMatchObject({
      type: "purchaseAugmentation",
      faction: "CyberSec",
      name: GEN1,
    });
    expect(decision.thresholds).toMatchObject({ keepReserve: 0, augmentationCap: 6 });
  });

  it("stays in money while the augmentation is unaffordable", () => {
    const observation = makeObservation({
      player: { money: 1_000, hackingLevel: 10, portOpeners: [] },
      factions: [makeFaction({ name: "CyberSec", rep: 10_000, augmentations: [GEN1] })],
      augmentations: [
        makeAugmentation({
          name: GEN1,
          price: 70_000_000,
          repRequirement: 10_000,
          factions: ["CyberSec"],
        }),
      ],
    });
    const config = makeConfig({
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });
    const decision = decide(observation, config, createLedger("run", 0));
    expect(decision.phase).toBe("money");
    expect(decision.nextGoal).toContain("afford");
  });

  it("installs once the configured augmentation cap is reached", () => {
    const observation = makeObservation({ ownedAugmentations: [GEN1] });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), GEN1, "CyberSec", NOW);
    const config = makeConfig({
      spending: { ...makeConfig().spending, augmentations: { cap: 1 } },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });
    const decision = decide(observation, config, ledger);
    expect(decision.phase).toBe("augments");
    expect(decision.actions[0]).toEqual(
      expect.objectContaining({ type: "installAugmentations", names: [GEN1] }),
    );
    expect(
      decision.actions.some(
        (action) => action.type === "upgradeCapacity" || action.type === "purchaseCloudServer",
      ),
    ).toBe(false);
  });

  it("enters redpill when Daedalus is invited and grinds the missing rep", () => {
    const observation = makeObservation({
      installedAugmentations: INSTALLED_30,
      factions: [makeFaction({ name: DAEDALUS, rep: 0, augmentations: [RED_PILL] })],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });
    const decision = decide(observation, makeConfig(), createLedger("run", 0));
    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({ type: "workForFaction", faction: DAEDALUS });
  });

  it("buys The Red Pill when Daedalus rep and the reserve are met", () => {
    const observation = makeObservation({
      installedAugmentations: INSTALLED_30,
      factions: [makeFaction({ name: DAEDALUS, rep: 2_500_000, augmentations: [RED_PILL] })],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });
    const config = makeConfig({
      spending: { reserve: 0 },
      augmentations: { priority: [RED_PILL], keepReserve: 0 },
    });
    const decision = decide(observation, config, createLedger("run", 0));
    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({
      type: "purchaseAugmentation",
      faction: DAEDALUS,
      name: RED_PILL,
      price: 0,
    });
  });

  it("installs The Red Pill once purchased", () => {
    const observation = makeObservation({
      installedAugmentations: INSTALLED_30,
      factions: [makeFaction({ name: DAEDALUS, rep: 2_500_000, augmentations: [RED_PILL] })],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
      ownedAugmentations: [RED_PILL],
    });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), RED_PILL, DAEDALUS, NOW);
    const decision = decide(observation, makeConfig(), ledger);
    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({ type: "installAugmentations" });
  });

  it("enters worlddaemon after The Red Pill is installed and hacks the daemon", () => {
    const observation = makeObservation({
      player: { money: 0, hackingLevel: 3_000, portOpeners: [] },
      servers: [
        makeServer({
          hostname: WORLD_DAEMON,
          hasAdminRights: true,
          requiredHackingSkill: 3_000,
        }),
      ],
      installedAugmentations: [RED_PILL],
      ownedAugmentations: [RED_PILL],
    });
    const ledger = recordAugmentationInstall(createLedger("run", 0), [RED_PILL], NOW);
    const decision = decide(observation, makeConfig(), ledger);
    expect(decision.phase).toBe("worlddaemon");
    expect(decision.actions[0]).toMatchObject({ type: "hackWorldDaemon", target: WORLD_DAEMON });
  });

  it("parks in worlddaemon while the hacking floor is unmet", () => {
    const observation = makeObservation({
      player: { money: 1, hackingLevel: 2_999, portOpeners: [] },
      servers: [
        makeServer({
          hostname: WORLD_DAEMON,
          hasAdminRights: true,
          requiredHackingSkill: 3_000,
        }),
        makeServer({ hostname: "n00dles", hasAdminRights: true, moneyMax: 1_750_000 }),
      ],
      installedAugmentations: [RED_PILL],
      ownedAugmentations: [RED_PILL],
    });
    const ledger = recordAugmentationInstall(createLedger("run", 0), [RED_PILL], NOW);
    const decision = decide(observation, makeConfig(), ledger);
    expect(decision.phase).toBe("worlddaemon");
    expect(decision.nextGoal).toContain("3000");
    expect(decision.actions[0]).toMatchObject({ type: "runBatches" });
  });

  it("reports completion from the ledger without leaving the worlddaemon phase", () => {
    const ledger = recordAugmentationInstall(createLedger("run", 0), [RED_PILL], NOW);
    const completed = {
      ...ledger,
      bitnodes: {
        ...ledger.bitnodes,
        "1": { status: "complete" as const, startedAt: 0, completedAt: NOW },
      },
    };
    const decision = decide(makeObservation(), makeConfig(), completed);
    expect(decision.phase).toBe("worlddaemon");
    expect(decision.actions[0]).toMatchObject({ type: "idle" });
    expect(decision.nextGoal).toBe("BN1 complete");
  });

  it("parks loudly when no server can be rooted or farmed", () => {
    const decision = decide(makeObservation({ servers: [] }), makeConfig(), createLedger("run", 0));
    expect(decision.parked).toBe(true);
    expect(decision.actions[0]).toMatchObject({ type: "idle" });
    expect(decision.warnings.join(" ")).toMatch(/no money target/i);
  });
});

describe("orchestrator decide: time independence", () => {
  interface PhaseCase {
    readonly phase: Phase;
    readonly observation: Observation;
    readonly config: Config;
    readonly ledger: Ledger;
  }

  const cyberSecAug = makeAugmentation({
    name: GEN1,
    price: 70_000_000,
    repRequirement: 10_000,
    factions: ["CyberSec"],
  });
  const progressionConfig = makeConfig({
    factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
    augmentations: { priority: [GEN1], keepReserve: 0 },
  });
  const augmentConfig = makeConfig({
    factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
    spending: { reserve: 0 },
    augmentations: { priority: [GEN1], keepReserve: 0 },
  });
  const daedalusObservation = makeObservation({
    installedAugmentations: INSTALLED_30,
    factions: [makeFaction({ name: DAEDALUS, rep: 0, augmentations: [RED_PILL] })],
    augmentations: [
      makeAugmentation({
        name: RED_PILL,
        price: 0,
        repRequirement: 2_500_000,
        factions: [DAEDALUS],
      }),
    ],
  });
  const worldDaemonLedger = recordAugmentationInstall(createLedger("run", 0), [RED_PILL], NOW);
  const worldDaemonObservation = makeObservation({
    player: { money: 0, hackingLevel: 3_000, portOpeners: [] },
    servers: [
      makeServer({
        hostname: WORLD_DAEMON,
        hasAdminRights: true,
        requiredHackingSkill: 3_000,
      }),
    ],
    installedAugmentations: [RED_PILL],
    ownedAugmentations: [RED_PILL],
  });

  const phaseCases: readonly PhaseCase[] = [
    {
      phase: "money",
      observation: makeObservation(),
      config: makeConfig(),
      ledger: createLedger("run", 0),
    },
    {
      phase: "rep",
      observation: makeObservation({
        player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] },
        factions: [makeFaction({ name: "CyberSec", rep: 0, augmentations: [GEN1] })],
        augmentations: [cyberSecAug],
      }),
      config: progressionConfig,
      ledger: createLedger("run", 0),
    },
    {
      phase: "augments",
      observation: makeObservation({
        player: { money: 1_000_000_000, hackingLevel: 10, portOpeners: [] },
        factions: [makeFaction({ name: "CyberSec", rep: 10_000, augmentations: [GEN1] })],
        augmentations: [cyberSecAug],
      }),
      config: augmentConfig,
      ledger: createLedger("run", 0),
    },
    {
      phase: "redpill",
      observation: daedalusObservation,
      config: makeConfig(),
      ledger: createLedger("run", 0),
    },
    {
      phase: "worlddaemon",
      observation: worldDaemonObservation,
      config: makeConfig(),
      ledger: worldDaemonLedger,
    },
  ];

  for (const phaseCase of phaseCases) {
    it(`is time independent in the ${phaseCase.phase} phase`, () => {
      const early = decide(
        { ...phaseCase.observation, now: 1, tick: 0 },
        phaseCase.config,
        phaseCase.ledger,
      );
      const late = decide(
        { ...phaseCase.observation, now: 98_765_432_100, tick: 4_242 },
        phaseCase.config,
        phaseCase.ledger,
      );

      expect(early.phase).toBe(phaseCase.phase);
      expect(late).toEqual(early);
    });
  }
});

describe("orchestrator decide: port openers and parking", () => {
  it("counts only the observed port openers when deciding whether a server is rootable", () => {
    const portGated = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
    });
    const withoutOpener = decide(
      makeObservation({
        servers: [portGated],
        player: { money: 0, hackingLevel: 1, portOpeners: [] },
      }),
      makeConfig(),
      createLedger("run", 0),
    );
    expect(withoutOpener.actions[0]).toMatchObject({ type: "idle" });
    expect(withoutOpener.parked).toBe(true);

    const withOpener = decide(
      makeObservation({
        servers: [portGated],
        player: { money: 0, hackingLevel: 1, portOpeners: ["BruteSSH.exe"] },
      }),
      makeConfig(),
      createLedger("run", 0),
    );
    expect(withOpener.phase).toBe("money");
    expect(withOpener.actions[0]).toMatchObject({ type: "rootServer", target: "CSEC" });
  });

  it("routes the money phase to rooting when missing programs fit the reserve budget", () => {
    const portGated = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
    });
    const config = makeConfig({
      spending: { reserve: 0 },
      augmentations: { keepReserve: 0 },
    });
    const funded = decide(
      makeObservation({
        servers: [portGated],
        // No openers owned yet: the decision must still reach the purchase path.
        player: { money: 1_000_000, hackingLevel: 1, portOpeners: [] },
      }),
      config,
      createLedger("run", 0),
    );
    expect(funded.phase).toBe("money");
    expect(funded.parked).toBe(false);
    expect(funded.actions[0]).toMatchObject({
      type: "rootServer",
      target: "CSEC",
      reason: expect.stringMatching(/after buying 1 program/),
    });

    // Same target, no budget: park instead of emitting an impossible root.
    const unfunded = decide(
      makeObservation({
        servers: [portGated],
        player: { money: 0, hackingLevel: 1, portOpeners: [] },
      }),
      config,
      createLedger("run", 0),
    );
    expect(unfunded.actions[0]).toMatchObject({ type: "idle" });
    expect(unfunded.parked).toBe(true);
  });

  it("derives the rooting budget from a nonzero reserve and keeps the reason unprefixed", () => {
    const portGated = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    });
    const config = makeConfig({
      spending: { reserve: 600_000 },
      augmentations: { keepReserve: 0 },
    });
    // Budget 400k is below BruteSSH's 500k: do not emit an impossible root.
    const parked = decide(
      makeObservation({
        servers: [portGated],
        player: { money: 1_000_000, hackingLevel: 1, portOpeners: [] },
      }),
      config,
      createLedger("run", 0),
    );
    expect(parked.actions[0]).toMatchObject({ type: "idle" });
    expect(parked.parked).toBe(true);
    expect(parked.actions.map((action) => action.type)).not.toContain("rootServer");

    // Budget 600k covers BruteSSH: the decision must reach the executor.
    const funded = decide(
      makeObservation({
        servers: [portGated],
        player: { money: 1_200_000, hackingLevel: 1, portOpeners: [] },
      }),
      config,
      createLedger("run", 0),
    );
    expect(funded.parked).toBe(false);
    const root = funded.actions[0];
    expect(root).toMatchObject({ type: "rootServer", target: "CSEC" });
    expect(root?.type === "rootServer" ? root.reason : "").toMatch(/^root CSEC/);
    expect(root?.type === "rootServer" ? root.reason : "").not.toMatch(/root CSEC: root CSEC/);
  });

  it("uses the larger of spending.reserve and augmentations.keepReserve for rooting", () => {
    const portGated = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    });
    const money = 1_000_000;
    const observation = makeObservation({
      servers: [portGated],
      player: { money, hackingLevel: 1, portOpeners: [] },
    });

    // spending.reserve is zero, but keepReserve (900k) dominates: the
    // reserve-derived budget is 100k, below BruteSSH's 500k, so packing the
    // decision must park instead of emitting a root it cannot afford.
    const keepReserveGated = decide(
      observation,
      makeConfig({ spending: { reserve: 0 }, augmentations: { keepReserve: 900_000 } }),
      createLedger("run", 0),
    );
    expect(keepReserveGated.parked).toBe(true);
    expect(keepReserveGated.actions.map((action) => action.type)).not.toContain("rootServer");

    // Same money and spending.reserve with a smaller keepReserve: the same
    // target is now affordable inside the reserve-derived budget.
    const funded = decide(
      observation,
      makeConfig({ spending: { reserve: 0 }, augmentations: { keepReserve: 0 } }),
      createLedger("run", 0),
    );
    expect(funded.parked).toBe(false);
    expect(funded.actions[0]).toMatchObject({ type: "rootServer", target: "CSEC" });
  });

  it("parks in redpill with an idle action when Daedalus offers no Red Pill", () => {
    const observation = makeObservation({
      installedAugmentations: INSTALLED_30,
      factions: [makeFaction({ name: DAEDALUS, rep: 2_500_000, augmentations: [] })],
    });
    const decision = decide(observation, makeConfig(), createLedger("run", 0));

    expect(decision.phase).toBe("redpill");
    expect(decision.parked).toBe(true);
    expect(decision.actions[0]).toMatchObject({ type: "idle" });
    expect(decision.warnings.join(" ")).toMatch(/no observed Red Pill|refusing to guess/i);
  });

  it("enforces the larger of spending.reserve and keepReserve on augmentation purchases", () => {
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 10, portOpeners: [] },
      factions: [makeFaction({ name: "CyberSec", rep: 10_000, augmentations: [GEN1] })],
      augmentations: [
        makeAugmentation({
          name: GEN1,
          price: 70_000_000,
          repRequirement: 10_000,
          factions: ["CyberSec"],
        }),
      ],
    });
    const base = {
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    };

    // spending.reserve 50m is higher than keepReserve 0, so 70m from 100m is refused.
    const spendingFloor = decide(
      observation,
      makeConfig({ ...base, spending: { reserve: 50_000_000 } }),
      createLedger("run", 0),
    );
    expect(spendingFloor.phase).toBe("money");
    expect(spendingFloor.nextGoal).toContain("afford");

    // keepReserve 50m is higher than spending.reserve 0, so it refuses too.
    const augmentationFloor = decide(
      observation,
      makeConfig({
        ...base,
        spending: { reserve: 0 },
        augmentations: { priority: [GEN1], keepReserve: 50_000_000 },
      }),
      createLedger("run", 0),
    );
    expect(augmentationFloor.phase).toBe("money");
    expect(augmentationFloor.nextGoal).toContain("afford");
  });
});
