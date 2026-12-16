/**
 * H3 integration (spec § 9 criterion 7, hacknet half): Hacknet runs inside the
 * production loop. One `runOrchestrator` tick over the fake NS buys on the
 * fake, prints exactly one `hacknet: decision` line on the print channel, and
 * writes `status.hacknet` into `/data/status.json`. The executor runs Hacknet
 * after the phase actions, so a same-tick augmentation purchase spends first.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types";
import { decideHacknet, observeHacknet } from "../../packages/suite/src/hacknet";
import type { HacknetExecution } from "../../packages/suite/src/hacknet";
import {
  createActionExecutor,
  type ActionExecutor,
} from "../../packages/suite/src/orchestrator/act";
import { createLedger, STATUS_PATH } from "../../packages/suite/src/orchestrator/ledger";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { Decision } from "../../packages/suite/src/orchestrator/types";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const HACKNET_RESERVE = 10_000_000;

/** sf4 BN1 profile with no servers: the phase machine cannot move the wallet. */
function world(money: number): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const fake = createFakeNs({
    fixture: {
      ...base,
      servers: [],
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money },
    },
    scriptRam: {},
  });
  return { fake, config: base.config };
}

/** The production executor, recording what Hacknet actually did each tick. */
function recordingExecutor(
  fake: FakeNsHandle,
  config: Config,
): { executor: ActionExecutor; executions: HacknetExecution[] } {
  const production = createActionExecutor(fake.ns, { config });
  const executions: HacknetExecution[] = [];
  return {
    executions,
    executor: {
      async execute(decision, context) {
        const result = await production.execute(decision, context);
        if (result.hacknet !== undefined) {
          executions.push(result.hacknet);
        }
        return result;
      },
    },
  };
}

/** Server mode with a rooted economy target and hashes, money held below reserve. */
function serverWorld(hashes: number): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  base.player.money = 0;
  const fake = createFakeNs({ fixture: base, scriptRam: {} });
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

describe("hacknet through runOrchestrator", () => {
  it("buys on the fake, prints one decision line on print, and writes status.hacknet", async () => {
    const { fake, config } = world(12_000_000);
    expect(config.hacknet.reserve).toBe(HACKNET_RESERVE);
    const { executor, executions } = recordingExecutor(fake, config);

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-int",
      now: () => fake.clock.now(),
      maxTicks: 1,
      executor,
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

    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      hacknet?: Record<string, unknown>;
    };
    expect(status.hacknet).toMatchObject({
      mode: "nodes",
      count: state.hacknet.nodes.length,
      // node mode: maxNumNodes() is Infinity, written deliberately as null
      max: null,
      hashes: 0,
      hashCapacity: 0,
      boughtThisTick: state.hacknet.writes.length,
    });
    // lastReason is exactly the executor's stop reason for this tick: at $12m the
    // 50-buy limit binds (≈ $47k) long before the $500k cap.
    expect(executions).toHaveLength(1);
    const stopReason = executions[0]?.stopReason ?? "";
    expect(stopReason.startsWith("limit: maxBuysPerCycle=50 reached ")).toBe(true);
    expect(status.hacknet?.["lastReason"]).toBe(stopReason);
    expect(state.printLogs).toContain(`hacknet: ${stopReason}`);
  });

  it("stops on the cycle cap before maxBuysPerCycle when spare money is small", async () => {
    // $10.1m: spare $100k, cap = 0.25 × $100k = $25k; the preset's 50-buy limit
    // would allow ≈ $47k, so the cap must be what stops the cycle.
    const start = 10_100_000;
    const { fake, config } = world(start);
    const cap = config.hacknet.maxSpendShare * (start - config.hacknet.reserve);
    expect(cap).toBe(25_000);
    expect(config.hacknet.maxBuysPerCycle).toBe(50);
    const { executor, executions } = recordingExecutor(fake, config);

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-cap",
      now: () => fake.clock.now(),
      maxTicks: 1,
      executor,
    });

    const state = fake.inspect();
    const writes = state.hacknet.writes;
    const spent = writes.reduce((total, write) => total + write.cost, 0);
    expect(writes.length).toBeGreaterThan(1);
    expect(writes.length).toBeLessThan(config.hacknet.maxBuysPerCycle);
    expect(spent).toBeLessThanOrEqual(cap);
    expect(start - state.money).toBeCloseTo(spent, 6);
    expect(state.money).toBeGreaterThanOrEqual(HACKNET_RESERVE);

    const stopReason = executions[0]?.stopReason ?? "";
    expect(stopReason.startsWith("cap: ")).toBe(true);
    expect(stopReason).toContain(`/cap=2.5e4 reserve=1e7`);
    // The refused buy really would have passed the cap.
    const next = /cost=([\d.e+]+)/.exec(stopReason);
    expect(spent + Number(next?.[1])).toBeGreaterThan(cap);
    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as { hacknet?: Record<string, unknown> };
    expect(status.hacknet?.["lastReason"]).toBe(stopReason);
    expect(status.hacknet?.["boughtThisTick"]).toBe(writes.length);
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

    expect(fake.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Increase Maximum Money", target: "n00dles", count: 1 },
      { upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);
  });

  it("a disabled module makes zero hacknet calls and writes no status.hacknet", async () => {
    const { fake, config } = world(12_000_000);
    const disabled: Config = { ...config, hacknet: { ...config.hacknet, enabled: false } };

    await runOrchestrator({
      ns: fake.ns,
      config: disabled,
      runId: "hacknet-off",
      now: () => fake.clock.now(),
      maxTicks: 2,
    });

    expect(hacknetCalls(fake)).toEqual([]);
    expect(fake.inspect().printLogs.some((line) => line.startsWith("hacknet:"))).toBe(false);
    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(status).not.toHaveProperty("hacknet");
  });

  it("executes hacknet after a same-tick augmentation purchase and re-checks live money", async () => {
    // Money 12m: Hacknet alone would buy (spare 2m). The phase purchase of a 4m
    // augmentation runs first and leaves 8m, below the 10m hacknet reserve.
    const { fake, config } = world(12_000_000);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 1e9 });
    const observation = observe(fake.ns, { now: 0, hacknet: config });
    const augmentation = observation.augmentations.find((aug) => aug.name === "Neurotrainer I");
    const price = augmentation?.price ?? 0;
    expect(price).toBe(4_000_000);
    const hacknet = decideHacknet(observeHacknet(fake.ns, config), config, {
      money: observation.player.money,
      savingFor: null,
    });
    expect(hacknet.actions.length).toBeGreaterThan(0);

    const decision: Decision = {
      phase: "augments",
      target: null,
      nextGoal: "buy",
      reason: "test",
      actions: [
        {
          type: "purchaseAugmentation",
          faction: "CyberSec",
          name: augmentation?.name ?? "",
          price,
          reason: "test",
        },
      ],
      warnings: [],
      thresholds: {},
      parked: false,
      savingFor: null,
      hacknet,
    };
    const lowReserve: Config = {
      ...config,
      spending: { ...config.spending, reserve: 0 },
      augmentations: { ...config.augmentations, keepReserve: 0 },
    };
    const executor = createActionExecutor(fake.ns, { config: lowReserve });
    const before = fake.calls.length;
    const result = await executor.execute(decision, {
      observation,
      ledger: createLedger("run", 0),
      now: 0,
    });

    const methods = fake.calls.slice(before).map((call) => call.method);
    const purchaseAt = methods.indexOf("singularity.purchaseAugmentation");
    const firstHacknet = methods.findIndex((method) => method.startsWith("hacknet."));
    expect(purchaseAt).toBeGreaterThanOrEqual(0);
    // Hacknet ran this tick (it re-read the live cost) and only after the purchase.
    expect(firstHacknet).toBeGreaterThan(purchaseAt);
    expect(result.results[0]).toMatchObject({ action: "purchaseAugmentation", ok: true });
    // No hacknet write happened: the live re-check saw the post-purchase money.
    expect(fake.inspect().hacknet.writes).toHaveLength(0);
    expect(result.hacknet?.bought).toHaveLength(0);
    expect(result.hacknet?.stopReason).toMatch(/^reserve: /);
    expect(fake.inspect().money).toBe(12_000_000 - price);
  });

  it("refreshes the wallet after the phase actions so the hacknet cap uses what was really paid", async () => {
    // The decision plans the augmentation at $1m, but the game charges its
    // catalogue $4m. The tracked balance after the purchase (14.1m − 1m = 13.1m)
    // is stale; act.ts must re-read the live wallet (10.1m) before Hacknet, so
    // the cycle cap is 0.25 × (10.1m − 10m) = $25k, not 0.25 × 3.1m.
    const start = 14_100_000;
    const { fake, config } = world(start);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 1e9 });
    const observation = observe(fake.ns, { now: 0, hacknet: config });
    const catalogue = observation.augmentations.find((aug) => aug.name === "Neurotrainer I");
    expect(catalogue?.price).toBe(4_000_000);
    const hacknet = decideHacknet(observeHacknet(fake.ns, config), config, {
      money: start,
      savingFor: null,
    });
    // Planned against $14.1m: a full 50-buy cycle under a ~$1m cap.
    expect(hacknet.actions).toHaveLength(config.hacknet.maxBuysPerCycle);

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
          price: 1_000_000,
          reason: "test",
        },
      ],
      warnings: [],
      thresholds: {},
      parked: false,
      savingFor: null,
      hacknet,
    };
    const lowReserve: Config = {
      ...config,
      spending: { ...config.spending, reserve: 0 },
      augmentations: { ...config.augmentations, keepReserve: 0 },
    };
    const result = await createActionExecutor(fake.ns, { config: lowReserve }).execute(decision, {
      observation,
      ledger: createLedger("run", 0),
      now: 0,
    });

    expect(result.results[0]).toMatchObject({ action: "purchaseAugmentation", ok: true });
    const liveAfterPurchase = start - 4_000_000;
    const cap = config.hacknet.maxSpendShare * (liveAfterPurchase - config.hacknet.reserve);
    const writes = fake.inspect().hacknet.writes;
    const spent = writes.reduce((total, write) => total + write.cost, 0);
    expect(writes.length).toBeGreaterThan(0);
    expect(spent).toBeLessThanOrEqual(cap);
    expect(result.hacknet?.stopReason.startsWith("cap: ")).toBe(true);
    expect(result.hacknet?.stopReason).toContain("/cap=2.5e4 ");
  });
});
