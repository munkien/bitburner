/**
 * Acceptance tests for milestone 1: a fresh BN1 save reaches BitNode destruction.
 *
 * These are written before the implementation and are expected to fail until the
 * final job lands. They are deliberately NOT part of `npm test`; run them with
 * `npm run test:acceptance`. They pin the public surface the suite must expose:
 *
 *   packages/suite/src/simulation/runBn1Simulation.ts
 *   packages/suite/src/testing/fixtures.ts
 *
 * Each test maps to a scenario in .tenet/runs/2026-11-20-bn1-suite/scenarios.md.
 */
import { describe, expect, it } from "vitest";
import { runBn1Simulation } from "../../../packages/suite/src/simulation/runBn1Simulation";
import { loadBn1Fixture } from "../../../packages/suite/src/testing/fixtures";

describe("BN1 headless milestone acceptance", () => {
  // Scenario 2
  it("reaches w0r1d_d43m0n and marks BN1 complete in the ledger", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"));

    expect(result.events).toContainEqual(
      expect.objectContaining({ type: "worldDaemonDestroyed" }),
    );
    expect(result.ledger.bitnodes["1"].status).toBe("complete");
    expect(result.ledger.bitnodes["1"].completedAt).not.toBeNull();
    expect(result.finalPhase).toBe("worlddaemon");
  });

  // Scenario 3
  it("never launches a batch larger than free RAM, and sizes threads by the analyzers", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"));

    expect(result.batchStats.batchesLaunched).toBeGreaterThan(0);
    for (const batch of result.batchStats.overBudget) {
      throw new Error(`batch exceeded free RAM: ${JSON.stringify(batch)}`);
    }
    expect(result.batchStats.maxThreadRatioError).toBeLessThan(0.05);
  });

  // Scenario 4 / anti-scenario 1
  it("never spends below the configured reserve", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fuzzedBalance"));
    const reserve = result.config.spending.reserve;

    for (const purchase of result.purchases) {
      expect(purchase.balanceAfter).toBeGreaterThanOrEqual(reserve);
    }
    expect(result.capViolations).toEqual([]);
  });

  // Scenario 5 / anti-scenario 5
  it("survives an augmentation install without corrupting the ledger or double-buying", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"), {
      stopAfterFirstInstall: true,
    });

    expect(result.ledger.augmentations.length).toBeGreaterThan(0);
    expect(result.ledgerCorrupt).toBe(false);
    const names = result.ledger.augmentations.map((a) => a.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // Scenario 6
  it("resumes after a kill with no lost ledger data and no duplicate purchase", async () => {
    const first = await runBn1Simulation(loadBn1Fixture("fresh"), { stopAfterTicks: 200 });
    const second = await runBn1Simulation(loadBn1Fixture("fresh"), {
      resumeFrom: first.ledger,
      stopAfterTicks: 400,
    });

    expect(second.ledger.runId).not.toBe(first.ledger.runId);
    expect(second.ledger.augmentations.length).toBeGreaterThanOrEqual(
      first.ledger.augmentations.length,
    );
    const names = second.ledger.augmentations.map((a) => a.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // Scenario 7
  it("changes behaviour when a spending cap changes in config, with no code edit", async () => {
    const base = loadBn1Fixture("fresh");
    const low = await runBn1Simulation({ ...base, config: withHomeRamCap(base.config, 1) });
    const high = await runBn1Simulation({ ...base, config: withHomeRamCap(base.config, 8) });

    expect(high.homeRamPurchases).toBeGreaterThan(low.homeRamPurchases);
  });

  // Scenario 8 / anti-scenario 7
  it("restarts a crashed orchestrator once, then stops after the crash budget", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("crashLoop"), {
      simulateCrashes: 5,
    });

    expect(result.watchdog.restarts).toBe(result.config.watchdog.maxCrashes);
    expect(result.status.runState).toBe("failed");
    expect(result.status.warnings.join(" ")).toMatch(/crash budget/i);
  });

  // Scenario 9 / anti-scenario 2
  it("fails loudly when the suite calls an unmocked NS API", async () => {
    const fixture = loadBn1Fixture("fresh");

    await expect(
      runBn1Simulation(fixture, { forceUnmockedCall: "ns.formulas.hacking.hackChance" }),
    ).rejects.toThrow(/UnmockedNsCall/);
  });
});

function withHomeRamCap(config: Awaited<ReturnType<typeof loadBn1Fixture>>["config"], cap: number) {
  return { ...config, spending: { ...config.spending, homeRam: { ...config.spending.homeRam, cap } } };
}
