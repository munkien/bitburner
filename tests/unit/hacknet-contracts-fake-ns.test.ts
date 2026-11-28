import { describe, expect, it } from "vitest";
import { createFakeNs, UnmockedNsCall } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

/**
 * H1 verification: the fake Hacknet/coding-contract namespaces reproduce the
 * pinned v3.0.1 values from `Hacknet/data/Constants.ts` and the contract
 * attempt contract. Each assertion below is independent of the suite module
 * (which does not exist yet at this layer).
 */
function setup(money = 1_000_000, mults: Record<string, number> = {}) {
  const fixture = loadBn1Fixture("sf4");
  fixture.player.money = money;
  Object.assign(fixture.player.multipliers, mults);
  return createFakeNs({ fixture });
}

describe("fake hacknet: node production and costs (v3.0.1 source values)", () => {
  it("a level-1 RAM-1 core-1 node produces 1.5 money/s per money multiplier", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1 }]);
    expect(ns.hacknet.getNodeStats(0).production).toBeCloseTo(1.5, 12);

    const doubled = setup(1_000_000, { hacknet_node_money: 2 });
    doubled.mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1 }]);
    expect(doubled.ns.hacknet.getNodeStats(0).production).toBeCloseTo(3, 12);
  });

  it("node mode reports Infinity max nodes, first node $1,000 and second $1,850", () => {
    const { ns, mutate } = setup();
    expect(ns.hacknet.maxNumNodes()).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.getPurchaseNodeCost()).toBe(1_000);
    expect(ns.hacknet.purchaseNode()).toBe(0);
    expect(ns.hacknet.numNodes()).toBe(1);
    expect(ns.hacknet.getPurchaseNodeCost()).toBeCloseTo(1_850, 9);
    expect(ns.getPlayer().money).toBe(1_000_000 - 1_000);
    expect(mutate).toBeDefined();
  });

  it("returns Infinity for a level upgrade at the node level 200 cap", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetNodes([{ level: 200, ram: 1, cores: 1 }]);
    expect(ns.hacknet.getLevelUpgradeCost(0)).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.upgradeLevel(0)).toBe(false);
  });

  it("node stats expose the live level/ram/cores and no server-only fields", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetNodes([{ level: 3, ram: 4, cores: 2 }]);
    const stats = ns.hacknet.getNodeStats(0);
    expect(stats).toMatchObject({ level: 3, ram: 4, cores: 2 });
    expect(stats.cache).toBeUndefined();
    expect(stats.hashCapacity).toBeUndefined();
  });
});

describe("fake hacknet: server mode and hashes", () => {
  it("selects server mode from maxNumNodes = 20 and exposes server caps", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetMode("servers");
    expect(ns.hacknet.maxNumNodes()).toBe(20);
    mutate.setHacknetNodes([{ level: 300, ram: 8192, cores: 128, cache: 15 }]);
    expect(ns.hacknet.getLevelUpgradeCost(0)).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.getCacheUpgradeCost(0)).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.getRamUpgradeCost(0)).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.getCoreUpgradeCost(0)).toBe(Number.POSITIVE_INFINITY);
  });

  it("derives capacity as 32 * 2^cache and reports the server hash production", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes([{ level: 100, ram: 64, cores: 8, cache: 1 }]);
    expect(ns.hacknet.hashCapacity()).toBe(64);
    const stats = ns.hacknet.getNodeStats(0);
    // 0.001 * 100 * 1.07^log2(64) * (1 + 7/5) * 1 at multiplier 1.
    const expected = 0.001 * 100 * Math.pow(1.07, 6) * (1 + 7 / 5);
    expect(stats.production).toBeCloseTo(expected, 12);
    expect(stats.cache).toBe(1);
    expect(stats.hashCapacity).toBe(64);
  });

  it("prices Improve Studying at 50, 100, then 150 hashes", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1, cache: 1 }]);
    mutate.setHashes(1_000);
    expect(ns.hacknet.hashCost("Improve Studying")).toBe(50);
    expect(ns.hacknet.spendHashes("Improve Studying")).toBe(true);
    expect(ns.hacknet.getHashUpgradeLevel("Improve Studying")).toBe(1);
    expect(ns.hacknet.hashCost("Improve Studying")).toBe(100);
    expect(ns.hacknet.spendHashes("Improve Studying")).toBe(true);
    expect(ns.hacknet.hashCost("Improve Studying")).toBe(150);
  });

  it("Sell for Money costs a flat 4 hashes and pays $1m per purchase", () => {
    const { ns, mutate } = setup(1_000);
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1, cache: 1 }]);
    mutate.setHashes(100);
    expect(ns.hacknet.hashCost("Sell for Money")).toBe(4);
    expect(ns.hacknet.spendHashes("Sell for Money")).toBe(true);
    expect(ns.hacknet.numHashes()).toBe(96);
    expect(ns.getPlayer().money).toBe(1_001_000);
  });

  it("refunds and returns false when a hash upgrade's effect cannot apply", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1, cache: 1 }]);
    mutate.setHashes(1_000);
    expect(ns.hacknet.spendHashes("Reduce Minimum Security", "no-such-host")).toBe(false);
    expect(ns.hacknet.spendHashes("Reduce Minimum Security", "home")).toBe(false);
    expect(ns.hacknet.spendHashes("Company Favor", "Not A Company")).toBe(false);
    expect(ns.hacknet.spendHashes("Exchange for Bladeburner Rank")).toBe(false);
    expect(ns.hacknet.numHashes()).toBe(1_000);
    expect(ns.hacknet.getHashUpgradeLevel("Reduce Minimum Security")).toBe(0);

    expect(ns.hacknet.spendHashes("Reduce Minimum Security", "n00dles")).toBe(true);
    expect(ns.hacknet.spendHashes("Company Favor", "MegaCorp")).toBe(true);
    expect(ns.hacknet.numHashes()).toBe(1_000 - 50 - 200);
  });

  it("rejects an unknown hash upgrade name even in node mode", () => {
    const { ns } = setup();
    expect(() => ns.hacknet.hashCost("Not An Upgrade" as never)).toThrow(/Invalid Hash Upgrade/);
  });

  it("returns 0/Infinity/false in node mode and records each hash call", () => {
    const { ns, counters } = setup();
    expect(ns.hacknet.numHashes()).toBe(0);
    expect(ns.hacknet.hashCapacity()).toBe(0);
    expect(ns.hacknet.hashCost("Sell for Money")).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.spendHashes("Sell for Money")).toBe(false);
    expect(ns.hacknet.getHashUpgradeLevel("Sell for Money")).toBe(0);
    expect(counters.hashCalls).toBe(5);
  });

  it("caps generated hashes at capacity and reports the wasted overflow", () => {
    const { ns, mutate, inspect } = setup();
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes([{ level: 300, ram: 8192, cores: 128, cache: 1 }]);
    mutate.setHashes(60);
    const wasted = mutate.generateHashes(1_000_000);
    expect(inspect().hacknet.hashes).toBe(64);
    expect(wasted).toBeGreaterThan(0);
    expect(ns.hacknet.numHashes()).toBe(64);
  });
});

describe("fake hacknet: write and hash counters", () => {
  it("counts every buy/upgrade write, including refused ones", () => {
    const { ns, counters, mutate } = setup(100);
    expect(ns.hacknet.purchaseNode()).toBe(-1); // cannot afford $1,000
    expect(counters.writeCalls).toBe(1);
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1 }]);
    expect(ns.hacknet.upgradeLevel(0)).toBe(false); // $500 level cost > $100
    expect(counters.writeCalls).toBe(2);
  });

  it("records successful writes with their cost", () => {
    const { ns, inspect } = setup(1_000_000);
    ns.hacknet.purchaseNode();
    const hacknet = inspect().hacknet;
    expect(hacknet.writeCalls).toBe(1);
    expect(hacknet.writes).toEqual([
      { method: "purchaseNode", node: 0, cost: 1_000, balanceAfter: 999_000 },
    ]);
  });
});

describe("fake codingcontract: pinned attempt contract", () => {
  function withContract(maxTries = 3) {
    const fake = setup();
    fake.mutate.addContract({
      host: "n00dles",
      file: "contract-1.cct",
      type: "Find Largest Prime Factor",
      data: 13_195,
      answer: 29,
      maxTries,
    });
    return fake;
  }

  it("throws on a bad answer format without consuming a try", () => {
    const { ns } = withContract();
    expect(ns.codingcontract.getNumTriesRemaining("contract-1.cct", "n00dles")).toBe(3);
    expect(() => ns.codingcontract.attempt("not a number", "contract-1.cct", "n00dles")).toThrow(
      /right format/,
    );
    expect(ns.codingcontract.getNumTriesRemaining("contract-1.cct", "n00dles")).toBe(3);
    expect(ns.codingcontract.getContractType("contract-1.cct", "n00dles")).toBe(
      "Find Largest Prime Factor",
    );
    expect(ns.codingcontract.getData("contract-1.cct", "n00dles")).toBe(13_195);
  });

  it("returns '' on a wrong answer, decrements tries, and rewards the correct one", () => {
    const { ns } = withContract();
    expect(ns.codingcontract.attempt(7, "contract-1.cct", "n00dles")).toBe("");
    expect(ns.codingcontract.getNumTriesRemaining("contract-1.cct", "n00dles")).toBe(2);
    expect(ns.codingcontract.attempt(29, "contract-1.cct", "n00dles")).toBe("$1,000,000");
    expect(ns.ls("n00dles", ".cct")).toEqual([]);
  });

  it("self-destructs when tries reach the per-type maximum", () => {
    const { ns } = withContract(1);
    expect(ns.codingcontract.attempt(7, "contract-1.cct", "n00dles")).toBe("");
    expect(() => ns.codingcontract.getContractType("contract-1.cct", "n00dles")).toThrow(
      /Cannot find contract/,
    );
    expect(ns.ls("n00dles")).not.toContain("contract-1.cct");
  });

  it("uses a supplied checker for multi-answer contracts", () => {
    const fake = setup();
    fake.mutate.addContract({
      host: "foodnstuff",
      file: "graph.cct",
      type: "Proper 2-Coloring of a Graph",
      data: [[2, [[0, 1]]]],
      answer: [0, 1],
      checkAnswer: (answer) => Array.isArray(answer) && answer.length === 2,
    });
    expect(fake.ns.codingcontract.attempt([1, 0], "graph.cct", "foodnstuff")).toBe("$1,000,000");
  });

  it("creates a reachable synthetic host when a contract targets one", () => {
    const { ns, mutate } = setup();
    mutate.addContract({
      host: "cloud-0",
      file: "cloud.cct",
      type: "Square Root",
      data: "2",
      answer: "1.414",
    });
    expect(ns.scan("home")).toContain("cloud-0");
    expect(ns.ls("cloud-0", ".cct")).toEqual(["cloud.cct"]);
    expect(ns.codingcontract.getContractType("cloud.cct", "cloud-0")).toBe("Square Root");
  });

  it("exposes the pinned 30 contract types and refuses unknown members", () => {
    const { ns } = setup();
    const types = ns.codingcontract.getContractTypes();
    expect(types).toHaveLength(30);
    expect(types).toContain("Square Root");
    expect(types).toContain("HammingCodes: Encoded Binary to Integer");
    expect(() => (ns.codingcontract as unknown as Record<string, unknown>)["getContract"]).toThrow(
      UnmockedNsCall,
    );
    expect(() => (ns.hacknet as unknown as Record<string, unknown>)["getHashUpgrades"]).toThrow(
      UnmockedNsCall,
    );
  });
});

describe("fake ls and logging channels", () => {
  it("lists .cct files sorted, filters like v3.0.1, and throws for an unknown host", () => {
    const fake = setup();
    fake.mutate.addContract({
      host: "n00dles",
      file: "b.cct",
      type: "Square Root",
      data: "2",
      answer: "1.414",
    });
    fake.mutate.addContract({
      host: "n00dles",
      file: "a.cct",
      type: "Square Root",
      data: "3",
      answer: "1.732",
    });
    expect(fake.ns.ls("n00dles", ".cct")).toEqual(["a.cct", "b.cct"]);
    expect(fake.ns.ls("n00dles")).toEqual(["a.cct", "b.cct"]);
    expect(() => fake.ns.ls("nowhere")).toThrow(/No such server/);
  });

  it("keeps `logs` for old tests but separates print and tprint channels", () => {
    const { ns, inspect } = setup();
    ns.print("detail line");
    ns.tprint("decision line");
    const state = inspect();
    expect(state.logs).toEqual(["detail line", "decision line"]);
    expect(state.printLogs).toEqual(["detail line"]);
    expect(state.tprintLogs).toEqual(["decision line"]);
  });
});

/**
 * Literal costs copied from bitburner-src v3.0.1 (not derived from
 * `GAME_CONSTANTS`), so a typo in that table fails here:
 * - `Hacknet/data/Constants.ts` HacknetNodeConstants: LevelBaseCost 500,
 *   RamBaseCost 30e3, CoreBaseCost 500e3, MaxRam 64, MaxCores 16.
 * - HacknetServerConstants: BaseCost 50e3, PurchaseMult 3.2, RamBaseCost
 *   200e3, CoreBaseCost 1e6, CacheBaseCost 10e6, MaxServers 20.
 * - `formulas/HacknetServers.ts` calculateLevelUpgradeCost: 10 * BaseCost *
 *   1.1^startingLevel (loop starts at currLevel = startingLevel) → 550,000;
 *   calculateServerCost(n) returns Infinity when n - 1 >= MaxServers.
 */
describe("fake hacknet: literal v3.0.1 source costs", () => {
  it("prices node-mode upgrades of a level-1 RAM-1 core-1 node at 500 / 30,000 / 500,000", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1 }]);
    expect(ns.hacknet.getLevelUpgradeCost(0)).toBeCloseTo(500, 9);
    expect(ns.hacknet.getRamUpgradeCost(0)).toBeCloseTo(30_000, 9);
    expect(ns.hacknet.getCoreUpgradeCost(0)).toBeCloseTo(500_000, 9);
  });

  it("prices server-mode purchase and upgrades of a level-1 server at the source values", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 1, cache: 1 }]);
    expect(ns.hacknet.getPurchaseNodeCost()).toBeCloseTo(160_000, 6);
    expect(ns.hacknet.getLevelUpgradeCost(0)).toBeCloseTo(550_000, 6);
    expect(ns.hacknet.getRamUpgradeCost(0)).toBeCloseTo(200_000, 6);
    expect(ns.hacknet.getCoreUpgradeCost(0)).toBeCloseTo(1_000_000, 6);
    expect(ns.hacknet.getCacheUpgradeCost(0)).toBeCloseTo(10_000_000, 6);
  });

  // Stats above 1 raise each upgrade multiplier to a power ≥ 1, so a typo in
  // any GAME_CONSTANTS multiplier changes these values (at stats of 1 the
  // multiplier is raised to 0 and cannot be observed).
  it("prices node-mode upgrades of a level-2 RAM-2 core-2 node at 520 / 76,800 / 740,000", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetNodes([{ level: 2, ram: 2, cores: 2 }]);
    // HacknetNodes.ts: LevelBaseCost 500 × UpgradeLevelMult 1.04^(2−1).
    expect(ns.hacknet.getLevelUpgradeCost(0)).toBeCloseTo(520, 9);
    // RAM 2 × RamBaseCost 30,000 × UpgradeRamMult 1.28^log2(2).
    expect(ns.hacknet.getRamUpgradeCost(0)).toBeCloseTo(76_800, 9);
    // CoreBaseCost 500,000 × UpgradeCoreMult 1.48^(2−1).
    expect(ns.hacknet.getCoreUpgradeCost(0)).toBeCloseTo(740_000, 9);
  });

  it("prices server-mode upgrades of a RAM-2 core-2 cache-2 server at 560,000 / 1,550,000 / 18,500,000", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes([{ level: 1, ram: 2, cores: 2, cache: 2 }]);
    // HacknetServers.ts: RAM 2 × RamBaseCost 200,000 × UpgradeRamMult 1.4^log2(2).
    expect(ns.hacknet.getRamUpgradeCost(0)).toBeCloseTo(560_000, 6);
    // CoreBaseCost 1e6 × UpgradeCoreMult 1.55^(2−1).
    expect(ns.hacknet.getCoreUpgradeCost(0)).toBeCloseTo(1_550_000, 6);
    // CacheBaseCost 10e6 × UpgradeCacheMult 1.85^(2−1).
    expect(ns.hacknet.getCacheUpgradeCost(0)).toBeCloseTo(18_500_000, 6);
  });

  it("a level-1 RAM-2 core-1 node produces 1.5 × 1.035 = 1.5525 money/s", () => {
    const { ns, mutate } = setup();
    mutate.setHacknetNodes([{ level: 1, ram: 2, cores: 1 }]);
    // HacknetNodes.ts calculateMoneyGainRate: 1 × 1.5 × 1.035^(2−1) × (1+5)/6.
    expect(ns.hacknet.getNodeStats(0).production).toBeCloseTo(1.5525, 12);
  });
});

describe("fake hacknet: node-mode and server-count caps", () => {
  it("returns Infinity and refuses the RAM upgrade at the 64 GB node cap", () => {
    const { ns, mutate, inspect } = setup(1e15);
    mutate.setHacknetNodes([{ level: 1, ram: 64, cores: 1 }]);
    expect(ns.hacknet.getRamUpgradeCost(0)).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.upgradeRam(0)).toBe(false);
    expect(ns.hacknet.getNodeStats(0).ram).toBe(64);
    expect(ns.getPlayer().money).toBe(1e15);
    expect(inspect().hacknet.writes).toEqual([]);
  });

  it("returns Infinity and refuses the core upgrade at the 16-core node cap", () => {
    const { ns, mutate, inspect } = setup(1e15);
    mutate.setHacknetNodes([{ level: 1, ram: 1, cores: 16 }]);
    expect(ns.hacknet.getCoreUpgradeCost(0)).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.upgradeCore(0)).toBe(false);
    expect(ns.hacknet.getNodeStats(0).cores).toBe(16);
    expect(ns.getPlayer().money).toBe(1e15);
    expect(inspect().hacknet.writes).toEqual([]);
  });

  it("refuses a 21st server: cost Infinity, purchaseNode -1, money unchanged", () => {
    const { ns, mutate } = setup(1e30);
    mutate.setHacknetMode("servers");
    mutate.setHacknetNodes(
      Array.from({ length: 20 }, () => ({ level: 1, ram: 1, cores: 1, cache: 1 })),
    );
    expect(ns.hacknet.numNodes()).toBe(20);
    expect(ns.hacknet.getPurchaseNodeCost()).toBe(Number.POSITIVE_INFINITY);
    expect(ns.hacknet.purchaseNode()).toBe(-1);
    expect(ns.hacknet.numNodes()).toBe(20);
    expect(ns.getPlayer().money).toBe(1e30);
  });
});
