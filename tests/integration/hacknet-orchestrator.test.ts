/**
 * Hacknet worker integration over the fake NS.
 *
 * Hacknet runs in `hacknet/worker.ts`; the orchestrator only launches the
 * worker and merges its `/data/hacknet.json` status slice into `/data/status.json`.
 * These tests cover a normal buy cycle, the cap, a disabled module, and a
 * concurrent phase purchase that leaves the wallet below the Hacknet reserve.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import type { Config } from "../../packages/suite/src/config/types";
import { HACKNET_WORKER_SCRIPT } from "../../packages/suite/src/hacknet/launch.ts";
import { loadHacknetStatus } from "../../packages/suite/src/hacknet/state.ts";
import { runHacknetWorker } from "../../packages/suite/src/hacknet/worker.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { createLedger, STATUS_PATH } from "../../packages/suite/src/orchestrator/ledger";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import type { Decision } from "../../packages/suite/src/orchestrator/types";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const HACKNET_RESERVE = 10_000_000;

/** sf4 BN1 profile with no servers: the phase machine cannot move the wallet. */
function world(
  money: number,
  overrides: Partial<Config["hacknet"]> = {},
): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const config: Config = { ...base.config, hacknet: { ...base.config.hacknet, ...overrides } };
  const fake = createFakeNs({
    fixture: {
      ...base,
      servers: [],
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money },
    },
    scriptRam: {
      [HACKNET_WORKER_SCRIPT]: 0.1,
      "stocks/worker.ts": 0.1,
    },
  });
  fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
  fake.fs.seed(HACKNET_WORKER_SCRIPT, "// bundled worker");
  fake.fs.seed("stocks/worker.ts", "// bundled worker");
  return { fake, config };
}

/** Server mode with a rooted economy target and hashes, money held below reserve. */
function serverWorld(hashes: number): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  base.player.money = 0;
  const fake = createFakeNs({
    fixture: base,
    scriptRam: { [HACKNET_WORKER_SCRIPT]: 0.1 },
  });
  fake.fs.seed(CONFIG_PATH, JSON.stringify(base.config));
  fake.fs.seed(HACKNET_WORKER_SCRIPT, "// bundled worker");
  fake.mutate.setHacknetMode("servers");
  fake.mutate.setHacknetNodes([{ level: 100, ram: 64, cores: 8, cache: 1 }]);
  fake.mutate.setHashCapacity(1024);
  fake.mutate.setHashes(hashes);
  fake.mutate.setServer("n00dles", { hasAdminRights: true });
  return { fake, config: base.config };
}

function hacknetCalls(fake: FakeNsHandle): string[] {
  return fake.calls.map((call) => call.method).filter((method) => method.startsWith("hacknet."));
}

async function runOneWorkerCycle(fake: FakeNsHandle): Promise<void> {
  await runHacknetWorker(fake.ns, {
    maxCycles: 1,
    now: () => fake.clock.now(),
    sleep: async () => undefined,
  });
}

describe("hacknet worker through the orchestrator", () => {
  it("buys on the fake, prints one decision line, writes /data/hacknet.json and merges status.hacknet", async () => {
    const { fake, config } = world(12_000_000);
    expect(config.hacknet.reserve).toBe(HACKNET_RESERVE);
    let workerRuns = 0;

    const run = await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-int",
      now: () => fake.clock.now(),
      maxTicks: 2,
      tickDelayMs: 1_000,
      sleep: async (ms) => {
        if (workerRuns === 0) {
          await runOneWorkerCycle(fake);
          workerRuns += 1;
        }
        await fake.clock.advance(ms);
      },
    });

    const state = fake.inspect();
    expect(state.hacknet.writes.length).toBeGreaterThan(0);
    expect(state.hacknet.writes[0]).toMatchObject({ method: "purchaseNode", cost: 1000 });
    expect(state.money).toBeGreaterThanOrEqual(HACKNET_RESERVE);

    const decisionLines = state.printLogs.filter((line) => line.startsWith("hacknet: decision"));
    expect(decisionLines).toHaveLength(1);
    expect(decisionLines[0]).toMatch(/mode=nodes .*buys=\d+/);
    expect(state.tprintLogs.some((line) => line.startsWith("hacknet:"))).toBe(false);
    expect(state.printLogs.filter((line) => line.startsWith("hacknet: buy"))).toHaveLength(
      state.hacknet.writes.length,
    );

    const moduleFile = JSON.parse(fake.fs.read("/data/hacknet.json")) as {
      status?: Record<string, unknown>;
    };
    expect(moduleFile.status).toMatchObject({
      mode: "nodes",
      count: state.hacknet.nodes.length,
      max: null,
      hashes: 0,
      hashCapacity: 0,
      boughtThisTick: state.hacknet.writes.length,
    });
    expect(loadHacknetStatus(fake.ns)).toEqual(moduleFile.status);

    // The next orchestration tick merges the worker-owned slice into status.json.
    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      hacknet?: Record<string, unknown>;
    };
    expect(status.hacknet).toEqual(moduleFile.status);
    expect(run.status.hacknet).toEqual(moduleFile.status);
  });

  it("stops on the cycle cap before maxBuysPerCycle when spare money is small", async () => {
    const start = 10_100_000;
    const { fake, config } = world(start);
    const cap = config.hacknet.maxSpendShare * (start - config.hacknet.reserve);
    expect(cap).toBe(25_000);
    expect(config.hacknet.maxBuysPerCycle).toBe(50);

    await runOneWorkerCycle(fake);

    const state = fake.inspect();
    const writes = state.hacknet.writes;
    const spent = writes.reduce((total, write) => total + write.cost, 0);
    expect(writes.length).toBeGreaterThan(1);
    expect(writes.length).toBeLessThan(config.hacknet.maxBuysPerCycle);
    expect(spent).toBeLessThanOrEqual(cap);
    expect(start - state.money).toBeCloseTo(spent, 6);
    expect(state.money).toBeGreaterThanOrEqual(HACKNET_RESERVE);

    const status = loadHacknetStatus(fake.ns);
    expect(status?.lastReason.startsWith("cap: ")).toBe(true);
    expect(status?.lastReason).toContain(`/cap=2.5e4 reserve=1e7`);
    expect(status?.boughtThisTick).toBe(writes.length);
    expect(state.printLogs).toContain(`hacknet: ${status?.lastReason ?? ""}`);
  });

  it("spends default goal hashes on the current rooted economy target", async () => {
    const { fake, config } = serverWorld(100);
    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-target",
      now: () => fake.clock.now(),
      maxTicks: 1,
      batchLauncher: () => ({ launched: 0 }),
    });
    const signal = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      economyTarget?: string | null;
      bladeburnerActive?: boolean;
    };
    expect(signal.economyTarget).toBe("n00dles");
    expect(signal.bladeburnerActive).toBe(false);

    await runOneWorkerCycle(fake);

    expect(fake.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Increase Maximum Money", target: "n00dles", count: 1 },
      { upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);
    expect(fake.inspect().hacknet.hashUpgradeLevels["Increase Maximum Money"]).toBe(1);
    expect(fake.inspect().hacknet.hashUpgradeLevels["Reduce Minimum Security"]).toBe(1);
  });

  it("spends default goal hashes on Bladeburner when its session is active", async () => {
    const { fake, config } = serverWorld(500);
    fake.mutate.setBladeburnerWorld({ inBladeburner: true });
    fake.fs.seed(
      "/data/bladeburner.json",
      JSON.stringify({ at: 0, state: "running", inDivision: true, currentAction: null }),
    );
    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-bladeburner",
      now: () => fake.clock.now(),
      maxTicks: 1,
      batchLauncher: () => ({ launched: 0 }),
    });
    const signal = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      bladeburnerActive?: boolean;
    };
    expect(signal.bladeburnerActive).toBe(true);

    await runOneWorkerCycle(fake);

    expect(fake.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Exchange for Bladeburner Rank", count: 1 },
      { upgrade: "Exchange for Bladeburner SP", count: 1 },
    ]);
  });

  it("treats a running Bladeburner status outside the division as inactive", async () => {
    const { fake, config } = serverWorld(100);
    fake.fs.seed(
      "/data/bladeburner.json",
      JSON.stringify({ at: 0, state: "running", inDivision: false, currentAction: null }),
    );
    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-bladeburner-inactive",
      now: () => fake.clock.now(),
      maxTicks: 1,
      batchLauncher: () => ({ launched: 0 }),
    });
    const signal = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      economyTarget?: string | null;
      bladeburnerActive?: boolean;
    };
    expect(signal.economyTarget).toBe("n00dles");
    expect(signal.bladeburnerActive).toBe(false);

    await runOneWorkerCycle(fake);

    expect(fake.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Increase Maximum Money", target: "n00dles", count: 1 },
      { upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);
  });

  it("clears campaign signal fields on watchdog crash writes so refreshed timestamps cannot revive stale targets", async () => {
    const { fake, config } = serverWorld(100);
    const crashConfig: Config = {
      ...config,
      watchdog: { ...config.watchdog, maxCrashes: 1, restartDelayMs: 0 },
    };
    fake.mutate.setBladeburnerWorld({ inBladeburner: true });
    fake.fs.seed(
      "/data/bladeburner.json",
      JSON.stringify({ at: 0, state: "running", inDivision: true, currentAction: null }),
    );
    await runOrchestrator({
      ns: fake.ns,
      config: crashConfig,
      runId: "hacknet-crash-signal",
      now: () => fake.clock.now(),
      maxTicks: 2,
      shouldCrash: (tick) => tick === 1,
      sleep: async () => undefined,
      batchLauncher: () => ({ launched: 0 }),
    });

    const signal = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      updatedAt?: number;
      economyTarget?: string | null;
      bladeburnerActive?: boolean;
      runState?: string;
    };
    expect(signal.updatedAt).toBe(fake.clock.now());
    expect(signal.economyTarget).toBeNull();
    expect(signal.bladeburnerActive).toBe(false);
    expect(signal.runState).toBe("running");

    await runOneWorkerCycle(fake);
    expect(fake.inspect().hacknet.hashSpends).toEqual([]);
    expect(
      fake
        .inspect()
        .printLogs.some((line) =>
          line.includes('unavailable "Increase Maximum Money": no current economy target'),
        ),
    ).toBe(true);
  });

  it("a disabled module makes zero hacknet calls and writes no status.hacknet", async () => {
    const { fake, config } = world(12_000_000, { enabled: false });

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-off",
      now: () => fake.clock.now(),
      maxTicks: 2,
      sleep: async (ms) => {
        await fake.clock.advance(ms);
      },
    });

    const exit = await runHacknetWorker(fake.ns, {
      maxCycles: 1,
      now: () => fake.clock.now(),
      sleep: async () => undefined,
    });
    expect(exit).toEqual({ cycles: 0, exit: "disabled" });
    expect(hacknetCalls(fake)).toEqual([]);
    expect(
      fake
        .inspect()
        .printLogs.filter(
          (line) =>
            line.startsWith("hacknet:") && line !== "hacknet: disabled by config; worker exiting",
        ),
    ).toEqual([]);
    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(status).not.toHaveProperty("hacknet");
    expect(loadHacknetStatus(fake.ns)).toBeUndefined();
  });

  it("rechecks live money after a same-tick augmentation purchase and refuses buys below the reserve", async () => {
    // Money 12m: Hacknet alone would buy (spare 2m). The phase purchase of a 4m
    // augmentation runs first through the orchestrator executor and leaves 8m,
    // below the 10m Hacknet reserve, so the worker must not buy.
    const { fake, config } = world(12_000_000);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 1e9 });
    const observation = {
      tick: 0,
      now: 0,
      player: { money: 12_000_000, hackingLevel: 1, portOpeners: [] },
      home: { hostname: "home", maxRam: 4, usedRam: 0, cores: 1 },
      servers: [],
      factions: [
        {
          name: "CyberSec",
          rep: 1e9,
          favor: 0,
          augmentations: ["Neurotrainer I"],
          isMember: true,
        },
      ],
      augmentations: [
        {
          name: "Neurotrainer I",
          price: 4_000_000,
          repRequirement: 0,
          prerequisites: [],
          factions: ["CyberSec"],
        },
      ],
      installedAugmentations: [],
      ownedAugmentations: [],
      singularityAvailable: true,
    };
    const decision: Decision = {
      phase: "augments",
      target: null,
      nextGoal: "buy",
      reason: "test",
      actions: [
        {
          type: "purchaseAugmentation",
          faction: "CyberSec",
          name: "Neurotrainer I",
          price: 4_000_000,
          reason: "test",
        },
      ],
      warnings: [],
      thresholds: {},
      parked: false,
      savingFor: null,
    };
    const lowReserve: Config = {
      ...config,
      spending: { ...config.spending, reserve: 0 },
      augmentations: { ...config.augmentations, keepReserve: 0 },
    };
    const executor = createActionExecutor(fake.ns, { config: lowReserve });
    const result = await executor.execute(decision, {
      observation: observation as never,
      ledger: createLedger("run", 0),
      now: 0,
    });
    expect(result.results[0]).toMatchObject({ action: "purchaseAugmentation", ok: true });
    expect(fake.peek.money()).toBe(8_000_000);
    fake.fs.seed(CONFIG_PATH, JSON.stringify(lowReserve));

    await runOneWorkerCycle(fake);

    expect(fake.inspect().hacknet.writes).toHaveLength(0);
    const status = loadHacknetStatus(fake.ns);
    expect(status?.boughtThisTick).toBe(0);
    expect(status?.lastReason).toMatch(/hold: money .* below hacknet reserve/);
  });
});
