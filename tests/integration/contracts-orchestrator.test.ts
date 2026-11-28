/**
 * H5 integration (spec § 9 criterion 7, contracts half): the production loop —
 * `runOrchestrator` with the production executor, as `main.ts` runs it — starts
 * `contracts/worker.ts` on home once when free RAM covers the script, and logs
 * `contracts: not launched — need X GB, free Y GB` on the print channel every
 * tick when it does not. A worker started by an earlier tick is not relaunched.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types";
import { CONTRACTS_WORKER_SCRIPT } from "../../packages/suite/src/contracts/launch";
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
