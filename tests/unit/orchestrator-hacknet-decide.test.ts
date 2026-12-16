/**
 * H3: `Decision.savingFor` (spec § 4.2, § 14.1) and the `withHacknet` wrapper
 * (§ 14.10). `savingFor` comes from the real planner/Red Pill route, never from
 * `nextGoal`; Hacknet reads it and pauses every buy while it is set.
 */
import { describe, expect, it } from "vitest";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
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
  it("names the augmentation bought this tick and pauses hacknet buys", () => {
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
      hacknet: oneNode(),
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.actions[0]).toMatchObject({ type: "purchaseAugmentation", name: GEN1 });
    expect(decision.savingFor).toEqual({ name: GEN1, price: GEN1_PRICE });
    expect(decision.hacknet?.actions).toHaveLength(0);
    expect(decision.hacknet?.stopReason).toBe("paused: saving for " + GEN1 + " at 7e7");
  });

  it("names the planner's unaffordable next augmentation while farming", () => {
    const observation = makeObservation({
      player: { money: 20_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
      hacknet: oneNode(),
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.phase).toBe("money");
    expect(decision.actions.some((action) => action.type === "purchaseAugmentation")).toBe(false);
    expect(decision.savingFor).toEqual({ name: GEN1, price: GEN1_PRICE });
    expect(decision.hacknet?.actions).toHaveLength(0);
    expect(decision.hacknet?.reason).toMatch(/paused: saving for Cranial Signal .* at 7e7/);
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
      hacknet: oneNode(),
    });
  }
  const redPillConfig = () =>
    config({
      spending: { reserve: 1_000_000_000_000 },
      augmentations: { priority: [RED_PILL], keepReserve: 0 },
    });

  it("names The Red Pill while the red-pill step farms for a price above the money", () => {
    // Spec § 4.2 amendment (c): a priced Red Pill (v3.0.1 charges $0, but the
    // rule must still hold for a positive price) above the $12m on hand.
    const decision = decide(redPillFarm(12_000_000, 5_000_000_000), redPillConfig(), ledger);

    expect(decision.phase).toBe("redpill");
    expect(decision.nextGoal).toBe(`afford ${RED_PILL} at 5000000000`);
    expect(decision.savingFor).toEqual({ name: RED_PILL, price: 5_000_000_000 });
    expect(decision.hacknet?.actions).toHaveLength(0);
    expect(decision.hacknet?.stopReason).toBe(`paused: saving for ${RED_PILL} at 5e9`);
  });

  it("buys the $0 v3.0.1 Red Pill despite the $1t global reserve; hacknet yields that tick", () => {
    // A $0 purchase is always allowed, so the reserve no longer holds the Red
    // Pill back into a farm step: this tick's action is the purchase itself.
    const decision = decide(redPillFarm(12_000_000, 0), redPillConfig(), ledger);

    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({
      type: "purchaseAugmentation",
      faction: DAEDALUS,
      name: RED_PILL,
      price: 0,
    });
    expect(decision.savingFor).toEqual({ name: RED_PILL, price: 0 });
    expect(decision.hacknet?.actions).toHaveLength(0);
    expect(decision.hacknet?.stopReason).toMatch(/^paused/);
  });

  it("is null for a Red Pill farm step when money equals the price, and hacknet buys", () => {
    const decision = decide(redPillFarm(5_000_000_000, 5_000_000_000), redPillConfig(), ledger);

    expect(decision.phase).toBe("redpill");
    expect(decision.nextGoal).toBe(`afford ${RED_PILL} at 5000000000`);
    expect(decision.savingFor).toBeNull();
    expect(decision.hacknet?.stopReason).not.toMatch(/^paused/);
    expect(decision.hacknet?.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
  });

  it("names the augmentation behind a join-then-buy step (seller not yet joined)", () => {
    // Spec § 4.2 amendment (a): affordable and rep-ready, but CyberSec is only an
    // invitation, so this tick's action is the join; the purchase follows it.
    const offer = gen1Offer(10_000);
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 1, portOpeners: [] },
      ...offer,
      factions: [{ ...offer.factions[0]!, isMember: false }],
      hacknet: oneNode(),
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.actions.map((action) => action.type)).toEqual(["joinFaction"]);
    expect(decision.savingFor).toEqual({ name: GEN1, price: GEN1_PRICE });
    expect(decision.hacknet?.actions).toHaveLength(0);
    expect(decision.hacknet?.stopReason).toBe(`paused: saving for ${GEN1} at 7e7`);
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
      hacknet: oneNode(),
    });
    const decision = decide(
      observation,
      config({ augmentations: { priority: [RED_PILL], keepReserve: 0 } }),
      ledger,
    );

    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({ type: "joinFaction", faction: DAEDALUS });
    expect(decision.savingFor).toEqual({ name: RED_PILL, price: 5_000_000_000 });
    expect(decision.hacknet?.actions).toHaveLength(0);
  });

  it("is null when money covers the price and only the global reserve holds the planner back", () => {
    // Spec § 4.2 amendment (b): $100m ≥ the 7e7 price, but the $1t global
    // reserve makes the planner farm. That reserve must not block Hacknet.
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
      hacknet: oneNode(),
    });
    const decision = decide(
      observation,
      config({ spending: { reserve: 1_000_000_000_000 } }),
      ledger,
    );

    expect(decision.phase).toBe("money");
    expect(decision.actions.some((action) => action.type === "purchaseAugmentation")).toBe(false);
    expect(decision.savingFor).toBeNull();
    expect(decision.hacknet?.stopReason).not.toMatch(/^paused/);
    expect(decision.hacknet?.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
  });

  it("is null when money equals the price and only the global reserve holds the planner back", () => {
    const observation = makeObservation({
      player: { money: GEN1_PRICE, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
      hacknet: oneNode(),
    });
    const decision = decide(
      observation,
      config({ spending: { reserve: 1_000_000_000_000 } }),
      ledger,
    );

    expect(decision.phase).toBe("money");
    expect(decision.actions.some((action) => action.type === "purchaseAugmentation")).toBe(false);
    expect(decision.savingFor).toBeNull();
    expect(decision.hacknet?.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
  });

  it("names the unaffordable next augmentation under the $1t global reserve when money < price", () => {
    const observation = makeObservation({
      player: { money: 20_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
      hacknet: oneNode(),
    });
    const decision = decide(
      observation,
      config({ spending: { reserve: 1_000_000_000_000 } }),
      ledger,
    );

    expect(decision.phase).toBe("money");
    expect(decision.savingFor).toEqual({ name: GEN1, price: GEN1_PRICE });
    expect(decision.hacknet?.actions).toHaveLength(0);
    expect(decision.hacknet?.stopReason).toBe(`paused: saving for ${GEN1} at 7e7`);
  });

  it("is null when the augmentation cap is reached, even with an unaffordable next augmentation", () => {
    // Spec § 4.2 amendment (d): one augmentation already bought (and installed)
    // this cycle fills cap 1; Gen I at 7e7 > $20m would otherwise be "saved for".
    const capped = {
      ...ledger,
      augmentations: [
        { name: "Neurotrainer I", faction: "CyberSec", purchasedAt: 10, installedAt: 20 },
      ],
    };
    const observation = makeObservation({
      player: { money: 20_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(10_000),
      hacknet: oneNode(),
    });
    const cappedConfig = config({ spending: { reserve: 0, augmentations: { cap: 1 } } });
    const uncappedConfig = config({ spending: { reserve: 0, augmentations: { cap: 2 } } });

    // Control: the same world one slot below the cap does save for Gen I.
    expect(decide(observation, uncappedConfig, capped).savingFor).toEqual({
      name: GEN1,
      price: GEN1_PRICE,
    });
    const decision = decide(observation, cappedConfig, capped);
    expect(decision.nextGoal).toMatch(/augmentation cap reached/);
    expect(decision.savingFor).toBeNull();
    expect(decision.hacknet?.actions.length).toBeGreaterThan(0);
    expect(decision.hacknet?.stopReason).not.toMatch(/^paused/);
  });

  it("is null when the plan is grinding reputation, and hacknet then buys", () => {
    const observation = makeObservation({
      player: { money: 50_000_000, hackingLevel: 1, portOpeners: [] },
      ...gen1Offer(0),
      hacknet: oneNode(),
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.phase).toBe("rep");
    expect(decision.savingFor).toBeNull();
    expect(decision.hacknet?.actions.length).toBeGreaterThan(0);
    expect(decision.hacknet?.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
  });
});

describe("withHacknet", () => {
  it("omits the hacknet decision when the module is disabled", () => {
    const observation = makeObservation({
      player: { money: 50_000_000, hackingLevel: 1, portOpeners: [] },
      hacknet: oneNode(),
    });
    const base = config();
    const disabled = { ...base, hacknet: { ...base.hacknet, enabled: false } };

    expect(decide(observation, disabled, ledger).hacknet).toBeUndefined();
    expect(decide(observation, base, ledger).hacknet?.actions.length).toBeGreaterThan(0);
  });

  it("uses hacknet.reserve, not the global spending.reserve", () => {
    const observation = makeObservation({
      player: { money: 12_000_000, hackingLevel: 1, portOpeners: [] },
      hacknet: oneNode(),
    });
    const decision = decide(
      observation,
      config({ spending: { reserve: 1_000_000_000_000 } }),
      ledger,
    );

    expect(decision.hacknet?.actions.length).toBeGreaterThan(0);
    expect(decision.hacknet?.budget).toEqual({ money: 12_000_000, reserve: 10_000_000, cap: 5e5 });
  });

  it("turns a thrown evaluation into a zero-action hold with the failure reason", () => {
    const broken = {
      ...oneNode(),
      get nodes(): never {
        throw new Error("nodes exploded");
      },
    } as HacknetObservation;
    const observation = makeObservation({
      player: { money: 50_000_000, hackingLevel: 1, portOpeners: [] },
      hacknet: broken,
    });
    const decision = decide(observation, config(), ledger);

    expect(decision.hacknet).toMatchObject({
      actions: [],
      hashSpends: [],
      stopReason: "hold: hacknet evaluation failed: nodes exploded",
    });
    expect(decision.phase).toBe("money");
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

  it("resolves targetFrom currentTarget from the current rooted economy target each tick", () => {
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
    const base = {
      singularityAvailable: false,
      player: { money: 0, hackingLevel: 1, portOpeners: [] },
      hacknet: serverHashes(100),
    } as const;

    const first = decide(makeObservation({ ...base, servers: [n00dles, alpha] }), config(), ledger);
    expect(first.target).toBe("alpha");
    expect(first.hacknet?.hashList).toEqual([
      { upgrade: "Increase Maximum Money", target: "alpha", maxLevel: 1 },
      { upgrade: "Reduce Minimum Security", target: "alpha" },
    ]);
    expect(first.hacknet?.hashSpends).toEqual([
      { source: "list", upgrade: "Increase Maximum Money", target: "alpha", count: 1 },
      { source: "list", upgrade: "Reduce Minimum Security", target: "alpha", count: 1 },
    ]);

    const next = decide(
      makeObservation({
        ...base,
        servers: [n00dles, { ...alpha, hasAdminRights: false }],
      }),
      config(),
      ledger,
    );
    expect(next.target).toBe("n00dles");
    expect(next.hacknet?.hashSpends).toEqual([
      { source: "list", upgrade: "Increase Maximum Money", target: "n00dles", count: 1 },
      { source: "list", upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);
  });

  it("uses Bladeburner Rank/SP when the observed Bladeburner session is active", () => {
    const observation = makeObservation({
      player: { money: 0, hackingLevel: 1, portOpeners: [], bladeburnerActive: true },
      hacknet: serverHashes(500),
    });
    const decision = decide(observation, config(), ledger);
    expect(decision.hacknet?.hashList).toEqual([
      { upgrade: "Exchange for Bladeburner Rank", maxLevel: 1 },
      { upgrade: "Exchange for Bladeburner SP" },
    ]);
    expect(decision.hacknet?.hashSpends).toEqual([
      { source: "list", upgrade: "Exchange for Bladeburner Rank", count: 1 },
      { source: "list", upgrade: "Exchange for Bladeburner SP", count: 1 },
    ]);
  });
});
