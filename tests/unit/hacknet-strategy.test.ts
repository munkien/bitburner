/**
 * H2: the pure Hacknet strategy (spec § 7.1–7.2, criteria 2 and 3).
 *
 * Observations are either read from the fail-loud fake through the real
 * `observeHacknet` path, or hand-built when a test needs an exact tie. Oracles
 * come from the cited v3.0.1 constants (Hacknet/data/Constants.ts), not from
 * the strategy.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  compareCandidates,
  decideHacknet,
  executeHacknet,
  observeHacknet,
  type HacknetCandidate,
  type HacknetNodeObservation,
  type HacknetObservation,
} from "../../packages/suite/src/hacknet/index.ts";
import {
  createFakeNs,
  type FakeHacknetNodeState,
} from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures.ts";

// v3.0.1 Hacknet/data/Constants.ts
const NODE_BASE_COST = 1000;
const LEVEL_BASE_COST = 500;
const LEVEL_MULT = 1.04;
const PURCHASE_MULT = 1.85;
// Balanced preset (spec § 5).
const RESERVE = 10_000_000;

function config(overrides: Partial<Config["hacknet"]> = {}): Config {
  const base = structuredClone(DEFAULTS);
  return { ...base, hacknet: { ...base.hacknet, ...overrides } };
}

function observeFake(
  nodes: FakeHacknetNodeState[],
  options: { mode?: "nodes" | "servers"; money?: number; cfg?: Config } = {},
) {
  const fixture = loadBn1Fixture("sf4");
  fixture.player.money = options.money ?? 12_000_000;
  const fake = createFakeNs({ fixture });
  fake.mutate.setHacknetMode(options.mode ?? "nodes");
  fake.mutate.setHacknetNodes(nodes);
  return { ...fake, obs: observeHacknet(fake.ns, options.cfg ?? config()) };
}

/** A node-mode node with hand-set production and live costs. */
function node(
  index: number,
  production: number,
  costs: { level?: number; ram?: number; core?: number },
  level = 10,
): HacknetNodeObservation {
  return {
    index,
    name: `hacknet-node-${index}`,
    level,
    ram: 1,
    cores: 1,
    production,
    timeOnline: 0,
    totalProduction: 0,
    costs: {
      level: costs.level ?? Number.POSITIVE_INFINITY,
      ram: costs.ram ?? Number.POSITIVE_INFINITY,
      core: costs.core ?? Number.POSITIVE_INFINITY,
    },
  };
}

function nodesObservation(nodes: HacknetNodeObservation[]): HacknetObservation {
  return {
    mode: "nodes",
    count: nodes.length,
    max: Number.POSITIVE_INFINITY,
    nodes,
    // Far too expensive to ever pay back, so only upgrades compete.
    purchaseCost: 1e30,
    hashes: 0,
    hashCapacity: 0,
    hashUpgradeLevels: {},
    hashCosts: {},
    moneyMultiplier: 1,
  };
}

const context = { money: 1e12, savingFor: null };

describe("criterion 2: cheapest eligible first, then each tie-break", () => {
  it("buys a cheaper eligible upgrade before an expensive one with a much shorter payback", () => {
    // node 0: level gain 15/10 = 1.5/s at $5,000 → 0.93h. node 1: 0.1/s at $1,000 → 2.8h.
    const obs = nodesObservation([node(0, 15, { level: 5_000 }), node(1, 1, { level: 1_000 })]);
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 1 }), context);
    expect(decision.actions).toHaveLength(1);
    expect(decision.actions[0]).toMatchObject({ kind: "level", node: 1, cost: 1_000 });
    expect(decision.actions[0]?.paybackHours).toBeCloseTo(1_000 / 0.1 / 3600, 9);
  });

  it("on equal cost picks the lower payback", () => {
    const obs = nodesObservation([node(0, 2, { level: 1_000 }), node(1, 8, { level: 1_000 })]);
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 1 }), context);
    expect(decision.actions[0]).toMatchObject({ node: 1, cost: 1_000 });
  });

  it("on equal cost and payback picks the lower node index regardless of observation order", () => {
    const obs = nodesObservation([node(1, 5, { level: 1_000 }), node(0, 5, { level: 1_000 })]);
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 1 }), context);
    expect(decision.actions[0]).toMatchObject({ node: 0 });
  });

  it("on a full tie orders kinds level < ram < core < cache < node", () => {
    const make = (kind: HacknetCandidate["kind"]): HacknetCandidate => ({
      kind,
      node: 0,
      cost: 1_000,
      gainPerSec: 1,
      paybackHours: 1,
      projected: false,
    });
    const shuffled = (["node", "core", "cache", "level", "ram"] as const).map(make);
    expect([...shuffled].sort(compareCandidates).map((c) => c.kind)).toEqual([
      "level",
      "ram",
      "core",
      "cache",
      "node",
    ]);
  });

  it("projects the next level cost from the game formula after the first buy", () => {
    const { obs } = observeFake([{ level: 1, ram: 1, cores: 1 }]);
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 2 }), context);
    expect(decision.actions.map((a) => [a.kind, a.cost, a.projected])).toEqual([
      ["level", LEVEL_BASE_COST, false],
      ["level", LEVEL_BASE_COST * LEVEL_MULT, true],
    ]);
  });

  it("with no nodes buys a first node at the live $1,000 then projects the second at ×1.85", () => {
    const { obs } = observeFake([]);
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 50 }), {
      money: 12_000_000,
      savingFor: null,
    });
    expect(decision.actions[0]).toMatchObject({ kind: "node", node: 0, cost: NODE_BASE_COST });
    const second = decision.actions.find((a) => a.kind === "node" && a.node === 1);
    expect(second?.cost).toBeCloseTo(NODE_BASE_COST * PURCHASE_MULT, 6);
    expect(second?.projected).toBe(true);
  });
});

describe("eligibility and budget guards", () => {
  it("holds with a C3 reason when everything is maxed and a new node pays back too slowly", () => {
    const { obs } = observeFake(
      Array.from({ length: 40 }, () => ({ level: 200, ram: 64, cores: 16 })),
    );
    const decision = decideHacknet(obs, config(), { money: 1e15, savingFor: null });
    expect(decision.actions).toEqual([]);
    expect(decision.stopReason).toMatch(/^hold: no candidate with payback ≤ 4h/);
  });

  it("never selects an upgrade whose live cost is Infinity (at max)", () => {
    const { obs } = observeFake([{ level: 200, ram: 1, cores: 1 }]);
    expect(obs.nodes[0]?.costs.level).toBe(Number.POSITIVE_INFINITY);
    const decision = decideHacknet(obs, config({ maxPaybackHours: 168 }), context);
    expect(decision.actions.length).toBeGreaterThan(0);
    expect(decision.actions.some((a) => a.kind === "level" && a.node === 0)).toBe(false);
    expect(decision.actions.every((a) => Number.isFinite(a.cost))).toBe(true);
  });

  it("excludes a candidate whose payback exceeds maxPaybackHours", () => {
    // $1,000 for 0.05/s → 5.6h > 4h.
    const obs = nodesObservation([node(0, 0.5, { level: 1_000 })]);
    expect(decideHacknet(obs, config(), context).actions).toEqual([]);
    expect(decideHacknet(obs, config({ maxPaybackHours: 6 }), context).actions[0]).toMatchObject({
      kind: "level",
      node: 0,
    });
  });

  it("holds below the hacknet reserve and ignores the $1t global spending reserve", () => {
    const { obs } = observeFake([]);
    const cfg = config();
    expect(cfg.spending.reserve).toBeGreaterThan(12_000_000);
    const below = decideHacknet(obs, cfg, { money: RESERVE, savingFor: null });
    expect(below.actions).toEqual([]);
    expect(below.stopReason).toBe("hold: money 1e7 below hacknet reserve 1e7");
    const above = decideHacknet(obs, cfg, { money: 12_000_000, savingFor: null });
    expect(above.actions.length).toBeGreaterThan(0);
  });

  it("stops at the cycle cap maxSpendShare × (money − reserve)", () => {
    const { obs } = observeFake([]);
    const money = RESERVE + 20_000;
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 1000 }), {
      money,
      savingFor: null,
    });
    const spent = decision.actions.reduce((sum, a) => sum + a.cost, 0);
    expect(decision.budget?.cap).toBe(5_000);
    expect(spent).toBeLessThanOrEqual(5_000);
    expect(spent).toBeGreaterThan(0);
    expect(decision.stopReason).toMatch(/^cap: next .* would exceed spent=.*\/cap=5e3 reserve=1e7/);
  });

  it("never plans more than maxBuysPerCycle buys", () => {
    const { obs } = observeFake([]);
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 3 }), {
      money: 1e12,
      savingFor: null,
    });
    expect(decision.actions).toHaveLength(3);
    expect(decision.stopReason).toMatch(/^limit: maxBuysPerCycle=3/);
  });

  it("estimates a first node from the player multiplier when none is owned", () => {
    const { obs } = observeFake([]);
    const slow = { ...obs, moneyMultiplier: 0.001 };
    // 1.5 × 0.001 $/s for $1,000 → 185h: ineligible.
    expect(decideHacknet(slow, config(), { money: 12e6, savingFor: null }).actions).toEqual([]);
  });

  it("flags a zero-node new-node buy as estimate: true on the action and in the reason", () => {
    const { obs } = observeFake([]);
    const decision = decideHacknet(obs, config(), { money: 12e6, savingFor: null });
    // 1.5 $/s (level-1 node × mult 1) for $1,000 → 0.185h.
    expect(decision.actions[0]).toMatchObject({ kind: "node", node: 0, estimated: true });
    expect(decision.actions[0]?.paybackHours).toBeCloseTo(NODE_BASE_COST / 1.5 / 3600, 9);
    expect(decision.reason).toContain("estimate: true");
  });

  it("does not flag the new-node gain as an estimate once a node can be measured", () => {
    const { obs } = observeFake([{ level: 1, ram: 1, cores: 1 }]);
    const decision = decideHacknet(obs, config(), { money: 12e6, savingFor: null });
    expect(decision.actions.some((a) => a.kind === "node")).toBe(true);
    expect(decision.actions.every((a) => a.estimated === undefined)).toBe(true);
    expect(decision.reason).not.toContain("estimate");
  });

  it("an unavailable namespace holds with the read error as reason", () => {
    const obs = { ...nodesObservation([]), unavailable: "hacknet read failed: boom" };
    const decision = decideHacknet(obs, config(), context);
    expect(decision.actions).toEqual([]);
    expect(decision.stopReason).toBe("hold: hacknet unavailable (hacknet read failed: boom)");
  });
});

describe("criterion 3: pause while saving for an augmentation", () => {
  it("plans zero buys and names the augmentation and price", () => {
    const { obs } = observeFake([{ level: 1, ram: 1, cores: 1 }]);
    const decision = decideHacknet(obs, config(), {
      money: 50_000_000,
      savingFor: { name: "Neurotrophic", price: 5e9 },
    });
    expect(decision.actions).toEqual([]);
    expect(decision.stopReason).toBe("paused: saving for Neurotrophic at 5e9");
  });

  it("still plans the overflow sell while paused", () => {
    const fake = observeFake([{ level: 100, ram: 64, cores: 8, cache: 1 }], { mode: "servers" });
    fake.mutate.setHashCapacity(1024);
    fake.mutate.setHashes(950);
    const obs = observeHacknet(fake.ns, config());
    const decision = decideHacknet(obs, config({ hashSpend: [] }), {
      money: 50_000_000,
      savingFor: { name: "Neurotrophic", price: 5e9 },
    });
    expect(decision.actions).toEqual([]);
    expect(decision.hashSpends).toEqual([
      { source: "overflow", upgrade: "Sell for Money", count: 8 },
    ]);
  });
});

  it("keeps Sell for Money overflow-only by default and spends it from the list only when explicitly configured", () => {
    const fake = observeFake([{ level: 100, ram: 64, cores: 8, cache: 1 }], { mode: "servers" });
    fake.mutate.setHashCapacity(1024);
    fake.mutate.setHashes(500);
    const defaultCfg = config();
    const defaultObs = observeHacknet(fake.ns, defaultCfg);
    // The default list has goal entries only; below the overflow threshold
    // nothing is sold into cash even when no target is available.
    const defaultDecision = decideHacknet(defaultObs, defaultCfg, {
      money: 0,
      savingFor: null,
      target: "n00dles",
      bladeburnerActive: false,
    });
    expect(defaultDecision.hashSpends.every((spend) => spend.upgrade !== "Sell for Money")).toBe(
      true,
    );
    expect(defaultObs.hashes).toBe(500);

    const cashCfg = config({ maxBuysPerCycle: 2, hashSpend: [{ upgrade: "Sell for Money" }] });
    const cashObs = observeHacknet(fake.ns, cashCfg);
    const cashDecision = decideHacknet(cashObs, cashCfg, { money: 0, savingFor: null });
    expect(cashDecision.hashSpends).toEqual([
      { source: "list", upgrade: "Sell for Money", count: 2 },
    ]);
  });

describe("goal-aware default hash priority", () => {
  function serverObsWith(cfg: Config, hashes: number) {
    const fake = observeFake([{ level: 100, ram: 64, cores: 8, cache: 1 }], { mode: "servers" });
    fake.mutate.setHashCapacity(1024);
    fake.mutate.setHashes(hashes);
    return observeHacknet(fake.ns, cfg);
  }
  function serverObs(hashes: number, cfg: Config) {
    return serverObsWith(cfg, hashes);
  }

  it("uses the economy branch with the current target when Bladeburner is inactive", () => {
    const cfg = config();
    const obs = serverObs(150, cfg);
    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      target: "n00dles",
      bladeburnerActive: false,
    });
    expect(decision.hashList).toEqual([
      { upgrade: "Increase Maximum Money", target: "n00dles", maxLevel: 1 },
      { upgrade: "Reduce Minimum Security", target: "n00dles" },
    ]);
    expect(decision.hashSpends).toEqual([
      { source: "list", upgrade: "Increase Maximum Money", target: "n00dles", count: 1 },
      { source: "list", upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);
  });

  it("uses Bladeburner Rank/SP when Bladeburner is active", () => {
    const cfg = config();
    const obs = serverObs(500, cfg);
    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      target: "n00dles",
      bladeburnerActive: true,
    });
    expect(decision.hashList).toEqual([
      { upgrade: "Exchange for Bladeburner Rank", maxLevel: 1 },
      { upgrade: "Exchange for Bladeburner SP" },
    ]);
    expect(decision.hashSpends).toEqual([
      { source: "list", upgrade: "Exchange for Bladeburner Rank", count: 1 },
      { source: "list", upgrade: "Exchange for Bladeburner SP", count: 1 },
    ]);
  });

  it("reports a target-required entry unavailable once and skips it when no economy target exists", () => {
    const cfg = config();
    const obs = serverObs(100, cfg);
    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      target: null,
      bladeburnerActive: false,
    });
    expect(decision.hashSpends).toEqual([]);
    expect(decision.hashList).toBeUndefined();
    expect(decision.hashWarnings).toEqual([
      'unavailable "Increase Maximum Money": no current economy target',
      'unavailable "Reduce Minimum Security": no current economy target',
    ]);
  });

  it("reports a target-required entry with no current target once and still runs lower entries", () => {
    const cfg = config({
      maxBuysPerCycle: 5,
      hashSpend: [
        { upgrade: "Increase Maximum Money", targetFrom: "currentTarget" },
        { upgrade: "Generate Coding Contract" },
      ],
    });
    const obs = serverObsWith(cfg, 100);
    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      target: null,
      bladeburnerActive: false,
    });
    expect(decision.hashWarnings).toEqual([
      'unavailable "Increase Maximum Money": no current economy target',
    ]);
    expect(decision.hashSpends).toEqual([
      { source: "list", upgrade: "Generate Coding Contract", count: 2 },
    ]);
  });

  it("excludes entries whose campaign condition does not hold without reporting them unavailable", () => {
    const cfg = config();
    const obs = serverObs(500, cfg);
    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      target: "n00dles",
      bladeburnerActive: true,
    });
    expect(decision.hashList?.some((entry) => entry.target !== undefined)).toBe(false);
    expect(decision.hashWarnings).toBeUndefined();
  });
});

describe("§ 7.4 step 3: the cache-rule head", () => {
  function serversObs(hashes: number, capacity: number, cfg: Config) {
    const fake = observeFake([{ level: 100, ram: 64, cores: 8, cache: 1 }], { mode: "servers" });
    fake.mutate.setHashCapacity(capacity);
    fake.mutate.setHashes(hashes);
    return observeHacknet(fake.ns, cfg);
  }

  it("an entry capped by this tick's spending is no longer the head, so no cache is bought", () => {
    const cfg = config({
      hashSpend: [{ upgrade: "Improve Studying", maxLevel: 1 }],
      // Room for every eligible buy, so a cache candidate would be reached.
      maxBuysPerCycle: 1000,
    });
    const obs = serversObs(60, 64, cfg);
    const decision = decideHacknet(obs, cfg, { money: 1e11, savingFor: null });
    // 60 ≥ 57.6 → overflow sells 1 (56 left); studying 50 → level 1 = capped (6 left).
    expect(decision.hashSpends).toEqual([
      { source: "overflow", upgrade: "Sell for Money", count: 1 },
      { source: "list", upgrade: "Improve Studying", count: 1 },
    ]);
    expect(decision.actions.some((a) => a.kind === "cache")).toBe(false);
    expect(decision.reason).not.toContain("cache:");
  });

  it("the same uncapped head (100 > capacity 64) does make cache a candidate", () => {
    const cfg = config({
      hashSpend: [{ upgrade: "Improve Studying", maxLevel: 2 }],
      maxBuysPerCycle: 1000,
    });
    const obs = serversObs(60, 64, cfg);
    const decision = decideHacknet(obs, cfg, { money: 1e11, savingFor: null });
    expect(decision.reason).toContain('cache: capacity 64 < "Improve Studying" cost 100');
    expect(decision.actions.some((a) => a.kind === "cache")).toBe(true);
  });
});

describe("§ 7.4 step 1 (amended): one evaluation interval of headroom below capacity", () => {
  // v3.0.1 HashUpgradesMetadata: Sell for Money costs a flat 4 hashes.
  const SELL_COST = 4;
  const CAPACITY = 1024;
  const THRESHOLD = 0.9;

  function servers(hashes: number, capacity: number) {
    const fake = observeFake([{ level: 100, ram: 64, cores: 8, cache: 1 }], { mode: "servers" });
    fake.mutate.setHashCapacity(capacity);
    fake.mutate.setHashes(hashes);
    const cfg = config({ hashSpend: [] });
    const obs = observeHacknet(fake.ns, cfg);
    return { fake, cfg, obs, rate: obs.nodes[0]!.production };
  }

  it("sells below capacity − rate × interval when that is under the 90% threshold", () => {
    const { cfg, obs, rate } = servers(900, CAPACITY);
    // An interval whose production (~200 hashes) exceeds the 10% threshold headroom.
    const seconds = 200 / rate;
    const target = CAPACITY - rate * seconds;
    expect(target).toBeLessThan(THRESHOLD * CAPACITY);
    expect(900).toBeLessThan(THRESHOLD * CAPACITY); // the old rule would not sell at all

    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      secondsUntilNextEvaluation: seconds,
    });
    const sell = decision.hashSpends.find((spend) => spend.source === "overflow");
    expect(sell?.upgrade).toBe("Sell for Money");
    const count = sell?.count ?? 0;
    const left = 900 - count * SELL_COST;
    // Below the target, so the next interval's production fits under capacity…
    expect(left).toBeLessThan(target);
    expect(left + rate * seconds).toBeLessThan(CAPACITY);
    // …and minimal: one sale fewer would leave hashes at or above the target.
    expect(left + SELL_COST).toBeGreaterThanOrEqual(target);
  });

  it("keeps the 90% threshold when one interval of production fits in the remaining 10%", () => {
    const { cfg, obs, rate } = servers(950, CAPACITY);
    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      secondsUntilNextEvaluation: 50 / rate,
    });
    // Same count as the plain threshold rule: (950 − 921.6) / 4 → 8 sales.
    expect(decision.hashSpends).toEqual([
      { source: "overflow", upgrade: "Sell for Money", count: 8 },
    ]);
    expect(decision.hashWarnings).toBeUndefined();
  });

  it("sells everything sellable and logs when one interval out-produces capacity", () => {
    const { fake, cfg, obs, rate } = servers(62, 64);
    const decision = decideHacknet(obs, cfg, {
      money: 0,
      savingFor: null,
      secondsUntilNextEvaluation: 100 / rate,
    });
    expect(decision.hashSpends).toEqual([
      { source: "overflow", upgrade: "Sell for Money", count: Math.floor(62 / SELL_COST) },
    ]);
    expect(decision.hashWarnings?.[0]).toMatch(/^capacity < one interval of production/);

    executeHacknet(decision, fake.ns, cfg);
    expect(fake.peek.hashes()).toBe(62 % SELL_COST);
    expect(
      fake
        .inspect()
        .printLogs.some((line) =>
          line.startsWith("hacknet: hashes: capacity < one interval of production"),
        ),
    ).toBe(true);
  });
});
