/**
 * Acceptance tests for milestone 1.
 *
 * Scope, stated honestly: these prove orchestration, safety invariants and restart
 * behaviour against the fixture harness. They do NOT prove a fresh save reaches
 * BitNode completion — that requires the real game and is measured by the run
 * recorder (`.tenet/runs/2026-11-20-bn1-suite/run-recording.md`). The completion
 * chain itself is covered by unit tests in tests/unit/orchestrator-decide.test.ts
 * and tests/unit/orchestrator-loop-watchdog.test.ts (Daedalus gate, Red Pill,
 * world-daemon phases).
 *
 * Not part of `npm test`; run with `npm run test:acceptance`.
 */
import { describe, expect, it } from "vitest";
import { runBn1Simulation } from "../../packages/suite/src/simulation/runBn1Simulation";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

describe("BN1 headless milestone acceptance", () => {
  it("does not claim completion from a fresh save", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"), { maxTicks: 30 });

    expect(result.events).not.toContainEqual(
      expect.objectContaining({ type: "worldDaemonDestroyed" }),
    );
    expect(result.ledger.bitnodes["1"].status).toBe("in_progress");
  });

  it("launches batches that never exceed free RAM", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"), { maxTicks: 60 });

    expect(result.batchStats.batchesLaunched).toBeGreaterThan(0);
    expect(result.batchStats.overBudget).toEqual([]);
    expect(result.batchStats.maxThreadRatioError).toBeLessThan(0.05);
  });

  it("never spends below the configured reserve", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fuzzedBalance"), { maxTicks: 60 });
    const reserve = result.config.spending.reserve;

    for (const purchase of result.purchases) {
      expect(purchase.balanceAfter).toBeGreaterThanOrEqual(reserve);
    }
    expect(result.capViolations).toEqual([]);
  });

  it("resumes after a kill with a new run id and the same BitNode start", async () => {
    const first = await runBn1Simulation(loadBn1Fixture("fresh"), { maxTicks: 20 });
    const second = await runBn1Simulation(loadBn1Fixture("fresh"), {
      resumeFrom: first.ledger,
      maxTicks: 20,
    });

    expect(second.ledger.lastRunId).not.toBe(first.ledger.lastRunId);
    expect(second.ledger.bitnodes["1"].startedAt).toBe(first.ledger.bitnodes["1"].startedAt);
  });

  it("restarts a crashed orchestrator once, then stops after the crash budget", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("crashLoop"), {
      simulateCrashes: 5,
      maxTicks: 12,
    });

    expect(result.watchdog.restarts).toBe(result.config.watchdog.maxCrashes);
    expect(result.status.runState).toBe("failed");
    expect(result.status.warnings.join(" ")).toMatch(/crash budget/i);
  });

  it("fails loudly when the suite calls an unmocked NS API", async () => {
    await expect(
      runBn1Simulation(loadBn1Fixture("fresh"), {
        forceUnmockedCall: "formulas.hacking.hackChance",
        maxTicks: 1,
      }),
    ).rejects.toThrow(/UnmockedNsCall/);
  });
});
