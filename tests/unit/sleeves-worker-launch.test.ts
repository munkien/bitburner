/**
 * S4 (spec § 4.1, § 4.4, § 7.1): the sleeves worker launcher `main.ts` runs
 * once per tick. A pure plan (disabled → unavailable → running → not on home →
 * need/free RAM) plus a thin reader that checks access through
 * `getResetInfo()` *before* any other read, never throws, and makes zero
 * `ns.sleeve` calls in every case — the worker is the only sleeve caller.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import type { Config } from "../../packages/suite/src/config/types";
import type { ResetInfoView } from "../../packages/suite/src/orchestrator/ns";
import {
  SLEEVES_WORKER_SCRIPT,
  currentSleevesConfig,
  ensureSleevesWorker,
  hasSleeveAccess,
  planSleevesLaunch,
  sleevesEnablement,
  type SleevesLaunchObservation,
} from "../../packages/suite/src/sleeves/launch";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import {
  loadBn1Fixture,
  withSleeveWorld,
  type FixtureSleeveWorld,
} from "../../packages/suite/src/testing/fixtures";

const WORKER_RAM = 73.2;

const view = (currentNode: number, sf10 = 0): ResetInfoView => ({
  currentNode,
  lastAugReset: 0,
  lastNodeReset: 0,
  ownedSF: sf10 > 0 ? new Map([[10, sf10]]) : new Map(),
});

const observation = (over: Partial<SleevesLaunchObservation> = {}): SleevesLaunchObservation => ({
  enabled: true,
  access: view(10),
  running: false,
  homeFreeRam: 128,
  scriptRam: WORKER_RAM,
  ...over,
});

function setup(
  world: FixtureSleeveWorld | undefined,
  homeRam = 128,
): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const fixture = world === undefined ? base : withSleeveWorld(base, world);
  const fake = createFakeNs({
    fixture: { ...fixture, home: { ...fixture.home, maxRam: homeRam } },
    scriptRam: { [SLEEVES_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: base.config };
}

const BN10: FixtureSleeveWorld = { bitNode: 10, sourceFile10: 0, sleeves: [{ shock: 100 }] };

const sleeveCalls = (fake: FakeNsHandle) =>
  fake.calls.filter(
    (call) =>
      call.method.startsWith("sleeve.") ||
      call.method.startsWith("bladeburner.") ||
      call.method.startsWith("gang."),
  );
const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === SLEEVES_WORKER_SCRIPT);

describe("hasSleeveAccess (game canAccessBitNodeFeature(10))", () => {
  it("is true in BitNode 10 or with an active SF10 level, false otherwise", () => {
    expect(hasSleeveAccess(view(10))).toBe(true);
    expect(hasSleeveAccess(view(1, 1))).toBe(true);
    expect(hasSleeveAccess(view(1))).toBe(false);
    expect(hasSleeveAccess(view(9, 0))).toBe(false);
  });
});

describe("planSleevesLaunch", () => {
  it("launches when enabled, accessible, not running and home has the script's RAM", () => {
    expect(planSleevesLaunch(observation())).toEqual({ launch: true });
    expect(planSleevesLaunch(observation({ homeFreeRam: WORKER_RAM }))).toEqual({ launch: true });
  });

  it("refuses disabled first, even without access", () => {
    expect(planSleevesLaunch(observation({ enabled: false, access: view(1) }))).toEqual({
      launch: false,
      state: "disabled",
      reason: "sleeves.enabled is false",
    });
  });

  it("refuses without access, naming the BitNode and the SF10 level", () => {
    expect(planSleevesLaunch(observation({ access: view(1) }))).toEqual({
      launch: false,
      state: "unavailable",
      reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    });
  });

  it("reports a running worker as running", () => {
    expect(planSleevesLaunch(observation({ running: true }))).toEqual({
      launch: false,
      state: "running",
      reason: "sleeves/worker.ts running",
    });
  });

  it("refuses when the script is not on home (getScriptRam 0)", () => {
    expect(planSleevesLaunch(observation({ scriptRam: 0 }))).toEqual({
      launch: false,
      state: "not-launched",
      reason: "sleeves/worker.ts is not on home",
    });
  });

  it("refuses with need/free GB when home RAM is short", () => {
    expect(planSleevesLaunch(observation({ homeFreeRam: 50 }))).toEqual({
      launch: false,
      state: "not-launched",
      reason: "need 73.20 GB, free 50.00 GB",
    });
  });
});

function withOverrides(
  config: Config,
  enabled: boolean,
  bitnodeOverrides: Config["sleeves"]["bitnodeOverrides"],
): Config {
  return { ...config, sleeves: { ...config.sleeves, enabled, bitnodeOverrides } };
}

describe("sleevesEnablement (spec § 5.2 override of sleeves.enabled)", () => {
  const sleeves = (enabled: boolean, overrides: unknown): Config["sleeves"] =>
    ({
      ...loadBn1Fixture("sf4").config.sleeves,
      enabled,
      bitnodeOverrides: overrides,
    }) as Config["sleeves"];

  it("a boolean override for the current node replaces the base value", () => {
    expect(sleevesEnablement(sleeves(true, { "10": { enabled: false } }), 10)).toEqual({
      enabled: false,
      reason: "sleeves.bitnodeOverrides.10.enabled is false",
    });
    expect(sleevesEnablement(sleeves(false, { "10": { enabled: true } }), 10)).toEqual({
      enabled: true,
      reason: "sleeves.bitnodeOverrides.10.enabled is true",
    });
  });

  it("falls back to the base value without a usable override", () => {
    const base = { enabled: false, reason: "sleeves.enabled is false" };
    expect(sleevesEnablement(sleeves(false, {}), 10)).toEqual(base);
    expect(sleevesEnablement(sleeves(false, { "8": { enabled: true } }), 10)).toEqual(base);
    expect(sleevesEnablement(sleeves(false, { "10": { enabled: true } }), null)).toEqual(base);
    // Malformed overrides are ignored, as the worker's resolver drops them.
    expect(sleevesEnablement(sleeves(false, { "10": { enabled: "yes" } }), 10)).toEqual(base);
    expect(sleevesEnablement(sleeves(false, { "10": true }), 10)).toEqual(base);
    expect(sleevesEnablement(sleeves(false, [{ enabled: true }]), 10)).toEqual(base);
    expect(sleevesEnablement(sleeves(true, { "10": { reserve: 5 } }), 10)).toEqual({
      enabled: true,
      reason: "sleeves.enabled is true",
    });
  });
});

describe("currentSleevesConfig", () => {
  it("prefers /data/config.json over main's startup copy, so a mid-run disable is seen", () => {
    const { fake, config } = setup(BN10);
    expect(currentSleevesConfig(fake.ns, config).enabled).toBe(true);
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, sleeves: { ...config.sleeves, enabled: false } }),
    );
    expect(currentSleevesConfig(fake.ns, config).enabled).toBe(false);
  });
});

describe("ensureSleevesWorker over the fake", () => {
  it("BN10 with RAM: execs the worker once with one thread and logs the launch", () => {
    const { fake, config } = setup(BN10);

    const result = ensureSleevesWorker(fake.ns, config);

    expect(result).toEqual({
      state: "launched",
      pid: expect.any(Number) as number,
      reason: expect.stringMatching(
        /^launched sleeves\/worker\.ts pid=\d+ ram=73\.20 GB$/,
      ) as string,
    });
    expect(result.pid).toBeGreaterThan(0);
    expect(workerExecs(fake).map((call) => call.args)).toEqual([
      [SLEEVES_WORKER_SCRIPT, "home", 1],
    ]);
    expect(fake.inspect().printLogs.filter((l) => l.startsWith("sleeves: launched"))).toHaveLength(
      1,
    );
    expect(sleeveCalls(fake)).toEqual([]);
  });

  it("a running worker is the quiet steady state: state running, no exec, no print", () => {
    const { fake, config } = setup(BN10);
    ensureSleevesWorker(fake.ns, config);
    const printsBefore = fake.inspect().printLogs.length;

    const second = ensureSleevesWorker(fake.ns, config);

    expect(second).toEqual({ state: "running", reason: "sleeves/worker.ts running" });
    expect(workerExecs(fake)).toHaveLength(1);
    expect(fake.inspect().printLogs.length).toBe(printsBefore);
  });

  it("SF10 outside BN10 also has access and launches", () => {
    const { fake, config } = setup({ bitNode: 1, sourceFile10: 1, sleeves: [{ shock: 0 }] });
    expect(ensureSleevesWorker(fake.ns, config).state).toBe("launched");
  });

  it("BN1 without SF10: unavailable after one getResetInfo read, no ps/exec, no sleeve call", () => {
    const { fake, config } = setup(undefined);

    const result = ensureSleevesWorker(fake.ns, config);

    expect(result).toEqual({
      state: "unavailable",
      reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    });
    expect(fake.calls.map((call) => call.method)).toEqual(["fileExists", "getResetInfo"]);
    expect(fake.counters.sleeveCalls).toBe(0);
  });

  it("disabled: only the BitNode read (for its override), no ps/RAM/exec, no sleeve call", () => {
    const { fake, config } = setup(BN10);
    const disabled = { ...config, sleeves: { ...config.sleeves, enabled: false } };

    expect(ensureSleevesWorker(fake.ns, disabled)).toEqual({
      state: "disabled",
      reason: "sleeves.enabled is false",
    });
    expect(fake.calls.map((call) => call.method)).toEqual(["fileExists", "getResetInfo"]);
    expect(workerExecs(fake)).toEqual([]);
    expect(fake.counters.sleeveCalls).toBe(0);
  });

  it("override false for the current BitNode: disabled with the override's reason, no exec", () => {
    const { fake, config } = setup(BN10);
    const overridden = withOverrides(config, true, { "10": { enabled: false } });

    expect(ensureSleevesWorker(fake.ns, overridden)).toEqual({
      state: "disabled",
      reason: "sleeves.bitnodeOverrides.10.enabled is false",
    });
    expect(fake.calls.map((call) => call.method)).toEqual(["fileExists", "getResetInfo"]);
    expect(workerExecs(fake)).toEqual([]);
    expect(fake.inspect().printLogs.some((line) => line.startsWith("sleeves:"))).toBe(false);
  });

  it("override true for the current BitNode launches even when the base is off", () => {
    const { fake, config } = setup(BN10);
    const overridden = withOverrides(config, false, { "10": { enabled: true } });

    expect(ensureSleevesWorker(fake.ns, overridden)).toMatchObject({ state: "launched" });
    expect(workerExecs(fake).map((call) => call.args)).toEqual([
      [SLEEVES_WORKER_SCRIPT, "home", 1],
    ]);
  });

  it("an override for another BitNode does not apply", () => {
    const { fake, config } = setup(BN10);

    expect(
      ensureSleevesWorker(fake.ns, withOverrides(config, true, { "8": { enabled: false } })).state,
    ).toBe("launched");
    const other = setup(BN10);
    expect(
      ensureSleevesWorker(
        other.fake.ns,
        withOverrides(other.config, false, { "8": { enabled: true } }),
      ),
    ).toEqual({ state: "disabled", reason: "sleeves.enabled is false" });
    expect(workerExecs(other.fake)).toEqual([]);
  });

  it("a mid-run override written to /data/config.json is honoured over main's startup copy", () => {
    const { fake, config } = setup(BN10);
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify(withOverrides(config, true, { "10": { enabled: false } })),
    );

    expect(ensureSleevesWorker(fake.ns, config)).toEqual({
      state: "disabled",
      reason: "sleeves.bitnodeOverrides.10.enabled is false",
    });
    expect(workerExecs(fake)).toEqual([]);
  });

  it("exec returning pid 0 is reported as not launched, with the RAM numbers, and logged", () => {
    const { fake, config } = setup(BN10);
    const execArgs: unknown[][] = [];
    const zeroPid = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "exec") {
          return (...args: unknown[]) => {
            execArgs.push(args);
            return 0;
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });

    const result = ensureSleevesWorker(zeroPid, config);

    expect(result).toEqual({
      state: "not-launched",
      reason: "exec returned 0 (need 73.20 GB, free 128.00 GB)",
    });
    expect(result.pid).toBeUndefined();
    expect(execArgs).toEqual([[SLEEVES_WORKER_SCRIPT, "home", 1]]);
    expect(fake.inspect().printLogs).toContain(
      "sleeves: not launched — exec returned 0 (need 73.20 GB, free 128.00 GB)",
    );
    expect(fake.inspect().printLogs.some((line) => line.startsWith("sleeves: launched"))).toBe(
      false,
    );
  });

  it("short home RAM: not-launched with need/free GB, logged on the print channel", () => {
    const { fake, config } = setup(BN10, 64);

    expect(ensureSleevesWorker(fake.ns, config)).toEqual({
      state: "not-launched",
      reason: "need 73.20 GB, free 64.00 GB",
    });
    expect(fake.inspect().printLogs).toContain(
      "sleeves: not launched — need 73.20 GB, free 64.00 GB",
    );
    expect(workerExecs(fake)).toEqual([]);
  });

  it("never throws: a throwing getResetInfo is unavailable, a throwing exec is not-launched", () => {
    const { fake, config } = setup(BN10);
    const throwing = (member: string) =>
      new Proxy(fake.ns, {
        get(target, prop, receiver) {
          if (prop === member) {
            return () => {
              throw new Error(`${member} boom`);
            };
          }
          return Reflect.get(target, prop, receiver) as unknown;
        },
      });

    expect(ensureSleevesWorker(throwing("getResetInfo"), config)).toEqual({
      state: "unavailable",
      reason: "getResetInfo failed: getResetInfo boom",
    });
    // A base-disabled module stays disabled when the BitNode cannot be read.
    expect(
      ensureSleevesWorker(throwing("getResetInfo"), {
        ...config,
        sleeves: { ...config.sleeves, enabled: false },
      }),
    ).toEqual({ state: "disabled", reason: "sleeves.enabled is false" });
    expect(ensureSleevesWorker(throwing("exec"), config)).toEqual({
      state: "not-launched",
      reason: "exec threw: exec boom",
    });
    expect(ensureSleevesWorker(throwing("ps"), config)).toEqual({
      state: "not-launched",
      reason: "launch check failed: ps boom",
    });
    expect(workerExecs(fake)).toEqual([]);
  });
});
