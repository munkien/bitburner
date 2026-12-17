/**
 * `Decision.savingFor` (spec § 4.2, § 14.1) and the Hacknet pause path.
 *
 * `savingFor` still comes from the real planner/Red Pill route in `decide`.
 * Hacknet runs in its own worker now; the worker reads that signal and passes it
 * to `decideHacknet`, which pauses buys while it is set.
 */
import { describe, expect, it } from "vitest";
import { decide, currentEconomyTarget } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { decideHacknet } from "../../packages/suite/src/hacknet/strategy.ts";
import type { HacknetObservation } from "../../packages/suite/src/hacknet/types";
import type { Config } from "../../packages/suite/src/config/types";
import {
  DAEDALUS,
  GEN1,
  INSTALLED_30,
  RED_PILL,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
  makeServer,
} from "./orchestrator-fixtures";

const GEN1_PRICE = 70_000_000;
const ledger = createLedger("run", 0);

/** One level-1 node as v3.0.1 reports it: 1.5 $/s, level upgrade $500, next node $1,850. */
function oneNode(): HacknetObservation {
  return {
    mode: "nodes",
    count: 1,
    max: Number.POSITIVE_INFINITY,
    nodes: [
      {
        index: 0,
        name: "hacknet-node-0",
        level: 1,
        ram: 1,
        cores: 1,
        production: 1.5,
        timeOnline: 0,
        totalProduction: 0,
        costs: { level: 500, ram: 30_000, core: 500_000 },
      },
    ],
    purchaseCost: 1_850,
    hashes: 0,
    hashCapacity: 0,
    hashUpgradeLevels: {},
    hashCosts: {},
    moneyMultiplier: 1,
  };
}

function gen1Offer(rep: number) {
  return {
    factions: [makeFaction({ name: "CyberSec", rep, augmentations: [GEN1] })],
    augmentations: [
      makeAugmentation({
        name: GEN1,
        price: GEN1_PRICE,
        repRequirement: 10_000,
        factions: ["CyberSec"],
      }),
    ],
  };
}

function config(overrides: Parameters<typeof makeConfig>[0] = {}): Config {
  return makeConfig({
    spending: { reserve: 0 },
    augmentations: { priority: [GEN1], keepReserve: 0 },
    ...overrides,
  }) as unknown as Config;
}

describe("Decision.savingFor", () => {
  it("names the augmentation bought this tick and pauses hacknet when passed to the worker", () => {
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.actions[0]).toMatchObject({ type: "purchaseAugmentation", name: GEN1 });
    expect(decision.savingFor).toEqual({ name: GEN1, price: GEN1_PRICE });
    const hacknet = decideHacknet(oneNode(), config(), {
      money: observation.player.money,
      savingFor: decision.savingFor ?? null,
    });
    expect(hacknet.actions).toHaveLength(0);
    expect(hacknet.stopReason).toBe("paused: saving for " + GEN1 + " at 7e7");
  });

  it("names the planner's unaffordable next augmentation while farming", () => {
    const observation = makeObservation({
      player: { money: 20_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.phase).toBe("money");
    expect(decision.actions.some((action) => action.type === "purchaseAugmentation")).toBe(false);
    expect(decision.savingFor).toEqual({ name: GEN1, price: GEN1_PRICE });
    const hacknet = decideHacknet(oneNode(), config(), {
      money: observation.player.money,
      savingFor: decision.savingFor ?? null,
    });
    expect(hacknet.actions).toHaveLength(0);
    expect(hacknet.reason).toMatch(/paused: saving for Cranial Signal .* at 7e7/);
  });

  /** Daedalus member with the Red Pill rep, 30 augmentations installed: the red-pill farm step. */
  function redPillFarm(money: number, price: number) {
    return makeObservation({
      player: { money, hackingLevel: 1, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      factions: [makeFaction({ name: DAEDALUS, rep: 2_500_000, augmentations: [RED_PILL] })],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });
  }
  const redPillConfig = () =>
    config({
      spending: { reserve: 1_000_000_000_000 },
      augmentations: { priority: [RED_PILL], keepReserve: 0 },
    });

  it("names The Red Pill while the red-pill step farms for a price above the money", () => {
    const observation = redPillFarm(12_000_000, 5_000_000_000);
    const decision = decide(observation, redPillConfig(), ledger);

    expect(decision.phase).toBe("redpill");
    expect(decision.nextGoal).toBe(`afford ${RED_PILL} at 5000000000`);
    expect(decision.savingFor).toEqual({ name: RED_PILL, price: 5_000_000_000 });
    const hacknet = decideHacknet(oneNode(), redPillConfig(), {
      money: observation.player.money,
      savingFor: decision.savingFor ?? null,
    });
    expect(hacknet.actions).toHaveLength(0);
    expect(hacknet.stopReason).toBe(`paused: saving for ${RED_PILL} at 5e9`);
  });

  it("buys the $0 v3.0.1 Red Pill despite the $1t global reserve; hacknet yields that tick", () => {
    const observation = redPillFarm(12_000_000, 0);
    const decision = decide(observation, redPillConfig(), ledger);

    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({
      type: "purchaseAugmentation",
      faction: DAEDALUS,
      name: RED_PILL,
      price: 0,
    });
    expect(decision.savingFor).toEqual({ name: RED_PILL, price: 0 });
    const hacknet = decideHacknet(oneNode(), redPillConfig(), {
      money: observation.player.money,
      savingFor: decision.savingFor ?? null,
    });
    expect(hacknet.actions).toHaveLength(0);
    expect(hacknet.stopReason).toMatch(/^paused/);
  });

  it("is null for a Red Pill farm step when money equals the price, and hacknet buys", () => {
    const observation = redPillFarm(5_000_000_000, 5_000_000_000);
    const decision = decide(observation, redPillConfig(), ledger);

    expect(decision.phase).toBe("redpill");
    expect(decision.nextGoal).toBe(`afford ${RED_PILL} at 5000000000`);
    expect(decision.savingFor).toBeNull();
    const hacknet = decideHacknet(oneNode(), redPillConfig(), {
      money: observation.player.money,
      savingFor: decision.savingFor ?? null,
    });
    expect(hacknet.stopReason).not.toMatch(/^paused/);
    expect(hacknet.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
  });

  it("names the augmentation behind a join-then-buy step (seller not yet joined)", () => {
    const offer = gen1Offer(10_000);
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 1, portOpeners: [] },
      ...offer,
      factions: [{ ...offer.factions[0]!, isMember: false }],
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.actions.map((action) => action.type)).toEqual([
      "joinFaction",
      "purchaseCloudServer",
    ]);
    expect(decision.savingFor).toEqual({ name: GEN1, price: GEN1_PRICE });
  });

  it("names The Red Pill when Daedalus must be joined before buying it", () => {
    const observation = makeObservation({
      player: { money: 6_000_000_000, hackingLevel: 1, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      factions: [
        makeFaction({
          name: DAEDALUS,
          rep: 2_500_000,
          augmentations: [RED_PILL],
          isMember: false,
        }),
      ],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 5_000_000_000,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });
    const decision = decide(
      observation,
      config({ augmentations: { priority: [RED_PILL], keepReserve: 0 } }),
      ledger,
    );

    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({ type: "joinFaction", faction: DAEDALUS });
    expect(decision.savingFor).toEqual({ name: RED_PILL, price: 5_000_000_000 });
  });

  it("is null when money covers the price and only the global reserve holds the planner back", () => {
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
    });
    const decision = decide(
      observation,
      config({ spending: { reserve: 1_000_000_000_000 } }),
      ledger,
    );

    expect(decision.phase).toBe("money");
    expect(decision.savingFor).toBeNull();
    const hacknet = decideHacknet(oneNode(), config(), {
      money: observation.player.money,
      savingFor: decision.savingFor ?? null,
    });
    expect(hacknet.stopReason).not.toMatch(/^paused/);
    expect(hacknet.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
  });

  it("is null when the augmentation cap is reached, even with an unaffordable next augmentation", () => {
    const capped = {
      ...ledger,
      augmentations: [
        { name: "Neurotrainer I", faction: "CyberSec", purchasedAt: 10, installedAt: 20 },
      ],
    };
    const observation = makeObservation({
      player: { money: 20_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
    });
    const cappedConfig = config({ spending: { reserve: 0, augmentations: { cap: 1 } } });
    const uncappedConfig = config({ spending: { reserve: 0, augmentations: { cap: 2 } } });

    expect(decide(observation, uncappedConfig, capped).savingFor).toEqual({
      name: GEN1,
      price: GEN1_PRICE,
    });
    const decision = decide(observation, cappedConfig, capped);
    expect(decision.nextGoal).toMatch(/augmentation cap reached/);
    expect(decision.savingFor).toBeNull();
  });

  it("is null when the plan is grinding reputation", () => {
    const observation = makeObservation({
      player: { money: 50_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(0),
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.phase).toBe("rep");
    expect(decision.savingFor).toBeNull();
  });
});

describe("Hacknet strategy inputs", () => {
  it("uses hacknet.reserve, not the global spending.reserve", () => {
    const hacknet = decideHacknet(oneNode(), config({ spending: { reserve: 1_000_000_000_000 } }), {
      money: 12_000_000,
      savingFor: null,
    });
    expect(hacknet.actions.length).toBeGreaterThan(0);
    expect(hacknet.budget).toEqual({ money: 12_000_000, reserve: 10_000_000, cap: 5e5 });
  });

  it("lets a thrown observation getter propagate to the worker wrapper", () => {
    const broken = {
      ...oneNode(),
      get nodes(): never {
        throw new Error("nodes exploded");
      },
    } as HacknetObservation;
    expect(() =>
      decideHacknet(broken, config(), {
        money: 50_000_000,
        savingFor: null,
      }),
    ).toThrow("nodes exploded");
  });

  function serverHashes(hashes: number): HacknetObservation {
    const base = oneNode();
    return {
      ...base,
      mode: "servers",
      count: 1,
      max: 20,
      nodes: [{ ...base.nodes[0]!, cache: 1, hashCapacity: 1024, ramUsed: 0 }],
      purchaseCost: Number.POSITIVE_INFINITY,
      hashes,
      hashCapacity: 1024,
      hashUpgradeLevels: {},
      hashCosts: {},
    };
  }

  it("resolves currentEconomyTarget from rooted eligible servers each observation", () => {
    const n00dles = makeServer({
      hostname: "n00dles",
      hasAdminRights: true,
      moneyMax: 1_000,
      minDifficulty: 1,
      hackDifficulty: 1,
      requiredHackingSkill: 1,
    });
    const alpha = makeServer({
      hostname: "alpha",
      hasAdminRights: true,
      moneyMax: 1_000_000_000,
      minDifficulty: 1,
      hackDifficulty: 1,
      requiredHackingSkill: 1,
    });
    const first = makeObservation({
      singularityAvailable: false,
      player: { money: 0, hackingLevel: 1, portOpeners: [] },
      servers: [n00dles, alpha],
    });
    expect(currentEconomyTarget(first, config())?.hostname).toBe("alpha");

    const next = makeObservation({
      singularityAvailable: false,
      player: { money: 0, hackingLevel: 1, portOpeners: [] },
      servers: [n00dles, { ...alpha, hasAdminRights: false }],
    });
    expect(currentEconomyTarget(next, config())?.hostname).toBe("n00dles");
  });

  it("derives the goal-aware hash decision from the supplied target and Bladeburner activity", () => {
    const economy = decideHacknet(serverHashes(150), config(), {
      money: 0,
      savingFor: null,
      target: "n00dles",
      bladeburnerActive: false,
    });
    expect(economy.hashSpends).toEqual([
      { source: "list", upgrade: "Increase Maximum Money", target: "n00dles", count: 1 },
      { source: "list", upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);

    const bladeburner = decideHacknet(serverHashes(500), config(), {
      money: 0,
      savingFor: null,
      target: "n00dles",
      bladeburnerActive: true,
    });
    expect(bladeburner.hashSpends).toEqual([
      { source: "list", upgrade: "Exchange for Bladeburner Rank", count: 1 },
      { source: "list", upgrade: "Exchange for Bladeburner SP", count: 1 },
    ]);
  });
});
