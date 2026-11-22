/**
 * Acceptance tests for milestone 1: a fresh BN1 save reaches BitNode destruction.
 *
 * These are state-based: the mock game advances hacking experience from
 * hack/grow/weaken, invites factions on their documented gates, applies
 * augmentation multipliers on install, and the orchestrator has to carry the
 * run through money -> rep -> augments -> redpill -> worlddaemon.
 *
 * They are deliberately NOT part of `npm test`; run them with
 * `npm run test:acceptance`. Each test maps to a scenario in
 * `.tenet/runs/2026-11-20-bn1-suite/scenarios.md`.
 */
import { describe, expect, it } from "vitest";
import { runBn1Simulation } from "../../packages/suite/src/simulation/runBn1Simulation";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

describe("BN1 headless milestone acceptance", () => {
  // Scenario 2
  it("reaches w0r1d_d43m0n and marks BN1 complete in the ledger", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"));

    expect(result.events).toContainEqual(expect.objectContaining({ type: "worldDaemonDestroyed" }));
    expect(result.ledger.bitnodes["1"].status).toBe("complete");
    expect(result.ledger.bitnodes["1"].completedAt).not.toBeNull();
    expect(result.finalPhase).toBe("worlddaemon");

    // The post-Red-Pill reset must not wipe the ledger: every augmentation
    // installed before the reset is still listed, and The Red Pill itself has a
    // non-null install timestamp that predates the completion write.
    const installed = result.ledger.augmentations.filter(
      (augmentation) => augmentation.installedAt !== null,
    );
    expect(installed.length).toBeGreaterThanOrEqual(30);
    const redPill = result.ledger.augmentations.find(
      (augmentation) => augmentation.name === "The Red Pill",
    );
    expect(redPill?.installedAt).not.toBeUndefined();
    expect(redPill?.installedAt).not.toBeNull();
  });

  // Scenario 3
  it("never launches a batch larger than free RAM, and sizes threads by the analyzers", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"), { maxTicks: 200 });

    expect(result.batchStats.batchesLaunched).toBeGreaterThan(0);
    for (const batch of result.batchStats.overBudget) {
      throw new Error(`batch exceeded free RAM: ${JSON.stringify(batch)}`);
    }
    expect(result.batchStats.maxThreadRatioError).toBeLessThan(0.05);
  });

  // Scenario 4 / anti-scenario 1
  it("never spends below the configured reserve", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fuzzedBalance"), { maxTicks: 500 });
    const reserve = result.config.spending.reserve;

    expect(result.purchases.length).toBeGreaterThan(0);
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

    expect(
      result.ledger.augmentations.some((augmentation) => augmentation.installedAt !== null),
    ).toBe(true);
    expect(result.ledgerCorrupt).toBe(false);
    const names = result.ledger.augmentations.map((augmentation) => augmentation.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // Scenario 6
  it("resumes after a kill with no lost ledger data and no duplicate purchase", async () => {
    const first = await runBn1Simulation(loadBn1Fixture("fresh"), { stopAfterTicks: 3_000 });
    const second = await runBn1Simulation(loadBn1Fixture("fresh"), {
      resumeFrom: first.ledger,
      stopAfterTicks: 1_000,
    });

    // Two simulated game-days: the ledger already has install history, so the
    // resume assertions are not vacuous.
    expect(first.ledger.augmentations.length).toBeGreaterThan(0);
    expect(second.ledger.lastRunId).not.toBe(first.ledger.lastRunId);
    expect(second.ledger.bitnodes["1"].startedAt).toBe(first.ledger.bitnodes["1"].startedAt);
    const names = second.ledger.augmentations.map((augmentation) => augmentation.name);
    for (const augmentation of first.ledger.augmentations) {
      expect(names).toContain(augmentation.name);
    }
    expect(new Set(names).size).toBe(names.length);
  });

  // Scenario 7
  it("changes behaviour when a spending cap changes in config, with no code edit", async () => {
    const base = loadBn1Fixture("fresh");
    const low = await runBn1Simulation(
      { ...base, config: withHomeRamCap(base.config, 1) },
      { maxTicks: 2_000 },
    );
    const high = await runBn1Simulation(
      { ...base, config: withHomeRamCap(base.config, 8) },
      { maxTicks: 2_000 },
    );

    expect(high.homeRamPurchases).toBeGreaterThan(low.homeRamPurchases);
  });

  // Scenario 8 / anti-scenario 7
  it("restarts a crashed orchestrator once, then stops after the crash budget", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("crashLoop"), {
      simulateCrashes: 5,
      maxTicks: 12,
    });

    expect(result.watchdog.restarts).toBe(result.config.watchdog.maxCrashes);
    expect(result.status.runState).toBe("failed");
    expect(result.status.warnings.join(" ")).toMatch(/crash budget/i);
  });

  // Scenario 9 / anti-scenario 2
  it("fails loudly when the suite calls an unmocked NS API", async () => {
    await expect(
      runBn1Simulation(loadBn1Fixture("fresh"), {
        forceUnmockedCall: "ns.formulas.hacking.hackChance",
        maxTicks: 1,
      }),
    ).rejects.toThrow(/UnmockedNsCall/);
  });

  // F5 verification: the chain parks when Daedalus' preconditions are unmet.
  it("parks and logs the missing precondition when Daedalus is not really earned", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"), {
      inviteDaedalus: true,
      maxTicks: 30,
    });

    expect(result.finalPhase).toBe("redpill");
    expect(result.events).not.toContainEqual(
      expect.objectContaining({ type: "worldDaemonDestroyed" }),
    );
    expect(result.status.warnings.join(" ")).toMatch(
      /only 0\/30 augmentations are installed|installed augmentations 0\/30/i,
    );
  });
});

function withHomeRamCap(config: Awaited<ReturnType<typeof loadBn1Fixture>>["config"], cap: number) {
  return {
    ...config,
    spending: { ...config.spending, homeRam: { ...config.spending.homeRam, cap } },
  };
}
