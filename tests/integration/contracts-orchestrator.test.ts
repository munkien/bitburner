/**
 * H5 integration (spec § 9 criterion 7, contracts half): the production loop —
 * `runOrchestrator` with the production executor, as `main.ts` runs it — starts
 * `contracts/worker.ts` on home once when free RAM covers the script, and logs
 * `contracts: not launched — need X GB, free Y GB` on the print channel every
 * tick when it does not. A worker started by an earlier tick is not relaunched.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import type { Config } from "../../packages/suite/src/config/types";
import { CONTRACTS_WORKER_SCRIPT } from "../../packages/suite/src/contracts/launch";
import { HACKNET_WORKER_SCRIPT } from "../../packages/suite/src/hacknet/launch";
import {
  runContractsWorker,
  type ContractsWorkerNs,
} from "../../packages/suite/src/contracts/worker";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const WORKER_RAM = 24.1;

/** sf4 BN1 profile with no servers or money: only the launch can touch home. */
function world(homeRam: number): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const fake = createFakeNs({
    fixture: {
      ...base,
      servers: [],
      home: { ...base.home, neighbors: [], maxRam: homeRam },
      player: { ...base.player, money: 0 },
    },
    scriptRam: { [CONTRACTS_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: base.config };
}

async function tick(fake: FakeNsHandle, config: Config, ticks: number): Promise<void> {
  await runOrchestrator({
    ns: fake.ns,
    config,
    runId: "contracts-integration",
    now: () => fake.clock.now(),
    maxTicks: ticks,
    tickDelayMs: 1_000,
    executor: createActionExecutor(fake.ns, { config }),
    sleep: (ms) => fake.clock.advance(ms),
  });
}

const execsOfWorker = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === CONTRACTS_WORKER_SCRIPT);

describe("main launches the contracts worker", () => {
  it("execs contracts/worker.ts once across ticks when home RAM allows", async () => {
    const { fake, config } = world(64);

    await tick(fake, config, 3);

    expect(execsOfWorker(fake).map((call) => call.args)).toEqual([
      [CONTRACTS_WORKER_SCRIPT, "home", 1],
    ]);
    expect(fake.inspect().procs).toEqual([
      expect.objectContaining({ filename: CONTRACTS_WORKER_SCRIPT, host: "home", threads: 1 }),
    ]);
    expect(
      fake.inspect().printLogs.filter((line) => line.startsWith("contracts: launched")),
    ).toHaveLength(1);
  });

  it("logs need/free GB on every tick and never execs when home RAM is short", async () => {
    const { fake, config } = world(8);

    await tick(fake, config, 2);

    expect(execsOfWorker(fake)).toHaveLength(0);
    expect(
      fake
        .inspect()
        .printLogs.filter(
          (line) => line === "contracts: not launched — need 24.10 GB, free 8.00 GB",
        ),
    ).toHaveLength(2);
    // The refusal is on the print channel (tail main.ts), not the terminal.
    expect(fake.inspect().tprintLogs.some((line) => line.includes("contracts:"))).toBe(false);
  });

  it("makes no launch reads when contracts are disabled", async () => {
    const { fake, config } = world(64);
    const disabled = { ...config, contracts: { ...config.contracts, enabled: false } };

    await tick(fake, disabled, 2);

    expect(execsOfWorker(fake)).toHaveLength(0);
    expect(
      fake.calls.some(
        (call) => call.method === "getScriptRam" && call.args[0] === CONTRACTS_WORKER_SCRIPT,
      ),
    ).toBe(false);
  });
});

/**
 * The game side of the worker: while its process is alive it runs one cycle
 * per main tick; when that cycle returns without running (the config disabled
 * the module) the script has ended, so its process goes away.
 */
async function runLiveWorker(fake: FakeNsHandle): Promise<void> {
  const proc = fake.inspect().procs.find((p) => p.filename === CONTRACTS_WORKER_SCRIPT);
  if (proc === undefined) {
    return;
  }
  const run = await runContractsWorker(fake.ns as unknown as ContractsWorkerNs, {
    maxCycles: 1,
    now: () => fake.clock.now(),
  });
  if (run.cycles === 0) {
    fake.ns.kill(proc.pid);
  }
}

async function ticksWithWorker(fake: FakeNsHandle, config: Config, ticks: number) {
  for (let index = 0; index < ticks; index += 1) {
    await tick(fake, config, 1);
    await runLiveWorker(fake);
  }
}

const withContracts = (config: Config, enabled: boolean): string =>
  JSON.stringify({ ...config, contracts: { ...config.contracts, enabled } });

describe("main and the worker agree on the current config", () => {
  it("a mid-run disable stops the worker without a relaunch loop; re-enabling relaunches once", async () => {
    const { fake, config } = world(64);
    // main loaded `config` (enabled) at startup and never re-reads it.
    fake.fs.seed(CONFIG_PATH, withContracts(config, true));

    await ticksWithWorker(fake, config, 2);
    expect(execsOfWorker(fake)).toHaveLength(1);
    expect(fake.inspect().procs.map((p) => p.filename)).toEqual([CONTRACTS_WORKER_SCRIPT]);

    // Operator disables contracts while main runs with its enabled startup copy.
    fake.fs.seed(CONFIG_PATH, withContracts(config, false));
    const logsBefore = fake.inspect().printLogs.length;
    await ticksWithWorker(fake, config, 5);

    // The worker exited on its next cycle and was never relaunched.
    expect(fake.inspect().procs).toEqual([]);
    expect(execsOfWorker(fake)).toHaveLength(1);
    const disabledLogs = fake.inspect().printLogs.slice(logsBefore);
    expect(disabledLogs.filter((line) => line.startsWith("contracts: launched"))).toEqual([]);
    expect(
      disabledLogs.filter((line) => line === "contracts: disabled by config; worker exiting"),
    ).toHaveLength(1);

    // Re-enabling relaunches exactly once; the live worker then keeps running.
    fake.fs.seed(CONFIG_PATH, withContracts(config, true));
    await ticksWithWorker(fake, config, 3);
    expect(execsOfWorker(fake)).toHaveLength(2);
    expect(fake.inspect().procs.map((p) => p.filename)).toEqual([CONTRACTS_WORKER_SCRIPT]);
  });

  it("re-enabling in the file launches the worker even when main started disabled", async () => {
    const { fake, config } = world(64);
    const disabled = { ...config, contracts: { ...config.contracts, enabled: false } };
    fake.fs.seed(CONFIG_PATH, withContracts(config, false));

    await ticksWithWorker(fake, disabled, 2);
    expect(execsOfWorker(fake)).toHaveLength(0);

    fake.fs.seed(CONFIG_PATH, withContracts(config, true));
    await ticksWithWorker(fake, disabled, 2);
    expect(execsOfWorker(fake)).toHaveLength(1);
  });
});

describe("the contracts launch runs after the hacknet worker launch", () => {
  it("execs the hacknet worker before the contracts worker on the same tick", async () => {
    const base = loadBn1Fixture("sf4");
    const fake = createFakeNs({
      fixture: {
        ...base,
        servers: [],
        home: { ...base.home, neighbors: [], maxRam: 64 },
        player: { ...base.player, money: 12_000_000 },
      },
      scriptRam: {
        [CONTRACTS_WORKER_SCRIPT]: WORKER_RAM,
        [HACKNET_WORKER_SCRIPT]: 0.1,
      },
    });
    fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundled worker");
    fake.fs.seed(HACKNET_WORKER_SCRIPT, "// bundled worker");

    await tick(fake, base.config, 1);

    const execIndex = (script: string): number =>
      fake.calls.findIndex((call) => call.method === "exec" && call.args[0] === script);
    expect(execIndex(HACKNET_WORKER_SCRIPT)).toBeGreaterThanOrEqual(0);
    expect(execIndex(CONTRACTS_WORKER_SCRIPT)).toBeGreaterThan(execIndex(HACKNET_WORKER_SCRIPT));
  });
});
