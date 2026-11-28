/**
 * H5 (spec § 4.3, § 14.2, § 14.7): the contracts worker loop and its launch
 * from `main.ts`. The worker reads the same `/data/config.json` as main via
 * `config/load.ts`, persists `/data/contracts.json` every cycle and sleeps
 * `contracts.scanIntervalMs`; the launch is a pure plan plus a thin reader.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH, loadConfigFile } from "../../packages/suite/src/config/load";
import type { Config } from "../../packages/suite/src/config/types";
import {
  CONTRACTS_WORKER_SCRIPT,
  ensureContractsWorker,
  planContractsLaunch,
} from "../../packages/suite/src/contracts/launch";
import { CONTRACTS_PATH } from "../../packages/suite/src/contracts/state";
import type { ContractsStatus } from "../../packages/suite/src/contracts/types";
import {
  runContractsWorker,
  type ContractsWorkerNs,
} from "../../packages/suite/src/contracts/worker";
import fixtureJson from "../../packages/suite/src/testing/data/contracts-v3.0.1.json";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const WORKER_RAM = 24.1;

function setup(homeRam = 64): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const fake = createFakeNs({
    fixture: { ...base, home: { ...base.home, maxRam: homeRam } },
    scriptRam: { [CONTRACTS_WORKER_SCRIPT]: WORKER_RAM },
  });
  return { fake, config: base.config };
}

/** The fake NS with `sleep` recorded and turned into game time. */
function workerNs(fake: FakeNsHandle, sleeps: number[]): ContractsWorkerNs {
  return new Proxy(fake.ns as unknown as ContractsWorkerNs, {
    get(target, prop, receiver) {
      if (prop === "sleep") {
        return (ms: number) => {
          sleeps.push(ms);
          return fake.clock.advance(ms);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

describe("contracts worker loop", () => {
  it("runs a cycle per scanIntervalMs from /data/config.json and persists /data/contracts.json", async () => {
    const { fake, config } = setup();
    const tuned = { ...config, contracts: { ...config.contracts, scanIntervalMs: 30_000 } };
    fake.fs.seed(CONFIG_PATH, JSON.stringify(tuned));
    fake.mutate.addContract({
      host: "n00dles",
      file: "x.cct",
      type: "Totally New Type",
      data: 0,
      answer: 0,
    });
    const sleeps: number[] = [];

    const run = await runContractsWorker(workerNs(fake, sleeps), {
      maxCycles: 3,
      now: () => fake.clock.now(),
    });

    expect(run.cycles).toBe(3);
    expect(sleeps).toEqual([30_000, 30_000]);
    const status = JSON.parse(fake.fs.read(CONTRACTS_PATH)) as ContractsStatus;
    expect(status.version).toBe(1);
    expect(status.skipped).toEqual([
      expect.objectContaining({ file: "x.cct", reason: "unknown type Totally New Type", at: 0 }),
    ]);
    expect(status.lastCycle).toMatchObject({
      at: 60_000,
      scanned: 1,
      attempted: 0,
      skippedUnknown: 0,
    });
    expect(
      fake.inspect().printLogs.filter((line) => line.startsWith("contracts: cycle")),
    ).toHaveLength(3);
  });

  it("starts empty from a corrupt contracts file, warns, and overwrites it with valid state", async () => {
    const { fake } = setup();
    fake.fs.seed(CONTRACTS_PATH, "{corrupt");

    await runContractsWorker(workerNs(fake, []), { maxCycles: 1, now: () => 7 });

    expect(fake.inspect().printLogs).toContainEqual(
      expect.stringMatching(/^WARN contracts: \/data\/contracts\.json is not valid JSON/),
    );
    expect(JSON.parse(fake.fs.read(CONTRACTS_PATH))).toMatchObject({
      version: 1,
      skipped: [],
      lastCycle: { at: 7 },
    });
    expect(fake.fs.deletionAttempts()).toEqual([]);
  });

  it("exits without touching contracts when the config disables the module", async () => {
    const { fake, config } = setup();
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, contracts: { ...config.contracts, enabled: false } }),
    );

    const run = await runContractsWorker(workerNs(fake, []), { maxCycles: 5 });

    expect(run.cycles).toBe(0);
    expect(fake.calls.some((call) => call.method.startsWith("codingcontract."))).toBe(false);
    expect(fake.inspect().printLogs).toContain("contracts: disabled by config; worker exiting");
  });
});

describe("loadConfigFile (shared by main and the worker)", () => {
  it("merges the operator's file over defaults and falls back with a warning", () => {
    const files = new Map<string, string>();
    const io = {
      fileExists: (path: string) => files.has(path),
      read: (path: string) => files.get(path) ?? "",
    };
    expect(loadConfigFile(io).warnings[0]).toMatch(/no \/data\/config\.json/);
    files.set(CONFIG_PATH, "{oops");
    expect(loadConfigFile(io).warnings[0]).toMatch(/not valid JSON/);
    files.set(CONFIG_PATH, JSON.stringify({ contracts: { scanIntervalMs: 12_345 } }));
    const loaded = loadConfigFile(io);
    expect(loaded.config.contracts).toEqual({
      enabled: true,
      scanIntervalMs: 12_345,
      minTriesRemaining: 1,
    });
  });
});

describe("planContractsLaunch (pure)", () => {
  const { config } = setup();
  const plan = (running: boolean, homeFreeRam: number, scriptRam: number, c = config) =>
    planContractsLaunch({ running, homeFreeRam, scriptRam }, c);

  it("launches when not running and free RAM covers the script, exactly at the boundary too", () => {
    expect(plan(false, 64, WORKER_RAM)).toEqual({ launch: true });
    expect(plan(false, WORKER_RAM, WORKER_RAM)).toEqual({ launch: true });
  });

  it("refuses with a reason naming need and free GB when RAM is short", () => {
    expect(plan(false, 8, WORKER_RAM)).toEqual({
      launch: false,
      reason: "contracts: not launched — need 24.10 GB, free 8.00 GB",
    });
  });

  it("refuses when already running, when the script is missing, and when disabled", () => {
    expect(plan(true, 64, WORKER_RAM)).toMatchObject({ launch: false, reason: /already running/ });
    expect(plan(false, 64, 0)).toMatchObject({ launch: false, reason: /is not on home/ });
    const disabled = { ...config, contracts: { ...config.contracts, enabled: false } };
    expect(plan(false, 64, WORKER_RAM, disabled)).toMatchObject({ launch: false });
  });
});

describe("ensureContractsWorker", () => {
  it("execs the worker once with one thread on home, then stays quiet while it runs", () => {
    const { fake, config } = setup(64);
    fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundle");

    const first = ensureContractsWorker(fake.ns, config);
    const second = ensureContractsWorker(fake.ns, config);

    expect(first).toMatchObject({ launched: true });
    expect(second).toMatchObject({ launched: false, reason: /already running/ });
    const execs = fake.calls.filter((call) => call.method === "exec");
    expect(execs.map((call) => call.args)).toEqual([[CONTRACTS_WORKER_SCRIPT, "home", 1]]);
    expect(fake.inspect().procs.map((proc) => proc.filename)).toEqual([CONTRACTS_WORKER_SCRIPT]);
    expect(fake.inspect().printLogs).toEqual([
      expect.stringMatching(/^contracts: launched contracts\/worker\.ts pid=\d+ ram=24\.10 GB$/),
    ]);
  });

  it("logs need/free GB and does not exec when home RAM is short", () => {
    const { fake, config } = setup(16);
    fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundle");

    const outcome = ensureContractsWorker(fake.ns, config);

    expect(outcome.launched).toBe(false);
    expect(fake.calls.some((call) => call.method === "exec")).toBe(false);
    expect(fake.inspect().printLogs).toEqual([
      "contracts: not launched — need 24.10 GB, free 16.00 GB",
    ]);
  });

  it("turns a failing read into a logged refusal instead of throwing", () => {
    const base = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture: base, scriptRam: {} });

    const outcome = ensureContractsWorker(fake.ns, base.config);

    expect(outcome.launched).toBe(false);
    expect(fake.inspect().printLogs[0]).toMatch(/^contracts: not launched — launch check failed: /);
  });

  it("only checks the current config file when contracts are disabled", () => {
    const { fake, config } = setup();
    const disabled = { ...config, contracts: { ...config.contracts, enabled: false } };

    ensureContractsWorker(fake.ns, disabled);

    expect(fake.calls).toEqual([{ method: "fileExists", args: [CONFIG_PATH, "home"] }]);
  });

  it("judges enabled from the current /data/config.json over main's startup copy", () => {
    const { fake, config } = setup(64);
    fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundle");
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, contracts: { ...config.contracts, enabled: false } }),
    );

    const outcome = ensureContractsWorker(fake.ns, config);

    expect(outcome).toEqual({ launched: false, reason: "contracts: disabled by config" });
    expect(fake.calls.some((call) => call.method === "exec" || call.method === "ps")).toBe(false);
    expect(fake.inspect().printLogs).toEqual([]);
  });
});

describe("skips survive a worker restart (anti-scenario 4, Iron Law 7)", () => {
  const TYPE = "Minimum Path Sum in a Triangle";
  const reference = (() => {
    const instance = (
      fixtureJson.types as unknown as Record<
        string,
        { instances: { data: unknown; answer: unknown }[] }
      >
    )[TYPE]!.instances[0]!;
    return instance;
  })();

  it("a fresh worker never attempts a contract persisted as a wrong answer", async () => {
    const { fake, config } = setup();
    fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
    // The game would accept the answer now: only the persisted skip stops the attempt.
    fake.mutate.addContract({
      host: "n00dles",
      file: "w.cct",
      type: TYPE,
      ...reference,
      maxTries: 10,
    });
    fake.fs.seed(
      CONTRACTS_PATH,
      JSON.stringify({
        version: 1,
        skipped: [{ host: "n00dles", file: "w.cct", type: TYPE, reason: "wrong answer", at: 1 }],
      }),
    );

    await runContractsWorker(workerNs(fake, []), { maxCycles: 2, now: () => fake.clock.now() });

    expect(fake.calls.filter((call) => call.method === "codingcontract.attempt")).toEqual([]);
    const status = JSON.parse(fake.fs.read(CONTRACTS_PATH)) as ContractsStatus;
    expect(status.skipped).toEqual([
      expect.objectContaining({ file: "w.cct", reason: "wrong answer" }),
    ]);
  });

  it("two worker runs on one game make exactly one attempt on a wrongly answered contract", async () => {
    const { fake, config } = setup();
    fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
    fake.mutate.addContract({
      host: "n00dles",
      file: "w.cct",
      type: TYPE,
      ...reference,
      maxTries: 10,
      checkAnswer: () => false,
    });

    await runContractsWorker(workerNs(fake, []), { maxCycles: 1, now: () => fake.clock.now() });
    await runContractsWorker(workerNs(fake, []), { maxCycles: 2, now: () => fake.clock.now() });

    expect(fake.calls.filter((call) => call.method === "codingcontract.attempt")).toHaveLength(1);
  });
});
