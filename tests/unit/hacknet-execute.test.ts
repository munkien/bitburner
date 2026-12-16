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
  formatHacknetNumber,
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
    // Zero nodes owned: the new-node gain is an estimate (spec § 7.1).
    expect(buyLines[0]).toBe(
      "hacknet: buy node node=0 cost=1e3 payback=0.185h≤4h estimate: true spent=1e3/cap=5e5 reserve=1e7",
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

  it("buys a projected action whose live cost drifts within tolerance", () => {
    const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
    const cfg = config({ maxBuysPerCycle: 2 });
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 1e9, savingFor: null });
    expect(decision.actions.map((a) => a.projected)).toEqual([false, true]);
    const real = fake.ns.hacknet;
    let reads = 0;
    const inflate = (factor: number) =>
      withHacknet(fake, {
        getLevelUpgradeCost: (i) => {
          reads += 1;
          const cost = real.getLevelUpgradeCost(i);
          return reads > 1 ? cost * factor : cost;
        },
      });
    // 0.5% drift ≤ the default 1% tolerance.
    const execution = executeHacknet(decision, inflate(1.005), cfg);
    expect(fake.counters.writeCalls).toBe(2);
    expect(execution.bought.map((b) => b.kind)).toEqual(["level", "level"]);
    expect(execution.logs.some((line) => /projection drift/.test(line))).toBe(false);

    // A 50% drift passes once the tolerance is configured to 0.6.
    const loose = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
    const looseCfg = config({ maxBuysPerCycle: 2, projectionDriftTolerance: 0.6 });
    const looseDecision = decideHacknet(observeHacknet(loose.ns, looseCfg), looseCfg, {
      money: 1e9,
      savingFor: null,
    });
    const looseReal = loose.ns.hacknet;
    let looseReads = 0;
    const loosePort = withHacknet(loose, {
      getLevelUpgradeCost: (i) => {
        looseReads += 1;
        const cost = looseReal.getLevelUpgradeCost(i);
        return looseReads > 1 ? cost * 1.5 : cost;
      },
    });
    const looseExecution = executeHacknet(looseDecision, loosePort, looseCfg);
    expect(loose.counters.writeCalls).toBe(2);
    expect(looseExecution.bought).toHaveLength(2);
  });

  it("stops with zero writes when purchaseNode returns -1 and attempts nothing after it", () => {
    const fake = setup([]);
    const cfg = config();
    const decision = decideHacknet(observeHacknet(fake.ns, cfg), cfg, {
      money: 12_000_000,
      savingFor: null,
    });
    expect(decision.actions.length).toBeGreaterThan(1);
    const calls: string[] = [];
    const port = withHacknet(fake, {
      purchaseNode: () => {
        calls.push("purchaseNode");
        return -1;
      },
      upgradeLevel: () => {
        calls.push("upgradeLevel");
        return true;
      },
      getLevelUpgradeCost: () => {
        calls.push("getLevelUpgradeCost");
        return 500;
      },
    });
    const execution = executeHacknet(decision, port, cfg);
    expect(calls).toEqual(["purchaseNode"]);
    expect(fake.counters.writeCalls).toBe(0);
    expect(execution.bought).toEqual([]);
    expect(execution.logs.at(-1)).toBe(
      "hacknet: node node=0 cost=1e3 failed: purchaseNode returned -1",
    );
    expect(fake.inspect().printLogs.at(-1)).toBe(execution.logs.at(-1));
  });

  it("catches a throwing upgrade write, logs its message and stops the cycle", () => {
    const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
    const cfg = config({ maxBuysPerCycle: 5 });
    const decision = decideHacknet(observeHacknet(fake.ns, cfg), cfg, {
      money: 1e9,
      savingFor: null,
    });
    expect(decision.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
    expect(decision.actions.length).toBeGreaterThan(1);
    let writes = 0;
    const port = withHacknet(fake, {
      upgradeLevel: () => {
        writes += 1;
        throw new Error("boom");
      },
      upgradeRam: () => {
        writes += 1;
        return true;
      },
      upgradeCore: () => {
        writes += 1;
        return true;
      },
      purchaseNode: () => {
        writes += 1;
        return 1;
      },
    });
    let execution: ReturnType<typeof executeHacknet> | undefined;
    expect(() => {
      execution = executeHacknet(decision, port, cfg);
    }).not.toThrow();
    expect(writes).toBe(1);
    expect(execution?.bought).toEqual([]);
    expect(execution?.logs.at(-1)).toBe("hacknet: level node=0 cost=500 failed: boom");
  });

  it("stops without writing when the live cost re-read throws", () => {
    const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
    const cfg = config({ maxBuysPerCycle: 5 });
    const decision = decideHacknet(observeHacknet(fake.ns, cfg), cfg, {
      money: 1e9,
      savingFor: null,
    });
    expect(decision.actions[0]).toMatchObject({ kind: "level", node: 0, cost: 500 });
    const port = withHacknet(fake, {
      getLevelUpgradeCost: () => {
        throw new Error("cost read boom");
      },
    });
    const execution = executeHacknet(decision, port, cfg);
    expect(fake.counters.writeCalls).toBe(0);
    expect(execution.bought).toEqual([]);
    expect(execution.stopReason).toBe("level node=0 cost=500 failed: cost read boom");
    expect(fake.inspect().printLogs.at(-1)).toBe(
      "hacknet: level node=0 cost=500 failed: cost read boom",
    );
  });

  it.each([
    [
      "getNodeStats",
      {
        getNodeStats: () => {
          throw new Error("stats boom");
        },
      },
      "stats boom",
    ],
    [
      "numNodes",
      {
        numNodes: () => {
          throw new Error("count boom");
        },
      },
      "count boom",
    ],
  ] as const)(
    "an unreadable namespace (%s throws) holds with zero writes and a reason line",
    (_name, overrides, message) => {
      const fake = setup([{ level: 1, ram: 1, cores: 1 }], { money: 1e9 });
      const cfg = config();
      const port = withHacknet(fake, overrides as Partial<HacknetPort>);
      const obs = observeHacknet(port, cfg);
      expect(obs.unavailable).toBe(`hacknet read failed: ${message}`);
      const decision = decideHacknet(obs, cfg, { money: 1e9, savingFor: null });
      executeHacknet(decision, port, cfg);
      expect(fake.counters.writeCalls).toBe(0);
      expect(fake.inspect().printLogs).toContain(
        `hacknet: hold: hacknet unavailable (hacknet read failed: ${message})`,
      );
    },
  );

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

  it("criterion 3 (server mode): a paused cycle still sells overflow hashes but buys nothing", () => {
    const fake = servers(950, 1024, 50_000_000);
    cycle(fake, list(), { name: "Neurotrophic", price: 5e9 });
    expect(fake.inspect().hacknet.hashSpends).toEqual([{ upgrade: "Sell for Money", count: 8 }]);
    expect(fake.inspect().hacknet.hashes).toBe(918);
    expect(fake.inspect().money).toBe(50_000_000 + 8 * 1_000_000);
    expect(fake.counters.writeCalls).toBe(0);
    expect(fake.inspect().printLogs).toContain("hacknet: paused: saving for Neurotrophic at 5e9");
    expect(fake.inspect().printLogs).toContain(
      "hacknet: hash sell overflow count=8 threshold=0.9×capacity",
    );
  });

  it.each([
    ["returns false", (): boolean => false, "spendHashes returned false"],
    [
      "throws",
      (): boolean => {
        throw new Error("sell boom");
      },
      "sell boom",
    ],
  ] as const)("logs an overflow sell that %s and does not crash", (_label, spend, detail) => {
    const fake = servers(950, 1024);
    const cfg = list();
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 0, savingFor: null });
    let calls = 0;
    const port = withHacknet(fake, {
      spendHashes: () => {
        calls += 1;
        return spend();
      },
    });
    const execution = executeHacknet(decision, port, cfg);
    expect(calls).toBe(1);
    expect(execution.hashSpends).toEqual([]);
    expect(fake.inspect().hacknet.hashes).toBe(950);
    expect(execution.logs).toContain(`hacknet: hash overflow sell count=8 failed: ${detail}`);
  });

  it("reports a throwing list spend once and falls through to the next eligible entry", () => {
    const fake = servers(300, 1e6);
    const cfg = list(
      { upgrade: "Improve Studying", maxLevel: 1 },
      { upgrade: "Generate Coding Contract" },
    );
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 0, savingFor: null });
    const real = fake.ns.hacknet;
    const attempted: string[] = [];
    const port = withHacknet(fake, {
      spendHashes: (upgrade, target, count) => {
        attempted.push(upgrade);
        if (upgrade === "Improve Studying") {
          throw new Error("list boom");
        }
        return real.spendHashes(upgrade, target, count);
      },
    });
    const execution = executeHacknet(decision, port, cfg);
    expect(attempted[0]).toBe("Improve Studying");
    expect(new Set(attempted.slice(1))).toEqual(new Set(["Generate Coding Contract"]));
    const failureLines = execution.logs.filter((line) =>
      line.includes('hash spend "Improve Studying"'),
    );
    expect(failureLines).toEqual([
      'hacknet: hash spend "Improve Studying" failed: list boom; skipping to lower-priority entries',
    ]);
    expect(execution.hashSpends.every((spend) => spend.upgrade === "Generate Coding Contract")).toBe(
      true,
    );
    expect(execution.hashSpends).toHaveLength(4);
    expect(fake.inspect().hacknet.hashSpends.every((s) => s.upgrade === "Generate Coding Contract")).toBe(
      true,
    );
    expect(fake.inspect().hacknet.hashSpends).toHaveLength(4);
  });

  it("treats exactly the threshold as overflow and just below it as not", () => {
    const at = servers(900, 1000);
    cycle(at, list());
    expect(at.inspect().hacknet.hashSpends).toEqual([{ upgrade: "Sell for Money", count: 1 }]);
    const below = servers(899, 1000);
    cycle(below, list());
    expect(below.inspect().hacknet.hashSpends).toEqual([]);
  });

  it("spends the list in strict order: studying up to maxLevel 3, then the next upgrade", () => {
    const fake = servers(400, 1e6);
    cycle(
      fake,
      list({ upgrade: "Improve Studying", maxLevel: 3 }, { upgrade: "Improve Gym Training" }),
    );
    const spends = fake.inspect().hacknet.hashSpends;
    // v3.0.1 Improve Studying costs 50, 100, 150; 100 hashes remain → one Gym level (50).
    expect(spends.slice(0, 3)).toEqual(
      Array.from({ length: 3 }, () => ({ upgrade: "Improve Studying", count: 1 })),
    );
    expect(spends.slice(3)).toEqual([{ upgrade: "Improve Gym Training", count: 1 }]);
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
    cycle(
      fake,
      list({ upgrade: "Improve Studying", maxLevel: 3 }, { upgrade: "Generate Coding Contract" }),
    );
    const spends = fake.inspect().hacknet.hashSpends;
    // Generate Coding Contract costs 25 then 50; 100 hashes funds both.
    expect(spends).toEqual([
      { upgrade: "Generate Coding Contract", count: 1 },
      { upgrade: "Generate Coding Contract", count: 1 },
    ]);
  });

  it("passes the configured target to spendHashes", () => {
    const fake = servers(60, 1e6);
    cycle(fake, list({ upgrade: "Reduce Minimum Security", target: "n00dles", maxLevel: 1 }));
    expect(fake.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);
  });

  it("reports a refused list entry once and continues to lower-priority entries", () => {
    const fake = servers(500, 1e6);
    // 'home' is not a valid target, so the game refunds and returns false.
    const cfg = config({
      maxBuysPerCycle: 4,
      hashSpend: [
        { upgrade: "Reduce Minimum Security", target: "home" },
        { upgrade: "Generate Coding Contract" },
      ],
    });
    cycle(fake, cfg);
    expect(fake.inspect().hacknet.hashSpends).toHaveLength(3);
    expect(
      fake.inspect().hacknet.hashSpends.every((spend) => spend.upgrade === "Generate Coding Contract"),
    ).toBe(true);
    const printLogs = fake.inspect().printLogs;
    expect(
      printLogs.filter((line) =>
        line.startsWith(
          'hacknet: hash spend "Reduce Minimum Security" target=home failed: spendHashes returned false; skipping to lower-priority entries',
        ),
      ),
    ).toHaveLength(1);
    expect(
      printLogs.some((line) =>
        line.startsWith('hacknet: hash spend list "Generate Coding Contract" count=3'),
      ),
    ).toBe(true);
  });

  it("fallback skips a capped entry and reports a level-read failure once", () => {
    const fake = servers(1_000, 1e6);
    fake.mutate.setHashUpgradeLevel("Improve Studying", 1);
    const cfg = config({
      maxBuysPerCycle: 4,
      hashSpend: [
        { upgrade: "Reduce Minimum Security", target: "home" },
        { upgrade: "Improve Studying", maxLevel: 1 },
        { upgrade: "Improve Gym Training" },
        { upgrade: "Generate Coding Contract" },
      ],
    });
    const obs = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(obs, cfg, { money: 0, savingFor: null });
    const real = fake.ns.hacknet;
    const attempted: string[] = [];
    const port = withHacknet(fake, {
      spendHashes: (upgrade, target, count) => {
        attempted.push(upgrade);
        if (upgrade === "Reduce Minimum Security") {
          return false;
        }
        return real.spendHashes(upgrade, target, count);
      },
      getHashUpgradeLevel: (upgrade) => {
        if (upgrade === "Improve Gym Training") {
          throw new Error("level boom");
        }
        return real.getHashUpgradeLevel(upgrade);
      },
    });
    const execution = executeHacknet(decision, port, cfg);
    expect(attempted).not.toContain("Improve Studying");
    expect(attempted).not.toContain("Improve Gym Training");
    expect(new Set(attempted.slice(1))).toEqual(new Set(["Generate Coding Contract"]));
    expect(execution.hashSpends).toHaveLength(3);
    expect(
      execution.logs.filter((line) =>
        line.startsWith(
          'hacknet: hash spend "Improve Gym Training" unavailable: level boom; skipping to lower-priority entries',
        ),
      ),
    ).toHaveLength(1);
    expect(
      execution.logs.some((line) =>
        line.startsWith('hacknet: hash spend list "Generate Coding Contract" count=3'),
      ),
    ).toBe(true);
  });

  it("fallback stops the list when the new head is unaffordable", () => {
    const fake = servers(100, 1e6);
    const cfg = config({
      hashSpend: [
        { upgrade: "Reduce Minimum Security", target: "home" },
        { upgrade: "Exchange for Bladeburner SP" },
        { upgrade: "Generate Coding Contract" },
      ],
    });
    cycle(fake, cfg);
    expect(fake.inspect().hacknet.hashSpends).toEqual([]);
    expect(
      fake
        .inspect()
        .printLogs.filter((line) =>
          line.startsWith(
            'hacknet: hash spend "Reduce Minimum Security" target=home failed: spendHashes returned false; skipping to lower-priority entries',
          ),
        ),
    ).toHaveLength(1);
    expect(
      fake
        .inspect()
        .printLogs.some((line) => line.includes('hash spend list "Generate Coding Contract"')),
    ).toBe(false);
  });

  it("spends Sell for Money from the list only when explicitly configured as a cash goal", () => {
    const fake = servers(500, 1e6);
    const cfg = config({ maxBuysPerCycle: 2, hashSpend: [{ upgrade: "Sell for Money" }] });
    cycle(fake, cfg);
    expect(fake.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Sell for Money", count: 1 },
      { upgrade: "Sell for Money", count: 1 },
    ]);
    expect(fake.inspect().money).toBe(2_000_000);
  });

  it("caps list spends at maxBuysPerCycle per tick", () => {
    const fake = servers(10_000, 1e6);
    cycle(
      fake,
      config({ maxBuysPerCycle: 7, hashSpend: [{ upgrade: "Generate Coding Contract" }] }),
    );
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
    const spend = decision.actions.reduce((sum, a) => sum + a.cost, 0);
    expect(hacknetDecisionLine(decision)).toBe(
      `hacknet: decision mode=nodes nodes=0/Infinity buys=${decision.actions.length} ` +
        `spend=${formatHacknetNumber(spend)} hashSpends=0 ` +
        `estimate: true (new-node gain from formula × hacknet money mult; no node to measure) — ` +
        decision.stopReason,
    );
    expect(decision.stopReason).toMatch(
      /^limit: maxBuysPerCycle=50 reached spent=\S+\/cap=5e5 reserve=1e7$/,
    );
  });

  it("server mode: production is the sum over nodes, with hashes, capacity and max=20", () => {
    const fake = setup(
      [
        { level: 100, ram: 64, cores: 8, cache: 1 },
        { level: 10, ram: 4, cores: 2, cache: 1, ramUsed: 1 },
      ],
      { mode: "servers" },
    );
    fake.mutate.setHashCapacity(512);
    fake.mutate.setHashes(123);
    const cfg = config();
    const obs = observeHacknet(fake.ns, cfg);
    const status = hacknetStatusSummary(obs);
    // v3.0.1 HacknetServers.ts calculateHashGainRate: 0.001 × L × 1.07^log2(R) × (1 + (C−1)/5) × (1 − used/R) × mult.
    const rate = (l: number, r: number, c: number, used: number) =>
      0.001 * l * Math.pow(1.07, Math.log2(r)) * (1 + (c - 1) / 5) * (1 - used / r);
    const expected = (rate(100, 64, 8, 0) + rate(10, 4, 2, 1)) * obs.moneyMultiplier;
    expect(status.productionPerSec).toBeCloseTo(expected, 12);
    expect(status.productionPerSec).toBeGreaterThan(rate(100, 64, 8, 0) * obs.moneyMultiplier);
    expect(status).toMatchObject({
      mode: "servers",
      count: 2,
      max: 20,
      hashes: 123,
      hashCapacity: 512,
      boughtThisTick: 0,
      lastReason: "not evaluated",
    });
  });
});
