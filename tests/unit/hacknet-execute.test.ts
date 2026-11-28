/**
 * H2: the Hacknet executor and hash rules (spec § 7.2–7.4, § 7.6, § 14.3),
 * driven through observe → decide → execute over the fail-loud fake NS.
 *
 * Each guard test is built so the guard under test is the one that fires: a
 * removed guard would let a write through or change the reported rule.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config, HashSpendEntry } from "../../packages/suite/src/config/types.ts";
import {
  decideHacknet,
  executeHacknet,
  hacknetDecisionLine,
  hacknetStatusSummary,
  observeHacknet,
  type HacknetPort,
} from "../../packages/suite/src/hacknet/index.ts";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns.ts";
import {
  createFakeNs,
  type FakeHacknetNodeState,
} from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures.ts";

const RESERVE = 10_000_000;

function config(overrides: Partial<Config["hacknet"]> = {}): Config {
  const base = structuredClone(DEFAULTS);
  return { ...base, hacknet: { ...base.hacknet, ...overrides } };
}

function setup(
  nodes: FakeHacknetNodeState[],
  options: { mode?: "nodes" | "servers"; money?: number } = {},
) {
  const fixture = loadBn1Fixture("sf4");
  fixture.player.money = options.money ?? 12_000_000;
  const fake = createFakeNs({ fixture });
  fake.mutate.setHacknetMode(options.mode ?? "nodes");
  fake.mutate.setHacknetNodes(nodes);
  return fake;
}

function cycle(
  fake: ReturnType<typeof setup>,
  cfg: Config,
  savingFor: { name: string; price: number } | null = null,
) {
  const obs = observeHacknet(fake.ns, cfg);
  const decision = decideHacknet(obs, cfg, { money: fake.ns.getPlayer().money, savingFor });
  const execution = executeHacknet(decision, fake.ns, cfg);
  return { obs, decision, execution };
}

/** A port that delegates to the fake but overrides some hacknet members. */
function withHacknet(
  fake: ReturnType<typeof setup>,
  overrides: Partial<HacknetPort>,
): Pick<NsPort, "hacknet" | "getPlayer" | "print"> {
  const real = fake.ns.hacknet;
  const hacknet: HacknetPort = {
    numNodes: () => real.numNodes(),
    maxNumNodes: () => real.maxNumNodes(),
    getPurchaseNodeCost: () => real.getPurchaseNodeCost(),
    purchaseNode: () => real.purchaseNode(),
    getNodeStats: (i) => real.getNodeStats(i),
    getLevelUpgradeCost: (i) => real.getLevelUpgradeCost(i),
    getRamUpgradeCost: (i) => real.getRamUpgradeCost(i),
    getCoreUpgradeCost: (i) => real.getCoreUpgradeCost(i),
    getCacheUpgradeCost: (i) => real.getCacheUpgradeCost(i),
    upgradeLevel: (i) => real.upgradeLevel(i),
    upgradeRam: (i) => real.upgradeRam(i),
    upgradeCore: (i) => real.upgradeCore(i),
    upgradeCache: (i) => real.upgradeCache(i),
    numHashes: () => real.numHashes(),
    hashCapacity: () => real.hashCapacity(),
    hashCost: (u, n) => real.hashCost(u, n),
    spendHashes: (u, t, n) => real.spendHashes(u, t, n),
    getHashUpgradeLevel: (u) => real.getHashUpgradeLevel(u),
    ...overrides,
  };
  return {
    hacknet,
    getPlayer: () => fake.ns.getPlayer(),
    print: (...args: unknown[]) => fake.ns.print(...args),
  };
}

describe("executor: buys within reserve and cap, with C3 lines", () => {
  it("scenario 1: buys a first node then upgrades, never below the reserve, one print line each", () => {
    const fake = setup([]);
    const { execution } = cycle(fake, config());
    const writes = fake.inspect().hacknet.writes;
    expect(writes[0]).toMatchObject({ method: "purchaseNode", cost: 1_000 });
    expect(writes.length).toBe(execution.bought.length);
    expect(writes.length).toBeGreaterThan(1);
    const spent = writes.reduce((sum, w) => sum + w.cost, 0);
    expect(spent).toBeLessThanOrEqual(0.25 * (12_000_000 - RESERVE));
    expect(fake.inspect().money).toBeCloseTo(12_000_000 - spent, 3);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(RESERVE);

    const printLogs = fake.inspect().printLogs;
    const buyLines = printLogs.filter((line) => line.startsWith("hacknet: buy"));
    expect(buyLines).toHaveLength(writes.length);
    expect(buyLines[0]).toBe(
      "hacknet: buy node node=0 cost=1e3 payback=0.185h≤4h spent=1e3/cap=5e5 reserve=1e7",
    );
    expect(fake.inspect().tprintLogs.some((line) => line.startsWith("hacknet:"))).toBe(false);
  });

  it("refuses through evaluateSpend when live money fell below the decided money", () => {
    const fake = setup([], { money: 12_000_000 });
    const cfg = config({ maxSpendShare: 1 });
    const obs = observeHacknet(fake.ns, cfg);
    // Decide with stale (higher) money; live money is just above the reserve.
    const decision = decideHacknet(obs, cfg, { money: 12_000_000, savingFor: null });
    fake.mutate.setMoney(RESERVE + 999);
    const execution = executeHacknet(decision, fake.ns, cfg);
    expect(fake.counters.writeCalls).toBe(0);
    expect(execution.stopReason).toMatch(/^reserve: refuse hacknet node node=0/);
    expect(fake.inspect().money).toBe(RESERVE + 999);
  });

  it("caps spend from live money when it dropped after the decision", () => {
    const fake = setup([], { money: 50_000_000 });
    const cfg = config({ maxBuysPerCycle: 1000 });
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 50_000_000, savingFor: null });
    fake.mutate.setMoney(RESERVE + 20_000);
    const execution = executeHacknet(decision, fake.ns, cfg);
    expect(execution.spent).toBeGreaterThan(0);
    expect(execution.spent).toBeLessThanOrEqual(0.25 * 20_000);
    expect(execution.stopReason).toMatch(/^cap: next .*cap=5e3/);
  });

  it("stops on projection drift and never writes the drifted action", () => {
    const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
    const cfg = config({ maxBuysPerCycle: 2 });
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 1e9, savingFor: null });
    expect(decision.actions.map((a) => [a.kind, a.projected])).toEqual([
      ["level", false],
      ["level", true],
    ]);
    // The second (projected) level cost reads back 1.5× the projection.
    const real = fake.ns.hacknet;
    let reads = 0;
    const port = withHacknet(fake, {
      getLevelUpgradeCost: (i) => {
        reads += 1;
        const cost = real.getLevelUpgradeCost(i);
        return reads > 1 ? cost * 1.5 : cost;
      },
    });
    const execution = executeHacknet(decision, port, cfg);
    expect(execution.bought).toHaveLength(1);
    expect(fake.counters.writeCalls).toBe(1);
    expect(execution.stopReason).toMatch(/^projection drift: level node=0 .*>0\.01; stop$/);
    expect(fake.inspect().printLogs.some((line) => /projection drift/.test(line))).toBe(true);
  });

  it("stops without writing when the live cost became Infinity (at max)", () => {
    const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
    const cfg = config({ maxBuysPerCycle: 1 });
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 1e9, savingFor: null });
    expect(decision.actions[0]).toMatchObject({ kind: "level", node: 0 });
    fake.mutate.setHacknetNodes([{ level: 200, ram: 1, cores: 1 }]);
    const execution = executeHacknet(decision, fake.ns, cfg);
    expect(fake.counters.writeCalls).toBe(0);
    expect(execution.stopReason).toMatch(/^hold: level node=0 live cost Infinity/);
  });

  it("logs a failed write with kind, node and cost, and stops the cycle", () => {
    const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
    const cfg = config({ maxBuysPerCycle: 5 });
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 1e9, savingFor: null });
    expect(decision.actions.length).toBeGreaterThan(1);
    let upgradeCalls = 0;
    const port = withHacknet(fake, {
      upgradeLevel: () => {
        upgradeCalls += 1;
        return false;
      },
    });
    const execution = executeHacknet(decision, port, cfg);
    expect(decision.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
    expect(upgradeCalls).toBe(1);
    expect(fake.counters.writeCalls).toBe(0);
    expect(execution.bought).toEqual([]);
    expect(execution.logs.at(-1)).toBe(
      "hacknet: level node=0 cost=500 failed: upgradeLevel returned false",
    );
  });

  it("never writes more than maxBuysPerCycle even if the decision carries more", () => {
    const fake = setup([], { money: 1e12 });
    const obs = observeHacknet(fake.ns, config());
    const decision = decideHacknet(obs, config({ maxBuysPerCycle: 10 }), {
      money: 1e12,
      savingFor: null,
    });
    expect(decision.actions).toHaveLength(10);
    const execution = executeHacknet(decision, fake.ns, config({ maxBuysPerCycle: 4 }));
    expect(fake.counters.writeCalls).toBe(4);
    expect(execution.stopReason).toMatch(/^limit: maxBuysPerCycle=4/);
  });

  it("criterion 3: a pause makes zero buy calls and prints the paused line", () => {
    const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 50_000_000 });
    cycle(fake, config(), { name: "Neurotrophic", price: 5e9 });
    expect(fake.counters.writeCalls).toBe(0);
    expect(fake.inspect().printLogs).toContain("hacknet: paused: saving for Neurotrophic at 5e9");
  });

  it("prints the hold line when nothing pays back", () => {
    const fake = setup(
      Array.from({ length: 40 }, () => ({ level: 200, ram: 64, cores: 16 })),
      {
        money: 1e15,
      },
    );
    cycle(fake, config());
    expect(fake.counters.writeCalls).toBe(0);
    expect(
      fake
        .inspect()
        .printLogs.some((line) => /^hacknet: hold: no candidate with payback ≤ 4h/.test(line)),
    ).toBe(true);
  });
});

describe("hashes (server mode only)", () => {
  function servers(hashes: number, capacity: number, money = 0) {
    const fake = setup([{ level: 100, ram: 64, cores: 8, cache: 1 }], { mode: "servers", money });
    fake.mutate.setHashCapacity(capacity);
    fake.mutate.setHashes(hashes);
    return fake;
  }
  const list = (...entries: HashSpendEntry[]) => config({ hashSpend: entries });

  it("node mode makes zero hash calls across observe, decide and execute", () => {
    const fake = setup([{ level: 5, ram: 2, cores: 1 }]);
    cycle(fake, list({ upgrade: "Improve Studying" }, { upgrade: "Sell for Money" }));
    expect(fake.counters.hashCalls).toBe(0);
    expect(fake.inspect().hacknet.hashSpends).toEqual([]);
  });

  it("sells the smallest count that brings hashes below the threshold", () => {
    const fake = servers(950, 1024);
    cycle(fake, list());
    // 950 − 4n < 921.6 → n = 8.
    expect(fake.inspect().hacknet.hashSpends).toEqual([{ upgrade: "Sell for Money", count: 8 }]);
    expect(fake.inspect().hacknet.hashes).toBe(918);
    expect(fake.inspect().money).toBe(8 * 1_000_000);
    expect(fake.inspect().printLogs).toContain(
      "hacknet: hash sell overflow count=8 threshold=0.9×capacity",
    );
  });

  it("treats exactly the threshold as overflow and just below it as not", () => {
    const at = servers(900, 1000);
    cycle(at, list());
    expect(at.inspect().hacknet.hashSpends).toEqual([{ upgrade: "Sell for Money", count: 1 }]);
    const below = servers(899, 1000);
    cycle(below, list());
    expect(below.inspect().hacknet.hashSpends).toEqual([]);
  });

  it("spends the list in strict order: studying up to maxLevel 3, then Sell for Money", () => {
    const fake = servers(400, 1e6);
    cycle(fake, list({ upgrade: "Improve Studying", maxLevel: 3 }, { upgrade: "Sell for Money" }));
    const spends = fake.inspect().hacknet.hashSpends;
    // v3.0.1 Improve Studying costs 50, 100, 150; 100 hashes remain → 25 sells.
    expect(spends.slice(0, 3)).toEqual(
      Array.from({ length: 3 }, () => ({ upgrade: "Improve Studying", count: 1 })),
    );
    expect(spends.slice(3).every((s) => s.upgrade === "Sell for Money")).toBe(true);
    expect(spends.slice(3)).toHaveLength(25);
    expect(fake.inspect().hacknet.hashUpgradeLevels["Improve Studying"]).toBe(3);
  });

  it("never lets a lower entry jump an unaffordable head", () => {
    const fake = servers(100, 1e6);
    cycle(fake, list({ upgrade: "Exchange for Bladeburner Rank" }, { upgrade: "Sell for Money" }));
    expect(fake.inspect().hacknet.hashSpends).toEqual([]);
    expect(fake.inspect().hacknet.hashes).toBe(100);
  });

  it("skips a capped entry and continues to the next", () => {
    const fake = servers(100, 1e6);
    fake.mutate.setHashUpgradeLevel("Improve Studying", 3);
    cycle(fake, list({ upgrade: "Improve Studying", maxLevel: 3 }, { upgrade: "Sell for Money" }));
    const spends = fake.inspect().hacknet.hashSpends;
    expect(spends).toHaveLength(25);
    expect(spends.every((s) => s.upgrade === "Sell for Money")).toBe(true);
  });

  it("passes the configured target to spendHashes", () => {
    const fake = servers(60, 1e6);
    cycle(fake, list({ upgrade: "Reduce Minimum Security", target: "n00dles", maxLevel: 1 }));
    expect(fake.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);
  });

  it("stops the list for the tick when spendHashes returns false", () => {
    const fake = servers(500, 1e6);
    // 'home' is not a valid target, so the game refunds and returns false.
    cycle(
      fake,
      list({ upgrade: "Reduce Minimum Security", target: "home" }, { upgrade: "Sell for Money" }),
    );
    expect(fake.inspect().hacknet.hashSpends).toEqual([]);
    expect(
      fake
        .inspect()
        .printLogs.some((line) =>
          /^hacknet: hash spend "Reduce Minimum Security" target=home failed: spendHashes returned false/.test(
            line,
          ),
        ),
    ).toBe(true);
  });

  it("caps list spends at maxBuysPerCycle per tick", () => {
    const fake = servers(10_000, 1e6);
    cycle(fake, config({ maxBuysPerCycle: 7, hashSpend: [{ upgrade: "Sell for Money" }] }));
    expect(fake.inspect().hacknet.hashSpends).toHaveLength(7);
  });

  it("cache rule: buys a cache upgrade when capacity can never afford the list head", () => {
    // Bladeburner Rank costs 250 hashes; capacity 64 can never hold it.
    const fake = servers(0, 64, 1e9);
    const cfg = config({
      hashSpend: [{ upgrade: "Exchange for Bladeburner Rank" }],
      // $10m cache valued at one 250-hash head purchase ≈ 0.16h; a new server is 0.178h.
      maxPaybackHours: 0.17,
    });
    const { decision } = cycle(fake, cfg);
    expect(decision.actions.some((a) => a.kind === "cache")).toBe(true);
    expect(fake.inspect().hacknet.writes.some((w) => w.method === "upgradeCache")).toBe(true);
    expect(fake.inspect().hacknet.nodes[0]?.cache).toBe(2);
  });

  it("does not buy cache when the head is affordable within capacity", () => {
    const fake = servers(0, 1e6, 1e9);
    const { decision } = cycle(fake, config({ maxPaybackHours: 0.17 }));
    expect(decision.actions.some((a) => a.kind === "cache")).toBe(false);
  });
});

describe("status and decision line", () => {
  it("summarises the observation and what the executor bought", () => {
    const fake = setup([]);
    const { obs, decision, execution } = cycle(fake, config());
    const status = hacknetStatusSummary(obs, decision, execution);
    const nodesBought = fake.inspect().hacknet.writes.filter((w) => w.method === "purchaseNode");
    expect(status).toMatchObject({
      mode: "nodes",
      count: nodesBought.length,
      boughtThisTick: fake.inspect().hacknet.writes.length,
      lastReason: execution.stopReason,
    });
    expect(hacknetDecisionLine(decision)).toMatch(
      /^hacknet: decision mode=nodes nodes=0\/Infinity buys=\d+/,
    );
  });
});
