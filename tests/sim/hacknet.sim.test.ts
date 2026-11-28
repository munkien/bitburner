/**
 * H3 simulations (spec § 9 criteria 4 and 10, § 14.6).
 *
 * - BN1: the `sf4` fixture with the balanced Hacknet preset runs the whole
 *   production loop (economy + Hacknet) for the 3000-tick budget the BN1
 *   acceptance uses. It must buy at least one node, and no Hacknet write may
 *   ever leave money below `hacknet.reserve`.
 * - 24 h server mode: one day of game time through `runOrchestrator` with the
 *   fake's own hash production. No hash is ever lost to the capacity cap, the
 *   ordered list keeps strict priority with its `maxLevel` cap, and node mode
 *   never touches a hash API.
 */
import { describe, expect, it } from "vitest";
import { applyPreset } from "../../packages/config-schema/src/presets";
import type { Config } from "../../packages/suite/src/config/types";
import { runBn1Simulation } from "../../packages/suite/src/simulation/runBn1Simulation";
import { runHacknetScenario } from "../../packages/suite/src/simulation/runHacknetScenario";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** One day at the `main.ts` loop delay (1 s per tick). */
const DAY_SECOND_TICKS = DAY_MS / 1_000;
/** One day at a coarse minute step (enough where only call counts matter). */
const DAY_MINUTE_TICKS = DAY_MS / MINUTE_MS;

describe("hacknet BN1 simulation (sim)", () => {
  it("sf4 with the balanced preset buys at least one node and never breaches the hacknet reserve", async () => {
    const fixture = loadBn1Fixture("sf4");
    const balanced = applyPreset(fixture.config, "balanced") as unknown as Config;
    expect(fixture.config.hacknet).toEqual(balanced.hacknet);

    const started = Date.now();
    const result = await runBn1Simulation(fixture, { maxTicks: 3_000 });
    const state = result.session.fake.inspect();

    expect(Date.now() - started).toBeLessThan(120_000);
    expect(state.hacknet.writes.filter((write) => write.method === "purchaseNode").length).toBe(
      state.hacknet.nodes.length,
    );
    expect(state.hacknet.nodes.length).toBeGreaterThanOrEqual(1);
    for (const write of state.hacknet.writes) {
      expect(write.balanceAfter).toBeGreaterThanOrEqual(fixture.config.hacknet.reserve);
    }
    expect(state.printLogs.some((line) => line.startsWith("hacknet: decision"))).toBe(true);
    expect(result.status.hacknet).toMatchObject({ mode: "nodes", max: null });
  }, 120_000);

  it("sf4 with the balanced preset and a $20m money overlay buys from the first tick (not paused)", async () => {
    // Spec § 4.2 amendment + § 14.6 money overlay. sf4 offers a rep-ready
    // Neurotrainer I at $4m; $20m covers that price, so only the $1t global
    // reserve holds the planner back, and that must not pause Hacknet.
    const fixture = loadBn1Fixture("sf4");
    fixture.player.money = 20_000_000;
    const opening = 5;

    const result = await runBn1Simulation(fixture, { maxTicks: opening });
    const state = result.session.fake.inspect();
    const decisions = state.printLogs.filter((line) => line.startsWith("hacknet: decision"));

    expect(decisions).toHaveLength(opening);
    expect(decisions.filter((line) => line.includes("paused: saving for"))).toEqual([]);
    expect(decisions[0]).toMatch(/ buys=[1-9]\d* /);
    expect(state.hacknet.nodes.length).toBeGreaterThanOrEqual(1);
    for (const write of state.hacknet.writes) {
      expect(write.balanceAfter).toBeGreaterThanOrEqual(fixture.config.hacknet.reserve);
    }
  }, 120_000);
});

describe("hacknet 24 h server-mode simulation (sim)", () => {
  it("never loses a hash to capacity at the 1 s loop and keeps strict list priority with caps", async () => {
    const result = await runHacknetScenario({
      mode: "servers",
      money: 0,
      nodes: Array.from({ length: 4 }, () => ({ level: 100, ram: 64, cores: 8, cache: 3 })),
      hashSpend: [
        { upgrade: "Improve Studying", maxLevel: 2 },
        // Cost 25 × (level + 1): affordable early, then outgrows production, so
        // the overflow guard has to take over.
        { upgrade: "Generate Coding Contract" },
      ],
      ticks: DAY_SECOND_TICKS,
    });

    expect(result.hashesWasted).toBe(0);
    expect(result.hashTrace.length).toBeGreaterThanOrEqual(DAY_SECOND_TICKS);
    // Natural capacity of four cache-3 servers is 4 × 32 × 2^3 = 1024, and cache
    // only ever grows it, so the trace must stay below the starting capacity cap.
    expect(Math.max(...result.hashTrace)).toBeLessThan(1024);

    const order = result.listSpends.map((spend) => spend.upgrade);
    expect(order.filter((name) => name === "Improve Studying")).toHaveLength(2);
    expect(order.indexOf("Generate Coding Contract")).toBeGreaterThan(
      order.lastIndexOf("Improve Studying"),
    );
    expect(result.overflowSpends.length).toBeGreaterThan(0);
    expect(result.buys.length).toBeGreaterThan(0);
    expect(result.status?.hacknet).toMatchObject({
      mode: "servers",
      count: 4 + nodesBought(result),
    });
  }, 120_000);

  it("node mode makes zero hash calls over a full day", async () => {
    const result = await runHacknetScenario({
      mode: "nodes",
      money: 12_000_000,
      nodes: [{ level: 1, ram: 1, cores: 1 }],
      ticks: DAY_MINUTE_TICKS,
      tickMs: MINUTE_MS,
    });

    expect(result.writeCalls).toBeGreaterThan(0);
    expect(result.hashCalls).toBe(0);
    expect(result.hashSpends).toEqual([]);
  }, 120_000);
});

function nodesBought(result: { buys: readonly { kind: string }[] }): number {
  return result.buys.filter((buy) => buy.kind === "node").length;
}
