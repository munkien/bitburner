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
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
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

function hacknetCalls(fake: FakeNsHandle): string[] {
  return fake.calls.map((call) => call.method).filter((method) => method.startsWith("hacknet."));
}

describe("hacknet through runOrchestrator", () => {
  it("buys on the fake, prints one decision line on print, and writes status.hacknet", async () => {
    const { fake, config } = world(12_000_000);
    expect(config.hacknet.reserve).toBe(HACKNET_RESERVE);

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "hacknet-int",
      now: () => fake.clock.now(),
      maxTicks: 1,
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
    expect(String(status.hacknet?.["lastReason"])).toMatch(/limit|cap|done|reserve/);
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
});
