import { describe, expect, it } from "vitest";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import {
  LEDGER_PATH,
  STATUS_PATH,
  createLedger,
  persistLedger,
  recordAugmentationInstall,
  recordMilestone,
} from "../../packages/suite/src/orchestrator/ledger";
import { runOrchestrator, runTick } from "../../packages/suite/src/orchestrator/loop";
import { createWatchdog } from "../../packages/suite/src/orchestrator/watchdog";
import { createFakeNs, type FakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { INSTALLED_30 } from "./orchestrator-fixtures";

function setup() {
  const fixture = loadBn1Fixture("fresh");
  const fake = createFakeNs({ fixture, scriptRam: {} });
  return { fixture, fake };
}

function batchLauncher(targets: string[]) {
  return (request: { target: string }) => {
    targets.push(request.target);
    return { launched: 1 };
  };
}

/** Fails only the durable ledger write, so status.json can still be observed. */
function failLedgerWritesOnly(ns: FakeNs): FakeNs {
  return new Proxy(ns, {
    get(target, prop, receiver) {
      if (prop === "write") {
        return (path: string, data: string, mode?: "w" | "a"): void => {
          if (path === LEDGER_PATH) {
            throw new Error("simulated ledger write failure");
          }
          target.write(path, data, mode);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as FakeNs;
}

describe("orchestrator watchdog", () => {
  it("restarts up to maxCrashes, then stops with a crash-budget reason", () => {
    const watchdog = createWatchdog({
      crashWindowMs: 60_000,
      maxCrashes: 2,
      restartDelayMs: 500,
    });

    const first = watchdog.recordCrash(1_000);
    expect(first).toMatchObject({ action: "restart", restarts: 1, delayMs: 500 });
    const second = watchdog.recordCrash(2_000);
    expect(second).toMatchObject({ action: "restart", restarts: 2, delayMs: 500 });
    const third = watchdog.recordCrash(3_000);
    expect(third.action).toBe("stop");
    expect(third.reason).toMatch(/crash budget/i);
    expect(watchdog.snapshot()).toMatchObject({ state: "stopped", restarts: 2 });
    expect(watchdog.recordCrash(4_000).action).toBe("stop");
  });

  it("forgets crashes that fall outside crashWindowMs", () => {
    const watchdog = createWatchdog({
      crashWindowMs: 10_000,
      maxCrashes: 1,
      restartDelayMs: 100,
    });
    expect(watchdog.recordCrash(0).action).toBe("restart");
    expect(watchdog.heartbeat(10_000).recentCrashes).toBe(1);
    expect(watchdog.recordCrash(10_001).action).toBe("restart");
  });
});

describe("orchestrator loop", () => {
  it("writes /data/status.json on every tick and never reads it back into a decision", async () => {
    const { fixture, fake } = setup();
    const targets: string[] = [];
    const executor = createActionExecutor(fake.ns, {
      config: fixture.config,
      batchLauncher: batchLauncher(targets),
    });

    const first = await runTick({
      ns: fake.ns,
      config: fixture.config,
      ledger: createLedger("run-1", 0),
      runId: "run-1",
      tick: 0,
      now: 1_000,
      executor,
    });
    const firstStatus = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(firstStatus).toMatchObject({
      updatedAt: 1_000,
      runId: "run-1",
      phase: "money",
      target: "foodnstuff",
      runState: "running",
    });
    expect(firstStatus).toHaveProperty("hackingLevel", 1);
    expect(firstStatus).toHaveProperty("money", 1_000);
    expect(firstStatus).toHaveProperty("thresholds");

    const second = await runTick({
      ns: fake.ns,
      config: fixture.config,
      ledger: first.ledger,
      runId: "run-1",
      tick: 1,
      now: 2_000,
      executor,
      previous: { money: 1_000, at: 1_000, phase: first.decision.phase },
    });
    const secondStatus = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(second.status.target).toBe("foodnstuff");
    expect(secondStatus.updatedAt).toBe(2_000);
    expect(secondStatus.phase).toBe("money");
    expect(targets).toEqual(["foodnstuff"]);
    expect(fake.inspect().servers.find((s) => s.hostname === "foodnstuff")?.hasAdminRights).toBe(
      true,
    );
  });

  it("writes the complete status shape from spec section 5.2", async () => {
    const { fixture, fake } = setup();
    const targets: string[] = [];
    const executor = createActionExecutor(fake.ns, {
      config: fixture.config,
      batchLauncher: batchLauncher(targets),
    });

    const first = await runTick({
      ns: fake.ns,
      config: fixture.config,
      ledger: createLedger("run-status", 0),
      runId: "run-status",
      tick: 0,
      now: 1_000,
      executor,
    });

    fake.mutate.setMoney(3_000);
    const second = await runTick({
      ns: fake.ns,
      config: fixture.config,
      ledger: first.ledger,
      runId: "run-status",
      tick: 1,
      now: 2_000,
      executor,
      previous: { money: 1_000, at: 1_000, phase: first.decision.phase },
    });

    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(status).toMatchObject({
      updatedAt: 2_000,
      runId: "run-status",
      phase: "money",
      target: "foodnstuff",
      hackingLevel: 1,
      money: 3_000,
      incomePerSec: 2_000,
    });
    expect(typeof status.nextGoal).toBe("string");
    const nextGoal = status.nextGoal as string;
    expect(nextGoal.trim().length).toBeGreaterThan(0);
    expect(nextGoal).toBe(second.decision.nextGoal);
    expect(nextGoal).toMatch(/grow money and hacking|afford|reach|install|locate|destroy|await/);
    expect(nextGoal).not.toBe("observe");
    expect(status.thresholds).toEqual(
      expect.objectContaining({ reserve: fixture.config.spending.reserve }),
    );
    expect(Array.isArray(status.warnings)).toBe(true);
    expect(status.warnings).toEqual(second.status.warnings);
    expect((status.warnings as unknown[]).every((warning) => typeof warning === "string")).toBe(
      true,
    );
  });

  it("writes a parked Daedalus goal and warning to /data/status.json", async () => {
    const fixture = loadBn1Fixture("sf4");
    const daedalus = fixture.factions.find((faction) => faction.name === "Daedalus");
    if (daedalus === undefined) {
      throw new Error("fixture is missing Daedalus");
    }
    // Daedalus invited but offering no Red Pill: the decision must park.
    daedalus.augmentations = daedalus.augmentations.filter((name) => name !== "The Red Pill");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setInstalled(INSTALLED_30);
    fake.mutate.setFaction("Daedalus", { invited: true, rep: 2_500_000 });
    const executor = createActionExecutor(fake.ns, { config: fixture.config });

    const result = await runTick({
      ns: fake.ns,
      config: fixture.config,
      ledger: createLedger("run-parked", 0),
      runId: "run-parked",
      tick: 0,
      now: 4_000,
      executor,
    });

    expect(result.decision.phase).toBe("redpill");
    expect(result.decision.parked).toBe(true);
    expect(result.decision.nextGoal).toBe("await a valid Red Pill offer from Daedalus");
    expect(result.decision.warnings.join(" ")).toMatch(/no observed Red Pill/i);

    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      phase: string;
      nextGoal: string;
      warnings: string[];
    };
    expect(status.phase).toBe("redpill");
    expect(status.nextGoal).toBe(result.decision.nextGoal);
    expect(status.warnings).toEqual(expect.arrayContaining([...result.decision.warnings]));
    expect(status.warnings.join(" ")).toMatch(/no observed Red Pill/i);
  });

  it("writes a refused executor action warning to /data/status.json", async () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setInstalled(INSTALLED_30);
    fake.mutate.setFaction("Daedalus", { invited: true, member: true, rep: 2_500_000 });
    expect(fake.ns.singularity.purchaseAugmentation("Daedalus", "The Red Pill")).toBe(true);
    const ns = failLedgerWritesOnly(fake.ns);
    const executor = createActionExecutor(ns, { config: fixture.config });

    const result = await runTick({
      ns,
      config: fixture.config,
      ledger: createLedger("run-refused", 0),
      runId: "run-refused",
      tick: 0,
      now: 5_000,
      executor,
    });

    expect(result.decision.phase).toBe("redpill");
    expect(result.decision.actions[0]).toMatchObject({ type: "installAugmentations" });
    expect(result.results[0]?.ok).toBe(false);
    expect(result.status.warnings.join(" ")).toMatch(/durable ledger write/i);

    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      nextGoal: string;
      warnings: string[];
    };
    expect(status.nextGoal).toBe(result.decision.nextGoal);
    expect(status.warnings.join(" ")).toMatch(/durable ledger write/i);
    expect(fake.inspect().installedAugmentations).not.toContain("The Red Pill");
  });

  it("restarts after a crash, then writes a failed status when the budget is exhausted", async () => {
    const { fixture, fake } = setup();
    const crashFixture = loadBn1Fixture("crashLoop");
    const sleeps: number[] = [];

    const result = await runOrchestrator({
      ns: fake.ns,
      config: crashFixture.config,
      runId: "run-crash",
      now: () => 1_000,
      maxTicks: 10,
      shouldCrash: () => true,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(result.stoppedBecause).toBe("watchdogBudget");
    expect(result.watchdog.restarts).toBe(crashFixture.config.watchdog.maxCrashes);
    expect(result.status.runState).toBe("failed");
    expect(result.status.warnings.join(" ")).toMatch(/crash budget/i);
    expect(sleeps).toEqual([
      crashFixture.config.watchdog.restartDelayMs,
      crashFixture.config.watchdog.restartDelayMs,
    ]);
    expect(result.events.filter((event) => event.type === "watchdogRestart")).toHaveLength(
      crashFixture.config.watchdog.maxCrashes,
    );

    const onDisk = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(onDisk.runState).toBe("failed");
    expect(String(onDisk.warnings)).toMatch(/crash budget/i);
    // fixture loaded only to prove the fresh fake can run the same ns surface
    expect(fixture.kind).toBe("fresh");
  });

  it("runs ticks to maxTicks and leaves a running status", async () => {
    const { fixture, fake } = setup();
    const targets: string[] = [];
    const result = await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      runId: "run-2",
      now: () => 5_000,
      maxTicks: 2,
      batchLauncher: batchLauncher(targets),
    });

    expect(result.stoppedBecause).toBe("maxTicks");
    expect(result.ticks).toBe(2);
    expect(result.status.runState).toBe("running");
    expect(targets).toEqual(["foodnstuff"]);
    expect(JSON.parse(fake.fs.read(STATUS_PATH))).toMatchObject({
      runId: "run-2",
      phase: "money",
      runState: "running",
    });
  });

  it("persists a resumed ledger under a new run id", async () => {
    const { fixture, fake } = setup();
    const initial = createLedger("old-run", 1);
    expect(persistLedger(fake.ns, initial)).toBe(true);

    const result = await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      initialLedger: initial,
      runId: "new-run",
      now: () => 2_000,
      maxTicks: 1,
      batchLauncher: batchLauncher([]),
    });

    expect(result.ledger.lastRunId).toBe("new-run");
    expect(result.ledger.milestones).toEqual([]);
    expect(result.ledger.bitnodes["1"].startedAt).toBe(1);
  });

  it("loads an existing ledger from the home filesystem and preserves its history", async () => {
    const { fixture, fake } = setup();
    const stored = recordMilestone(
      recordAugmentationInstall(createLedger("old-run", 111), ["Gen I"], 222),
      "daedalus_invited",
      333,
    );
    expect(persistLedger(fake.ns, stored)).toBe(true);
    expect(fake.fs.read(LEDGER_PATH)).not.toBe("");

    const result = await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      runId: "new-run",
      now: () => 5_000,
      maxTicks: 1,
      batchLauncher: batchLauncher([]),
    });

    expect(result.ledger.lastRunId).toBe("new-run");
    expect(result.ledger.augmentations).toEqual(stored.augmentations);
    expect(result.ledger.milestones).toEqual(stored.milestones);
    expect(result.ledger.bitnodes["1"]).toEqual(stored.bitnodes["1"]);
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      lastRunId: string;
      augmentations: unknown[];
    };
    expect(onDisk.lastRunId).toBe("new-run");
    expect(onDisk.augmentations).toEqual(stored.augmentations);
  });
});
