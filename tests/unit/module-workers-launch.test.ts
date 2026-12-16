/**
 * Stocks and Hacknet worker launch/supervision.
 *
 * Both workers are pushed entrypoints, launched once by the orchestrator's
 * action executor when home RAM allows, and killed by the supervisor on bridge
 * restarts. A hot-disabled module never relaunches (the worker exits on its
 * own next cycle).
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import type { Config } from "../../packages/suite/src/config/types";
import {
  HACKNET_WORKER_SCRIPT,
  ensureHacknetWorker,
  planHacknetLaunch,
} from "../../packages/suite/src/hacknet/launch";
import { HACKNET_PATH, STOCKS_PATH } from "../../packages/suite/src/module-status";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import { STATUS_PATH } from "../../packages/suite/src/orchestrator/signal";
import {
  STOCKS_WORKER_SCRIPT,
  ensureStocksWorker,
  planStocksLaunch,
} from "../../packages/suite/src/stocks/launch";
import { WORKER_SCRIPTS, killWorkerScripts } from "../../packages/suite/src/supervisor";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const STOCKS_RAM = 0.1;
const HACKNET_RAM = 0.1;

function setup(config?: Config): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const effective = config ?? base.config;
  const fake = createFakeNs({
    fixture: { ...base, home: { ...base.home, maxRam: 64 } },
    scriptRam: {
      [STOCKS_WORKER_SCRIPT]: STOCKS_RAM,
      [HACKNET_WORKER_SCRIPT]: HACKNET_RAM,
    },
  });
  fake.fs.seed(STOCKS_WORKER_SCRIPT, "// bundled worker");
  fake.fs.seed(HACKNET_WORKER_SCRIPT, "// bundled worker");
  fake.fs.seed(CONFIG_PATH, JSON.stringify(effective));
  return { fake, config: effective };
}

const execsOf = (fake: FakeNsHandle, script: string) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === script);

describe("module worker launch plans", () => {
  it("plans enabled workers only when not running, on home and with enough free RAM", () => {
    const base = loadBn1Fixture("sf4").config;
    const enabled = { stocks: base.stocks, hacknet: base.hacknet };
    const running = { running: true, homeFreeRam: 0, scriptRam: 0 };
    const ready = { running: false, homeFreeRam: 64, scriptRam: 12 };
    const noFile = { running: false, homeFreeRam: 64, scriptRam: 0 };
    const short = { running: false, homeFreeRam: 5, scriptRam: 12 };

    expect(planStocksLaunch(ready, enabled)).toEqual({ launch: true });
    expect(planStocksLaunch(running, enabled)).toMatchObject({ launch: false });
    expect(planStocksLaunch(noFile, enabled)).toMatchObject({
      launch: false,
      reason: expect.stringContaining("not on home") as string,
    });
    expect(planStocksLaunch(short, enabled)).toMatchObject({
      launch: false,
      reason: expect.stringContaining("need 12.00 GB, free 5.00 GB") as string,
    });
    expect(planStocksLaunch(ready, { stocks: { ...base.stocks, enabled: false } })).toEqual({
      launch: false,
      reason: "stocks: disabled by config",
    });

    expect(planHacknetLaunch(ready, enabled)).toEqual({ launch: true });
    expect(planHacknetLaunch(running, enabled)).toMatchObject({ launch: false });
    expect(planHacknetLaunch(noFile, enabled)).toMatchObject({
      launch: false,
      reason: expect.stringContaining("not on home") as string,
    });
    expect(planHacknetLaunch(short, enabled)).toMatchObject({
      launch: false,
      reason: expect.stringContaining("need 12.00 GB, free 5.00 GB") as string,
    });
    expect(planHacknetLaunch(ready, { hacknet: { ...base.hacknet, enabled: false } })).toEqual({
      launch: false,
      reason: "hacknet: disabled by config",
    });
  });
});

describe("ensure module workers", () => {
  it("execs stocks and hacknet workers once and stays quiet while they run", () => {
    const { fake, config } = setup();

    const stocks = ensureStocksWorker(fake.ns, config);
    const hacknet = ensureHacknetWorker(fake.ns, config);
    expect(stocks).toMatchObject({ launched: true });
    expect(hacknet).toMatchObject({ launched: true });
    expect(execsOf(fake, STOCKS_WORKER_SCRIPT).map((call) => call.args)).toEqual([
      [STOCKS_WORKER_SCRIPT, "home", 1],
    ]);
    expect(execsOf(fake, HACKNET_WORKER_SCRIPT).map((call) => call.args)).toEqual([
      [HACKNET_WORKER_SCRIPT, "home", 1],
    ]);
    const printsBefore = fake.inspect().printLogs.length;
    expect(ensureStocksWorker(fake.ns, config)).toMatchObject({ launched: false });
    expect(ensureHacknetWorker(fake.ns, config)).toMatchObject({ launched: false });
    expect(fake.inspect().printLogs.length).toBe(printsBefore);
    expect(execsOf(fake, STOCKS_WORKER_SCRIPT)).toHaveLength(1);
    expect(execsOf(fake, HACKNET_WORKER_SCRIPT)).toHaveLength(1);
  });

  it("logs need/free RAM on every refusal and never execs", () => {
    const base = loadBn1Fixture("sf4");
    const fake = createFakeNs({
      fixture: { ...base, home: { ...base.home, maxRam: 1 } },
      scriptRam: {
        [STOCKS_WORKER_SCRIPT]: 12,
        [HACKNET_WORKER_SCRIPT]: 8,
      },
    });
    fake.fs.seed(STOCKS_WORKER_SCRIPT, "// bundled worker");
    fake.fs.seed(HACKNET_WORKER_SCRIPT, "// bundled worker");

    ensureStocksWorker(fake.ns, base.config);
    ensureHacknetWorker(fake.ns, base.config);

    expect(execsOf(fake, STOCKS_WORKER_SCRIPT)).toHaveLength(0);
    expect(execsOf(fake, HACKNET_WORKER_SCRIPT)).toHaveLength(0);
    expect(fake.inspect().printLogs).toContain(
      "stocks: not launched — need 12.00 GB, free 1.00 GB",
    );
    expect(fake.inspect().printLogs).toContain(
      "hacknet: not launched — need 8.00 GB, free 1.00 GB",
    );
  });

  it("honours a hot-disabled module in /data/config.json without touching ps/getScriptRam", () => {
    const base = loadBn1Fixture("sf4");
    const { fake } = setup({
      ...base.config,
      stocks: { ...base.config.stocks, enabled: false },
      hacknet: { ...base.config.hacknet, enabled: false },
    });
    const before = fake.calls.length;

    expect(ensureStocksWorker(fake.ns, base.config).launched).toBe(false);
    expect(ensureHacknetWorker(fake.ns, base.config).launched).toBe(false);
    const methods = fake.calls.slice(before).map((call) => call.method);
    expect(methods).not.toContain("ps");
    expect(methods).not.toContain("getScriptRam");
    expect(methods).not.toContain("exec");
    expect(execsOf(fake, STOCKS_WORKER_SCRIPT)).toHaveLength(0);
    expect(execsOf(fake, HACKNET_WORKER_SCRIPT)).toHaveLength(0);
  });
});

describe("orchestrator launch and supervisor restart", () => {
  it("the orchestrator action loop launches both workers once across ticks", async () => {
    const { fake, config } = setup();
    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "module-launch",
      now: () => fake.clock.now(),
      maxTicks: 2,
      sleep: async (ms) => {
        await fake.clock.advance(ms);
      },
    });

    expect(execsOf(fake, STOCKS_WORKER_SCRIPT)).toHaveLength(1);
    expect(execsOf(fake, HACKNET_WORKER_SCRIPT)).toHaveLength(1);
  });

  it("cold-disabled modules never merge stale module status slices", async () => {
    const base = loadBn1Fixture("sf4");
    const config: Config = {
      ...base.config,
      stocks: { ...base.config.stocks, enabled: false },
      hacknet: { ...base.config.hacknet, enabled: false },
    };
    const { fake } = setup(config);
    const staleStocks = JSON.stringify({
      version: 1,
      state: { tuning: {} },
      status: { access: "4s", openPositions: 0, totalPnl: 0, halted: false },
    });
    const staleHacknet = JSON.stringify({
      version: 1,
      status: { mode: "nodes", count: 1, max: null },
    });
    fake.fs.seed(STOCKS_PATH, staleStocks);
    fake.fs.seed(HACKNET_PATH, staleHacknet);

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "disabled-stale-slices",
      now: () => fake.clock.now(),
      maxTicks: 1,
      sleep: async (ms) => {
        await fake.clock.advance(ms);
      },
    });

    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(status).not.toHaveProperty("stocks");
    expect(status).not.toHaveProperty("hacknet");
    // The orchestrator never rewrites module-owned files while filtering.
    expect(fake.fs.read(STOCKS_PATH)).toBe(staleStocks);
    expect(fake.fs.read(HACKNET_PATH)).toBe(staleHacknet);
  });

  it("hot-enabling modules in runtime config merges their slices even with disabled startup config", async () => {
    const base = loadBn1Fixture("sf4");
    const startupDisabled: Config = {
      ...base.config,
      stocks: { ...base.config.stocks, enabled: false },
      hacknet: { ...base.config.hacknet, enabled: false },
    };
    const { fake } = setup(startupDisabled);
    const runtimeEnabled: Config = {
      ...startupDisabled,
      stocks: { ...startupDisabled.stocks, enabled: true },
      hacknet: { ...startupDisabled.hacknet, enabled: true },
    };
    fake.fs.seed(CONFIG_PATH, JSON.stringify(runtimeEnabled));
    fake.fs.seed(
      STOCKS_PATH,
      JSON.stringify({
        version: 1,
        state: { tuning: {} },
        status: { access: "4s", openPositions: 0, totalPnl: 0, halted: false },
      }),
    );
    fake.fs.seed(
      HACKNET_PATH,
      JSON.stringify({ version: 1, status: { mode: "nodes", count: 1, max: null } }),
    );

    await runOrchestrator({
      ns: fake.ns,
      config: startupDisabled,
      runId: "hot-enable-slices",
      now: () => fake.clock.now(),
      maxTicks: 1,
      sleep: async (ms) => {
        await fake.clock.advance(ms);
      },
    });

    expect(execsOf(fake, STOCKS_WORKER_SCRIPT)).toHaveLength(1);
    expect(execsOf(fake, HACKNET_WORKER_SCRIPT)).toHaveLength(1);
    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as Record<string, unknown>;
    expect(status["stocks"]).toMatchObject({ access: "4s" });
    expect(status["hacknet"]).toMatchObject({ mode: "nodes", count: 1 });
  });

  it("supervisor kills both new workers on restart", () => {
    expect(WORKER_SCRIPTS).toContain(STOCKS_WORKER_SCRIPT);
    expect(WORKER_SCRIPTS).toContain(HACKNET_WORKER_SCRIPT);
    const killed: string[] = [];
    const count = killWorkerScripts({
      kill: (script: string, host: string) => {
        if (host !== "home") {
          return false;
        }
        killed.push(script);
        return true;
      },
    });
    expect(count).toBe(WORKER_SCRIPTS.length);
    expect(killed).toContain(STOCKS_WORKER_SCRIPT);
    expect(killed).toContain(HACKNET_WORKER_SCRIPT);
  });
});
