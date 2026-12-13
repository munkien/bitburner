/**
 * S4 integration through the production loop (`runOrchestrator` with the
 * production executor, as `main.ts` runs it):
 *
 * - SC4 (spec § 9.4): a BN1 save without SF10 makes zero `ns.sleeve` /
 *   `ns.bladeburner` / `ns.gang` calls over N ticks, never execs the worker,
 *   writes `status.sleeves = unavailable` with a reason naming BN and SF10,
 *   and prints one `sleeves: unavailable` line (state change only).
 *   `sleeves.enabled: false` gives `disabled` and no coordination block.
 * - SC8, main half (spec § 9.8): in BN10 with enough home RAM, tick 1 writes
 *   `status.coordination` (stamped with the tick's `updatedAt`) and
 *   `status.sleeves.state = "launched"` and execs the worker once; the next
 *   tick sees it running. With too little RAM: `not-launched` with need/free.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { STATUS_PATH } from "../../packages/suite/src/orchestrator/ledger";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import type { Status } from "../../packages/suite/src/orchestrator/types";
import { SLEEVES_WORKER_SCRIPT } from "../../packages/suite/src/sleeves/launch";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, withSleeveWorld } from "../../packages/suite/src/testing/fixtures";

const WORKER_RAM = 73.4;

function world(options: { bn10: boolean; homeRam: number }): {
  fake: FakeNsHandle;
  config: Config;
} {
  const base = loadBn1Fixture("sf4");
  const fixture = options.bn10
    ? withSleeveWorld(base, { bitNode: 10, sourceFile10: 0, sleeves: [{ shock: 100 }] })
    : base;
  const fake = createFakeNs({
    fixture: {
      ...fixture,
      servers: [],
      home: { ...fixture.home, neighbors: [], maxRam: options.homeRam },
      player: { ...fixture.player, money: 0 },
    },
    scriptRam: { [SLEEVES_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled worker");
  // Keep the contracts launcher out of the picture: only sleeves are under test.
  const config = { ...base.config, contracts: { ...base.config.contracts, enabled: false } };
  return { fake, config };
}

async function run(fake: FakeNsHandle, config: Config, ticks: number): Promise<Status> {
  const result = await runOrchestrator({
    ns: fake.ns,
    config,
    runId: "sleeves-integration",
    now: () => fake.clock.now(),
    maxTicks: ticks,
    tickDelayMs: 1_000,
    executor: createActionExecutor(fake.ns, { config }),
    sleep: (ms) => fake.clock.advance(ms),
  });
  return result.status;
}

const statusFile = (fake: FakeNsHandle): Status => JSON.parse(fake.ns.read(STATUS_PATH)) as Status;
const sleeveNamespaceCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => /^(sleeve|bladeburner|gang)\./.test(call.method));
const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === SLEEVES_WORKER_SCRIPT);

describe("SC4: no sleeve access is a silent, reasoned no-op", () => {
  it("BN1 without SF10: zero sleeve calls over 20 ticks, no exec, status unavailable, one print line", async () => {
    const { fake, config } = world({ bn10: false, homeRam: 1024 });

    await run(fake, config, 20);

    expect(sleeveNamespaceCalls(fake)).toEqual([]);
    expect(fake.counters.sleeveCalls).toBe(0);
    expect(workerExecs(fake)).toEqual([]);
    const status = statusFile(fake);
    expect(status.sleeves).toEqual({
      state: "unavailable",
      reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    });
    // Coordination is still written while the module is enabled.
    expect(status.coordination?.at).toBe(status.updatedAt);
    expect(
      fake.inspect().printLogs.filter((line) => line.startsWith("sleeves: unavailable")),
    ).toEqual([
      "sleeves: unavailable — no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    ]);
    expect(fake.inspect().tprintLogs.some((line) => line.includes("sleeves:"))).toBe(false);
  });

  it("sleeves.enabled false: status disabled, no coordination, no access read, no exec", async () => {
    const { fake, config } = world({ bn10: true, homeRam: 1024 });
    const disabled = { ...config, sleeves: { ...config.sleeves, enabled: false } };

    await run(fake, disabled, 5);

    const status = statusFile(fake);
    expect(status.sleeves).toEqual({ state: "disabled", reason: "sleeves.enabled is false" });
    expect(status.coordination).toBeUndefined();
    expect(fake.calls.some((call) => call.method === "getResetInfo")).toBe(false);
    expect(sleeveNamespaceCalls(fake)).toEqual([]);
    expect(workerExecs(fake)).toEqual([]);
    expect(
      fake.inspect().printLogs.filter((line) => line.startsWith("sleeves: disabled")),
    ).toHaveLength(1);
  });
});

describe("SC8 (main half): launch and coordination in /data/status.json", () => {
  it("BN10 with RAM: tick 1 writes coordination and launched, execs once; tick 2 is running", async () => {
    const { fake, config } = world({ bn10: true, homeRam: 1024 });

    await run(fake, config, 1);

    const first = statusFile(fake);
    expect(first.sleeves).toMatchObject({ state: "launched" });
    expect(first.sleeves?.reason).toMatch(/^launched sleeves\/worker\.ts pid=\d+ ram=73\.40 GB$/);
    expect(first.coordination).toEqual({
      at: first.updatedAt,
      savingFor: null,
      repFactions: [],
      playerFaction: null,
    });
    expect(workerExecs(fake).map((call) => call.args)).toEqual([
      [SLEEVES_WORKER_SCRIPT, "home", 1],
    ]);

    await run(fake, config, 1);

    expect(statusFile(fake).sleeves).toEqual({
      state: "running",
      reason: "sleeves/worker.ts running",
    });
    expect(workerExecs(fake)).toHaveLength(1);
    expect(fake.counters.sleeveCalls).toBe(0);
  });

  it("BN10 with too little home RAM: not-launched with need/free GB, every tick, no exec", async () => {
    const { fake, config } = world({ bn10: true, homeRam: 64 });

    await run(fake, config, 2);

    expect(statusFile(fake).sleeves).toEqual({
      state: "not-launched",
      reason: "need 73.40 GB, free 64.00 GB",
    });
    expect(workerExecs(fake)).toEqual([]);
    expect(
      fake
        .inspect()
        .printLogs.filter(
          (line) => line === "sleeves: not launched — need 73.40 GB, free 64.00 GB",
        ),
    ).toHaveLength(2);
  });
});
