/**
 * Acceptance tests for milestone 1, in two fixtures:
 *
 * - `fresh`: a real BN1 save with no Source-File 4. The singularity API is
 *   gated, so the suite can only run the hacking economy; it must progress
 *   honestly and then park with an explicit singularity-locked reason instead
 *   of claiming a completion it cannot produce.
 * - `sf4`: Source-File 4 unlocks the singularity API, so the production
 *   controller/worker path can run the whole chain through
 *   `singularity.destroyW0r1dD43m0n`.
 *
 * These are state-based and deliberately NOT part of `npm test`; run them with
 * `npm run test:acceptance`. Each test maps to a scenario in
 * `docs/specs/bn1-suite-scenarios.md`.
 */
import { describe, expect, it } from "vitest";
import { runBn1Simulation } from "../../packages/suite/src/simulation/runBn1Simulation";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

describe("BN1 headless milestone acceptance", () => {
  // Scenario 2a / criterion 4a
  it("fresh save (no Source-File 4) runs the economy-only path to the first world-daemon state and stays honest", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("fresh"), { maxTicks: 3_000 });

    // The run earns and enters the world-daemon decision chain instead of
    // parking in the money phase forever.
    expect(result.batchStats.batchesLaunched).toBeGreaterThan(0);
    expect(result.status.hackingLevel).toBeGreaterThan(1);
    expect(result.purchases.length).toBeGreaterThan(0);
    expect(result.finalPhase).toBe("worlddaemon");
    expect(result.status.nextGoal).toMatch(/hacking 3000|w0r1d_d43m0n|scan path/i);
    expect(result.parked).toBe(false);

    // The locked path says why completion is manual instead of guessing.
    expect(result.status.warnings.join(" ")).toMatch(/Source-File 4/i);
    expect(result.status.warnings.join(" ")).toMatch(/manual|singularity locked/i);

    // No fabricated completion: no event, no ledger write, no game effect.
    expect(result.events).not.toContainEqual(
      expect.objectContaining({ type: "worldDaemonDestroyed" }),
    );
    expect(result.ledger.bitnodes["1"].status).toBe("in_progress");
    expect(result.ledger.bitnodes["1"].completedAt).toBeNull();
    expect(result.gameBoundary.bitNodeFinished).toBe(false);
    expect(result.gameBoundary.worldDaemonBackdoorInstalled).toBe(false);
    expect(result.singularityDestroyCalls).toBe(0);
  });

  // Scenario 2b / criterion 4b
  it("Source-File 4 run completes through the singularity destruction", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("sf4"));

    expect(result.events).toContainEqual(expect.objectContaining({ type: "worldDaemonDestroyed" }));
    expect(result.ledger.bitnodes["1"].status).toBe("complete");
    expect(result.ledger.bitnodes["1"].completedAt).not.toBeNull();
    expect(result.finalPhase).toBe("worlddaemon");

    // The destruction is a game-boundary effect, not a boolean the suite made
    // up: the fake records the singularity call. Mutation of the destruction
    // path to `{destroyed:true}` fails this assertion.
    expect(result.singularityDestroyCalls).toBe(1);
    expect(result.gameBoundary.worldDaemonBackdoorInstalled).toBe(true);
    expect(result.gameBoundary.bitNodeFinished).toBe(true);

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

    // Home RAM upgrades survive a prestige install (v3.0.1
    // `prestigeHomeComputer` keeps maxRam), so the configured cap is a total
    // cap rather than a per-cycle allowance. The old reset re-bought RAM 45
    // times against a cap of 5.
    expect(result.homeRamPurchases).toBeGreaterThan(0);
    expect(result.homeRamPurchases).toBeLessThanOrEqual(result.config.spending.homeRam.cap);
  });

  // Scenario 3
  it("never launches a batch larger than free RAM, and sizes threads by the analyzers", async () => {
    const fixture = loadBn1Fixture("sf4");
    // A known, mature free-RAM pool so the analyzer-sized HWGW batch (not the
    // small proto-batch) is what fits and gets measured.
    fixture.home.maxRam = 256;
    const result = await runBn1Simulation(fixture, { maxTicks: 300 });

    expect(result.batchStats.batchesLaunched).toBeGreaterThan(0);
    expect(result.batchStats.fullBatches).toBeGreaterThan(0);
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
  it("survives an augmentation install without corrupting the ledger or double-installing", async () => {
    const fixture = loadBn1Fixture("sf4");
    const result = await runBn1Simulation(fixture, {
      stopAfterFirstInstall: true,
    });

    expect(
      result.ledger.augmentations.some((augmentation) => augmentation.installedAt !== null),
    ).toBe(true);
    expect(result.ledgerCorrupt).toBe(false);
    expect(result.ledgerCorruptBackup).toBe(false);
    const names = result.ledger.augmentations.map((augmentation) => augmentation.name);
    expect(new Set(names).size).toBe(names.length);

    // Count the game call, not ledger names: the ledger dedupes by construction,
    // so only the call count can prove the install happened exactly once.
    const installCalls = result.calls.filter(
      (call) => call.method === "singularity.installAugmentations",
    );
    expect(installCalls).toHaveLength(1);
    expect(result.events.filter((event) => event.type === "augmentationInstalled")).toHaveLength(1);

    // The following tick runs on the same reset world: it must re-derive the
    // money phase from game state and must not replay the install.
    const next = await runBn1Simulation(fixture, { session: result.session, maxTicks: 2 });
    expect(next.finalPhase).toBe("money");
    // A resume that never ran (or bailed after zero ticks) would otherwise
    // pass on the money phase the previous session already left behind.
    expect(next.ticks).toBe(2);
    expect(next.status.runId).not.toBe(result.status.runId);
    expect(
      next.calls.filter((call) => call.method === "singularity.installAugmentations"),
    ).toHaveLength(1);
    expect(next.ledgerCorrupt).toBe(false);
  });

  // Non-vacuous corruption proof: a seeded corrupt ledger is quarantined and
  // the run continues from a recreated one.
  it("quarantines a corrupt ledger and recreates it", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("sf4"), {
      corruptLedger: true,
      maxTicks: 5,
    });

    expect(result.ledgerCorrupt).toBe(true);
    expect(result.ledgerCorruptBackup).toBe(true);
    expect(result.ledger.version).toBe(1);
    expect(result.ledger.bitnodes["1"].status).toBe("in_progress");
  });

  // Scenario 6
  it("resumes on the same world after a kill, keeps progressing, and never replays a call", async () => {
    const fixture = loadBn1Fixture("sf4");
    // First session: two simulated game-days, enough to install augmentations
    // and reset the world once, then stop as if the process was killed.
    const first = await runBn1Simulation(fixture, { stopAfterTicks: 3_000 });
    expect(first.ledger.augmentations.length).toBeGreaterThan(0);
    // Multi-host batches can advance the first session into the rep phase;
    // the completion chain is still unfinished at the kill point.
    expect(first.finalPhase).not.toBe("worlddaemon");

    // Resume on the SAME fake: server money/security, the player, faction
    // state and `/data/ledger.json` are the ones the first session left behind.
    const second = await runBn1Simulation(fixture, { session: first.session });

    // The restart completes the chain, so phase progression is observable, not
    // inferred from an injected ledger.
    const phaseOrder = ["money", "rep", "augments", "redpill", "worlddaemon"];
    expect(phaseOrder.indexOf(second.finalPhase)).toBeGreaterThan(
      phaseOrder.indexOf(first.finalPhase),
    );
    expect(second.finalPhase).toBe("worlddaemon");
    expect(second.ledger.bitnodes["1"].status).toBe("complete");
    expect(second.ledger.bitnodes["1"].completedAt).not.toBeNull();

    expect(second.ledger.lastRunId).not.toBe(first.ledger.lastRunId);
    expect(second.ledger.bitnodes["1"].startedAt).toBe(first.ledger.bitnodes["1"].startedAt);
    expect(second.ledgerCorrupt).toBe(false);
    const names = second.ledger.augmentations.map((augmentation) => augmentation.name);
    for (const augmentation of first.ledger.augmentations) {
      expect(names).toContain(augmentation.name);
    }
    expect(new Set(names).size).toBe(names.length);

    // Count the game calls, not unique ledger names: a replayed purchase or
    // install after the restart shows up as a duplicate call even though the
    // ledger would still list each name once.
    const purchaseCalls = second.calls
      .filter((call) => call.method === "singularity.purchaseAugmentation")
      .map((call) => String(call.args[1]));
    for (const name of new Set(purchaseCalls)) {
      expect(
        purchaseCalls.filter((purchased) => purchased === name),
        `${name} purchased more than once across the restart`,
      ).toHaveLength(1);
    }

    // Install calls carry no arguments, so map each call to the payload the
    // matching `augmentationInstalled` event reports (both are emitted in the
    // same order). A correct run installs each augmentation exactly once, so
    // the payloads are non-empty and pairwise disjoint; executing the install
    // twice and emitting two events would repeat the same names and fail here
    // even though the call and event counts still match.
    const installCalls = second.calls.filter(
      (call) => call.method === "singularity.installAugmentations",
    );
    const installEvents = [...first.events, ...second.events].flatMap((event) =>
      event.type === "augmentationInstalled" ? [event.names] : [],
    );
    expect(installCalls.length).toBe(installEvents.length);
    expect(installCalls.length).toBeGreaterThan(1);

    const installedAcrossEvents = new Set<string>();
    for (const [installIndex, names] of installEvents.entries()) {
      expect(
        names.length,
        `install #${installIndex + 1} reported no augmentation payload`,
      ).toBeGreaterThan(0);
      for (const name of names) {
        expect(
          installedAcrossEvents.has(name),
          `${name} was installed twice (install #${installIndex + 1})`,
        ).toBe(false);
        installedAcrossEvents.add(name);
      }
    }
    const ledgerInstalledNames = second.ledger.augmentations
      .filter((augmentation) => augmentation.installedAt !== null)
      .map((augmentation) => augmentation.name);
    expect([...installedAcrossEvents].sort()).toEqual([...ledgerInstalledNames].sort());
  });

  // Scenario 7
  it("changes behaviour when a spending cap changes in config, with no code edit", async () => {
    const base = loadBn1Fixture("sf4");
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
      runBn1Simulation(loadBn1Fixture("sf4"), {
        forceUnmockedCall: "ns.formulas.hacking.hackChance",
        maxTicks: 1,
      }),
    ).rejects.toThrow(/UnmockedNsCall/);
  });

  // F5 verification: the chain parks when Daedalus' preconditions are unmet.
  it("parks and logs the missing precondition when Daedalus is not really earned", async () => {
    const result = await runBn1Simulation(loadBn1Fixture("sf4"), {
      inviteDaedalus: true,
      maxTicks: 30,
    });

    expect(result.finalPhase).toBe("redpill");
    // The phase is parked, not merely idle: the final decision says so.
    expect(result.parked).toBe(true);
    expect(result.parkedReason).toMatch(/only 0\/30 augmentations are installed/i);
    expect(result.parkedReason).toMatch(/refusing to advance/i);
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
