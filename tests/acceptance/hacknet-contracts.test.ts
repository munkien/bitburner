/**
 * A4 Hacknet + A5 coding-contract acceptance (red by design until job H6).
 *
 * Generated from `docs/specs/hacknet-contracts-scenarios.md`.
 * Oracles come from the spec (§ 5 presets, § 7 behaviour, § 13 fixtures) and
 * the cited v3.0.1 constants below, not from the implementation.
 *
 * Interface contract (decomposition.md § Interface Contracts): both runners
 * drive the real paths — `runOrchestrator` for Hacknet, `runContractsOnce` for
 * contracts — over the fail-loud fake NS.
 */
import { describe, expect, it } from "vitest";
import { runHacknetScenario } from "../../packages/suite/src/simulation/runHacknetScenario.ts";
import { runContractsScenario } from "../../packages/suite/src/simulation/runContractsScenario.ts";

// Balanced preset (spec § 5).
const RESERVE = 10_000_000;
const MAX_PAYBACK_HOURS = 4;
const SPEND_SHARE = 0.25;
// v3.0.1 Hacknet/data/Constants.ts
const NODE_BASE_COST = 1000;

describe("Scenario 1: early game growth", () => {
  it("buys a first node then upgrades within the 25% cap and never below the $10m reserve", async () => {
    const start = 12_000_000;
    // Balanced preset except maxBuysPerCycle: at the preset's 50 the cycle runs
    // out of buys (≈ $47k) long before the $500k cap. 1000 (the schema maximum)
    // lets this cycle reach the cap the scenario describes.
    const result = await runHacknetScenario({
      mode: "nodes",
      money: start,
      nodes: [],
      ticks: 1,
      hacknet: { maxBuysPerCycle: 1000 },
    });
    const cap = SPEND_SHARE * (start - RESERVE);

    expect(result.buys.length).toBeGreaterThan(1);
    expect(result.buys[0]).toMatchObject({ kind: "node", cost: NODE_BASE_COST });
    const spent = result.buys.reduce((sum, buy) => sum + buy.cost, 0);
    expect(spent).toBeLessThanOrEqual(cap);
    expect(Math.min(...result.moneyTrace)).toBeGreaterThanOrEqual(RESERVE);
    for (const buy of result.buys) {
      expect(buy.paybackHours).toBeLessThanOrEqual(MAX_PAYBACK_HOURS);
    }
    // The cycle stopped because the next cheapest eligible buy would pass the cap.
    expect(result.buys.length).toBeLessThan(1000);
    expect(result.stopReason.startsWith("cap:")).toBe(true);
    const next = /cost=([\d.e+]+)/.exec(result.stopReason);
    expect(spent + Number(next?.[1])).toBeGreaterThan(cap);
    // C3: one print-channel line per buy naming payback, cap and reserve.
    const buyLines = result.printLogs.filter((line) => line.startsWith("hacknet: buy"));
    expect(buyLines).toHaveLength(result.buys.length);
    expect(buyLines[0]).toMatch(/payback=.*≤4h.*cap=.*reserve=/);
    expect(result.printLogs.some((line) => line.startsWith("hacknet: decision"))).toBe(true);
    expect(result.status?.hacknet?.count).toBe(
      result.buys.filter((buy) => buy.kind === "node").length,
    );
  });
});

describe("Scenario 2: payback stops buying", () => {
  it("holds when every upgrade is maxed and a new node pays back too slowly", async () => {
    const result = await runHacknetScenario({
      mode: "nodes",
      money: 1e15,
      nodes: Array.from({ length: 40 }, () => ({ level: 200, ram: 64, cores: 16 })),
      ticks: 1,
    });
    expect(result.buys).toHaveLength(0);
    expect(result.writeCalls).toBe(0);
    expect(
      result.printLogs.some((line) => /hold: no candidate with payback ≤ ?4h/.test(line)),
    ).toBe(true);
  });
});

describe("Scenario 3: saving for an augmentation", () => {
  it("pauses all hacknet buys while the planner is saving, and resumes after", async () => {
    const result = await runHacknetScenario({
      mode: "nodes",
      money: 50_000_000,
      nodes: [{ level: 1, ram: 1, cores: 1 }],
      augmentationSaving: { ticks: 1 },
      ticks: 2,
    });
    const tick1 = result.buys.filter((buy) => buy.tick === 0);
    const tick2 = result.buys.filter((buy) => buy.tick === 1);
    expect(tick1).toHaveLength(0);
    expect(result.printLogs.some((line) => /paused: saving for .+ at \d/.test(line))).toBe(true);
    expect(tick2.length).toBeGreaterThan(0);
  });
});

describe("Scenario 4: Hacknet Servers and hashes", () => {
  it("sells just enough hashes at 90% capacity, then spends by ordered list with caps", async () => {
    const result = await runHacknetScenario({
      mode: "servers",
      money: 0,
      nodes: [{ level: 100, ram: 64, cores: 8, cache: 1 }],
      // 950 ≥ 0.9 × 1024: the first tick must sell for money before anything else.
      hashes: 950,
      hashCapacity: 1024,
      // v3.0.1 HashUpgradesMetadata: Improve Studying costs 50 × (level + 1).
      hashSpend: [{ upgrade: "Improve Studying", maxLevel: 3 }, { upgrade: "Sell for Money" }],
      ticks: 200,
    });
    expect(Math.max(...result.hashTrace)).toBeLessThan(1024);
    expect(result.overflowSpends.length).toBeGreaterThan(0);
    expect(result.overflowSpends[0]?.tick).toBe(0);
    const listOrder = result.listSpends.map((spend) => spend.upgrade);
    expect(listOrder.filter((name) => name === "Improve Studying")).toHaveLength(3);
    // Sell for Money is overflow-only unless explicitly listed as a cash goal;
    // here it is configured explicitly, so it runs only after studying is capped.
    expect(listOrder).toContain("Sell for Money");
    expect(listOrder.indexOf("Sell for Money")).toBeGreaterThan(
      listOrder.lastIndexOf("Improve Studying"),
    );
  });

  it("makes zero hash calls in node mode", async () => {
    const result = await runHacknetScenario({
      mode: "nodes",
      money: 12_000_000,
      nodes: [],
      ticks: 3,
    });
    expect(result.hashCalls).toBe(0);
  });
});

describe("Scenario 5: contracts solved", () => {
  it("solves known contracts on rooted and unrooted hosts in host/filename order", async () => {
    const result = await runContractsScenario({
      contracts: [
        {
          host: "n00dles",
          file: "contract-1.cct",
          type: "Find Largest Prime Factor",
          rooted: true,
        },
        { host: "foodnstuff", file: "contract-2.cct", type: "Spiralize Matrix", rooted: false },
        { host: "cloud-0", file: "contract-3.cct", type: "Square Root", rooted: true },
      ],
      cycles: 1,
    });
    expect(result.attempts.map((attempt) => attempt.host)).toEqual([
      "cloud-0",
      "foodnstuff",
      "n00dles",
    ]);
    expect(result.attempts.every((attempt) => attempt.result !== "")).toBe(true);
    expect(result.contractsFile.lastCycle).toMatchObject({
      scanned: 3,
      attempted: 3,
      solved: 3,
      failed: 0,
    });
    expect(result.printLogs.filter((line) => line.startsWith("contracts: solved"))).toHaveLength(3);
  });
});

describe("Scenario 6: worker launch", () => {
  it("launches contracts/worker.ts once when RAM allows, and logs when it does not", async () => {
    const enough = await runContractsScenario({
      contracts: [],
      homeFreeRam: 64,
      cycles: 2,
      viaMain: true,
    });
    expect(enough.execCalls.filter((call) => call.script === "contracts/worker.ts")).toHaveLength(
      1,
    );

    const short = await runContractsScenario({
      contracts: [],
      homeFreeRam: 1,
      cycles: 1,
      viaMain: true,
    });
    expect(short.execCalls).toHaveLength(0);
    expect(
      short.printLogs.some((line) => /contracts: not launched — need .+ GB, free .+ GB/.test(line)),
    ).toBe(true);
  });
});

describe("Anti-scenarios", () => {
  it("A3: an unknown contract type is never attempted", async () => {
    const result = await runContractsScenario({
      contracts: [{ host: "n00dles", file: "x.cct", type: "Totally New Type", rooted: true }],
      cycles: 2,
    });
    expect(result.attempts).toHaveLength(0);
    expect(result.contractsFile.skipped[0]).toMatchObject({
      file: "x.cct",
      reason: "unknown type Totally New Type",
    });
  });

  it("A4: a wrong answer is never re-attempted", async () => {
    const result = await runContractsScenario({
      contracts: [
        {
          host: "n00dles",
          file: "w.cct",
          type: "Square Root",
          rooted: true,
          forceWrongAnswer: true,
        },
      ],
      cycles: 3,
    });
    expect(result.attempts).toHaveLength(1);
    expect(result.printLogs.some((line) => /WRONG answer/.test(line))).toBe(true);
  });

  it("A2: hacknet ignores the global $1t reserve and uses its own", async () => {
    const result = await runHacknetScenario({
      mode: "nodes",
      money: 12_000_000,
      nodes: [],
      ticks: 1,
    });
    expect(result.buys.length).toBeGreaterThan(0);
  });

  it("A1: reserve holds even when live costs exceed projections", async () => {
    const result = await runHacknetScenario({
      mode: "nodes",
      money: 10_600_000,
      nodes: [{ level: 1, ram: 1, cores: 1 }],
      liveCostInflation: 1.5,
      ticks: 1,
    });
    expect(Math.min(...result.moneyTrace)).toBeGreaterThanOrEqual(RESERVE);
    expect(result.printLogs.some((line) => /projection drift/.test(line))).toBe(true);
  });

  it("A6: hashes never reach capacity even when the list head is unaffordable", async () => {
    const result = await runHacknetScenario({
      mode: "servers",
      money: 0,
      nodes: [{ level: 300, ram: 8192, cores: 128, cache: 1 }],
      hashes: 0,
      // Bladeburner Rank costs 250 per level: the head can never be afforded.
      hashCapacity: 64,
      hashSpend: [{ upgrade: "Exchange for Bladeburner Rank" }],
      ticks: 500,
    });
    expect(Math.max(...result.hashTrace)).toBeLessThan(64);
    // Production between evaluations is never lost to the cap (spec § 7.4 step 1).
    expect(result.hashesWasted).toBe(0);
    expect(result.listSpends).toHaveLength(0);
  });
});
