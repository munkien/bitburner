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
    expect(hacknet.writes).toEqual([{ method: "purchaseNode", node: 0, cost: 1_000 }]);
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
