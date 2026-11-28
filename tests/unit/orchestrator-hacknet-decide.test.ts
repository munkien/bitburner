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

  it("names The Red Pill while the red-pill step farms for its price", () => {
    const observation = makeObservation({
      player: { money: 1_000, hackingLevel: 1, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      factions: [makeFaction({ name: DAEDALUS, rep: 2_500_000, augmentations: [RED_PILL] })],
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
    expect(decision.savingFor).toEqual({ name: RED_PILL, price: 5_000_000_000 });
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
});
