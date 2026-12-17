import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import {
  BACKDOOR_WORKER_SCRIPT,
  ensureBackdoorWorker,
  hasSingularityAccess,
  planBackdoorLaunch,
} from "../../packages/suite/src/backdoor/launch";
import {
  discoverNetwork,
  isBackdoorEligible,
  planBackdoorTargets,
  routeFromHome,
} from "../../packages/suite/src/backdoor/plan";
import { runBackdoorCycle } from "../../packages/suite/src/backdoor/run";
import { BACKDOOR_PATH, backdoorStatus } from "../../packages/suite/src/backdoor/state";
import type {
  BackdoorCycleNs,
  BackdoorServerInfo,
  BackdoorStatus,
  BackdoorWorkerNs,
} from "../../packages/suite/src/backdoor/types";
import {
  runBackdoorWorker,
  type BackdoorWorkerRun,
} from "../../packages/suite/src/backdoor/worker";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import type { Decision } from "../../packages/suite/src/orchestrator/types";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, withSleeveWorld } from "../../packages/suite/src/testing/fixtures";
import { GEN1, WORLD_DAEMON, makeObservation } from "./orchestrator-fixtures";

const WORKER_RAM = 71.95;

function setup(kind: "sf4" | "fresh" = "sf4", homeRam = 64) {
  const fixture = loadBn1Fixture(kind);
  const fake = createFakeNs({
    fixture: { ...fixture, home: { ...fixture.home, maxRam: homeRam } },
    scriptRam: { [BACKDOOR_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(BACKDOOR_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: fixture.config };
}

function server(
  hostname: string,
  patch: Partial<BackdoorServerInfo> = {},
): BackdoorServerInfo {
  return {
    hostname,
    hasAdminRights: true,
    purchasedByPlayer: false,
    requiredHackingSkill: 1,
    backdoorInstalled: false,
    ...patch,
  };
}

function workerNs(fake: FakeNsHandle, sleeps: number[]): BackdoorWorkerNs {
  return new Proxy(fake.ns as unknown as BackdoorWorkerNs, {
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

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function runCycle(fake: FakeNsHandle, now = 0) {
  const pending = runBackdoorCycle(fake.ns as unknown as BackdoorCycleNs, now);
  await flush();
  await fake.clock.advance(10_000_000);
  return pending;
}

describe("backdoor planning", () => {
  it("discovers the network from home and reconstructs shortest connection routes", () => {
    const graph: Record<string, string[]> = {
      home: ["b", "a"],
      a: ["home", "c"],
      b: ["home"],
      c: ["a", "target"],
      target: ["c"],
    };
    const discovery = discoverNetwork((host) => graph[host] ?? []);
    expect(discovery.hosts).toEqual(["a", "b", "c", "home", "target"]);
    expect(routeFromHome(discovery, "target")).toEqual(["a", "c", "target"]);
    expect(routeFromHome(discovery, "home")).toEqual([]);
    expect(routeFromHome(discovery, "missing")).toBeUndefined();
  });

  it("selects rooted, in-level, not-yet-backdoored foreign servers and sorts by skill", () => {
    const graph: Record<string, string[]> = {
      home: ["a", "b", "c", "d", "e", "f", "home", "g", "darkweb", "w0r1d_d43m0n"],
      a: ["home"],
      b: ["home"],
      c: ["home"],
      d: ["home"],
      e: ["home"],
      f: ["home"],
      g: ["home"],
      darkweb: ["home"],
      w0r1d_d43m0n: ["home"],
    };
    const discovery = discoverNetwork((host) => graph[host] ?? []);
    const servers = new Map<string, BackdoorServerInfo>([
      ["home", server("home", { purchasedByPlayer: true })],
      ["a", server("a", { requiredHackingSkill: 10 })],
      ["b", server("b", { purchasedByPlayer: true, requiredHackingSkill: 1 })],
      ["c", server("c", { requiredHackingSkill: 200 })],
      ["d", server("d", { requiredHackingSkill: 5, backdoorInstalled: true })],
      ["e", server("e", { requiredHackingSkill: 1, hasAdminRights: false })],
      ["f", server("f", { requiredHackingSkill: 50 })],
      ["g", server("g", { requiredHackingSkill: 20 })],
      ["darkweb", server("darkweb", { requiredHackingSkill: 1 })],
      ["w0r1d_d43m0n", server("w0r1d_d43m0n", { requiredHackingSkill: 1 })],
    ]);
    const targets = planBackdoorTargets(discovery, servers, 100);
    expect(targets.map((target) => target.hostname)).toEqual(["a", "g", "f"]);
    expect(targets[0]?.route).toEqual(["a"]);
    expect(isBackdoorEligible(server("fresh", { requiredHackingSkill: 101 }), 100)).toBe(false);
    expect(isBackdoorEligible(server("fresh", { requiredHackingSkill: 100 }), 100)).toBe(true);
  });
});

describe("fake NS backdoor primitives (v3.0.1 semantics)", () => {
  it("connects only to adjacent, owned or backdoored servers and installs on the current server", async () => {
    const { fake } = setup("sf4");
    fake.mutate.setHacking(100);
    fake.mutate.setServer("joesguns", { hasAdminRights: true });
    fake.mutate.setServer("CSEC", { hasAdminRights: true });
    expect(fake.ns.singularity.connect("CSEC")).toBe(false);
    expect(fake.ns.singularity.connect("joesguns")).toBe(true);
    expect(fake.inspect().currentServer).toBe("joesguns");
    expect(fake.ns.singularity.connect("CSEC")).toBe(true);
    let settled = false;
    const pending = fake.ns.singularity.installBackdoor().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    const delay = fake.ns.getHackTime("CSEC") / 4;
    await fake.clock.advance(delay - 1);
    expect(settled).toBe(false);
    expect(
      fake.inspect().servers.find((entry) => entry.hostname === "CSEC")?.backdoorInstalled,
    ).toBe(false);
    await fake.clock.advance(1);
    await pending;
    expect(settled).toBe(true);
    expect(
      fake.inspect().servers.find((entry) => entry.hostname === "CSEC")?.backdoorInstalled,
    ).toBe(true);
    expect(fake.inspect().currentServer).toBe("CSEC");
    expect(fake.ns.singularity.connect("foodnstuff")).toBe(false);
    expect(fake.ns.singularity.connect("home")).toBe(true);
  });

  it("throws on a singularity-locked save and refuses to backdoor home", async () => {
    const fresh = setup("fresh").fake;
    expect(() => fresh.ns.singularity.connect("home")).toThrow(/Source-File 4/);
    await expect(fresh.ns.singularity.installBackdoor()).rejects.toThrow(/Source-File 4/);
    const sf4 = setup("sf4").fake;
    await expect(sf4.ns.singularity.installBackdoor()).rejects.toThrow(/your server/);

    const bn4Fixture = withSleeveWorld(loadBn1Fixture("fresh"), {
      bitNode: 4,
      sourceFile10: 0,
      sleeves: [],
    });
    const bn4 = createFakeNs({ fixture: bn4Fixture, scriptRam: {} });
    expect(bn4.ns.singularity.connect("home")).toBe(true);
    await expect(bn4.ns.singularity.installBackdoor()).rejects.toThrow(/your server/);
  });

  it("clears installed backdoors on augmentation prestige", async () => {
    const { fake } = setup("sf4");
    fake.mutate.setServer("n00dles", { hasAdminRights: true });
    fake.ns.singularity.connect("n00dles");
    const pending = fake.ns.singularity.installBackdoor();
    await fake.clock.advance(fake.ns.getHackTime("n00dles") / 4 + 1);
    await pending;
    expect(fake.inspect().servers.find((entry) => entry.hostname === "n00dles")?.backdoorInstalled).toBe(
      true,
    );
    fake.ns.singularity.installAugmentations();
    expect(fake.inspect().servers.find((entry) => entry.hostname === "n00dles")?.backdoorInstalled).toBe(
      false,
    );
    expect(fake.inspect().currentServer).toBe("home");
  });
});

describe("backdoor worker cycle", () => {
  it("connects through the shortest path from home and backdoors every eligible rooted server", async () => {
    const { fake } = setup("sf4");
    fake.mutate.setHacking(100);
    for (const host of ["n00dles", "joesguns", "CSEC", "omega-net"]) {
      fake.mutate.setServer(host, { hasAdminRights: true });
    }
    const summary = await runCycle(fake, 123);
    expect(summary.installed).toEqual(["n00dles", "joesguns", "CSEC"]);
    expect(summary.failed).toEqual([]);
    expect(summary.remaining).toEqual([]);
    expect(summary.eligible).toBe(3);
    expect(fake.inspect().currentServer).toBe("home");
    const installed = (hostname: string) =>
      fake.inspect().servers.find((entry) => entry.hostname === hostname)?.backdoorInstalled;
    expect(installed("n00dles")).toBe(true);
    expect(installed("joesguns")).toBe(true);
    expect(installed("CSEC")).toBe(true);
    expect(installed("omega-net")).toBe(false);
    expect(installed("foodnstuff")).toBe(false);
    const calls = fake.calls
      .filter((call) => call.method.startsWith("singularity."))
      .map((call) => [call.method, ...call.args]);
    expect(calls).toEqual([
      ["singularity.connect", "home"],
      ["singularity.connect", "n00dles"],
      ["singularity.installBackdoor"],
      ["singularity.connect", "home"],
      ["singularity.connect", "joesguns"],
      ["singularity.installBackdoor"],
      ["singularity.connect", "home"],
      ["singularity.connect", "joesguns"],
      ["singularity.connect", "CSEC"],
      ["singularity.installBackdoor"],
      ["singularity.connect", "home"],
    ]);
    const logs = fake.inspect().printLogs;
    expect(logs).toContainEqual(
      expect.stringMatching(
        /^backdoor: installed target=CSEC path=home>joesguns>CSEC requiredSkill=54 hacking=100 rule=rooted-and-level-eligible$/,
      ),
    );
    expect(logs.at(-1)).toMatch(/^backdoor: cycle scanned=21 eligible=3 installed=3 failed=0 remaining=0/);
  });

  it("records a failed target and keeps going to the next eligible server", async () => {
    const { fake } = setup("sf4");
    fake.mutate.setHacking(100);
    for (const host of ["n00dles", "foodnstuff"]) {
      fake.mutate.setServer(host, { hasAdminRights: true });
    }
    const raw = fake.ns as unknown as BackdoorCycleNs;
    let failures = 1;
    const ns: BackdoorCycleNs = {
      scan: (host) => raw.scan(host),
      getServer: (host) => raw.getServer(host),
      getHackingLevel: () => raw.getHackingLevel(),
      print: (...args) => raw.print(...args),
      singularity: {
        connect: (host) => raw.singularity.connect(host),
        installBackdoor: async () => {
          if (failures > 0) {
            failures -= 1;
            throw new Error("game refused");
          }
          await raw.singularity.installBackdoor();
        },
      },
    };
    const pending = runBackdoorCycle(ns, 7);
    await flush();
    await fake.clock.advance(10_000_000);
    const summary = await pending;
    expect(summary.installed).toEqual(["n00dles"]);
    expect(summary.failed).toEqual(["foodnstuff"]);
    expect(summary.remaining).toEqual(["foodnstuff"]);
    expect(summary.warnings.join(" ")).toMatch(/reason=game refused/);
    expect(fake.inspect().printLogs.some((line) => line.includes("reason=game refused"))).toBe(true);
    expect(
      fake.inspect().servers.find((entry) => entry.hostname === "n00dles")?.backdoorInstalled,
    ).toBe(true);
    expect(
      fake.inspect().servers.find((entry) => entry.hostname === "foodnstuff")?.backdoorInstalled,
    ).toBe(false);

    const retry = runBackdoorCycle(ns, 8);
    await flush();
    await fake.clock.advance(10_000_000);
    const second = await retry;
    expect(second.installed).toEqual(["foodnstuff"]);
    expect(second.failed).toEqual([]);
    expect(second.remaining).toEqual([]);
    expect(
      fake.inspect().servers.find((entry) => entry.hostname === "foodnstuff")?.backdoorInstalled,
    ).toBe(true);
  });

  it("makes no terminal or singularity calls when there are no eligible targets", async () => {
    const { fake } = setup("sf4");
    const summary = await runCycle(fake, 9);
    expect(summary.eligible).toBe(0);
    expect(summary.installed).toEqual([]);
    expect(fake.calls.filter((call) => call.method.startsWith("singularity."))).toEqual([]);
    expect(fake.inspect().currentServer).toBe("home");
  });

  it("prints and persists discovery warnings instead of dropping them", async () => {
    const { fake } = setup("sf4");
    const raw = fake.ns as unknown as BackdoorCycleNs;
    const ns: BackdoorCycleNs = {
      scan: (host) => raw.scan(host),
      getServer: (host) => {
        if (host === "omega-net") {
          throw new Error("server vanished");
        }
        return raw.getServer(host);
      },
      getHackingLevel: () => raw.getHackingLevel(),
      print: (...args) => raw.print(...args),
      singularity: raw.singularity,
    };
    const summary = await runBackdoorCycle(ns, 11);
    expect(summary.warnings.join(" ")).toMatch(/getServer omega-net failed: server vanished/);
    expect(fake.inspect().printLogs).toContainEqual(
      expect.stringContaining("WARN backdoor: getServer omega-net failed: server vanished"),
    );
  });
});

describe("backdoor worker loop and status file", () => {
  it("runs one cycle per configured scanIntervalMs and writes /data/backdoor.json", async () => {
    const { fake, config } = setup("sf4");
    const tuned = { ...config, backdoor: { enabled: true, scanIntervalMs: 30_000 } };
    fake.fs.seed(CONFIG_PATH, JSON.stringify(tuned));
    fake.mutate.setHacking(10);
    fake.mutate.setServer("n00dles", { hasAdminRights: true });
    const sleeps: number[] = [];
    const pending = runBackdoorWorker(workerNs(fake, sleeps), {
      maxCycles: 2,
      now: () => fake.clock.now(),
    });
    await fake.clock.advance(10_000_000);
    const run = await pending;
    expect(run.cycles).toBe(2);
    expect(sleeps).toEqual([30_000]);
    const status = JSON.parse(fake.fs.read(BACKDOOR_PATH)) as BackdoorStatus;
    expect(status.version).toBe(1);
    expect(status.status.state).toBe("idle");
    expect(status.status.installed).toEqual([]);
    expect(status.status.scanned).toBeGreaterThan(0);
    expect(status.status.lastCycleAt).toBeGreaterThan(0);
  });

  it("exits without touching singularity when disabled in /data/config.json", async () => {
    const { fake, config } = setup("sf4");
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, backdoor: { ...config.backdoor, enabled: false } }),
    );
    const run: BackdoorWorkerRun = await runBackdoorWorker(workerNs(fake, []), { maxCycles: 5 });
    expect(run.cycles).toBe(0);
    expect(fake.calls.some((call) => call.method.startsWith("singularity."))).toBe(false);
    expect(fake.inspect().printLogs).toContain("backdoor: disabled by config; worker exiting");
  });

  it("stops between targets and exits without sleeping when disabled mid-cycle", async () => {
    const { fake, config } = setup("sf4");
    const tuned = { ...config, backdoor: { enabled: true, scanIntervalMs: 30_000 } };
    fake.fs.seed(CONFIG_PATH, JSON.stringify(tuned));
    fake.mutate.setHacking(10);
    for (const host of ["n00dles", "foodnstuff"]) {
      fake.mutate.setServer(host, { hasAdminRights: true });
    }
    const sleeps: number[] = [];
    const base = workerNs(fake, sleeps);
    const ns = new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === "singularity") {
          return {
            connect: (host: string) => fake.ns.singularity.connect(host),
            installBackdoor: async () => {
              await fake.ns.singularity.installBackdoor();
              fake.fs.seed(
                CONFIG_PATH,
                JSON.stringify({
                  ...config,
                  backdoor: { enabled: false, scanIntervalMs: 30_000 },
                }),
              );
            },
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as BackdoorWorkerNs;
    const pending = runBackdoorWorker(ns, {
      maxCycles: 5,
      now: () => fake.clock.now(),
    });
    await flush();
    await fake.clock.advance(10_000_000);
    const run = await pending;
    expect(run.cycles).toBe(1);
    expect(sleeps).toEqual([]);
    expect(fake.inspect().printLogs).toContain("backdoor: disabled by config; worker exiting");
    const backdoored = fake
      .inspect()
      .servers.filter((entry) => entry.backdoorInstalled)
      .map((entry) => entry.hostname);
    expect(backdoored).toEqual(["foodnstuff"]);
  });

  it("maps a cycle summary to a compact status record", () => {
    expect(
      backdoorStatus({
        at: 5,
        scanned: 2,
        eligible: 1,
        installed: ["a"],
        failed: [],
        remaining: [],
        warnings: [],
      }),
    ).toEqual({
      state: "idle",
      scanned: 2,
      eligible: 1,
      installed: ["a"],
      failed: [],
      remaining: [],
      lastCycleAt: 5,
    });
    expect(
      backdoorStatus({
        at: 6,
        scanned: 2,
        eligible: 1,
        installed: [],
        failed: ["a"],
        remaining: ["a"],
        warnings: [],
      }).state,
    ).toBe("running");
  });
});

describe("backdoor worker launch", () => {
  const launchPlan = (
    overrides: Partial<Parameters<typeof planBackdoorLaunch>[0]> = {},
  ) =>
    planBackdoorLaunch({
      enabled: true,
      access: { currentNode: 1, ownedSF: new Map([[4, 1]]), lastAugReset: 0, lastNodeReset: 0 },
      running: false,
      homeFreeRam: 128,
      scriptRam: WORKER_RAM,
      ...overrides,
    });

  it("checks SF4 access and the pure launch plan", () => {
    expect(hasSingularityAccess({ currentNode: 4, ownedSF: new Map(), lastAugReset: 0, lastNodeReset: 0 })).toBe(true);
    expect(launchPlan()).toEqual({ launch: true });
    expect(launchPlan({ enabled: false })).toMatchObject({ launch: false, state: "disabled" });
    expect(
      launchPlan({
        access: { currentNode: 1, ownedSF: new Map(), lastAugReset: 0, lastNodeReset: 0 },
      }),
    ).toMatchObject({ launch: false, state: "unavailable" });
    expect(launchPlan({ running: true })).toMatchObject({ launch: false, state: "running" });
    expect(launchPlan({ scriptRam: 0 })).toMatchObject({ launch: false, state: "not-launched" });
    expect(launchPlan({ homeFreeRam: 10 })).toMatchObject({
      launch: false,
      state: "not-launched",
      reason: "need 71.95 GB, free 10.00 GB",
    });
  });

  it("execs backdoor/worker.ts once on home and stays quiet while it runs", () => {
    const { fake, config } = setup("sf4", 128);
    const first = ensureBackdoorWorker(fake.ns, config);
    const second = ensureBackdoorWorker(fake.ns, config);
    expect(first).toMatchObject({ state: "launched" });
    expect(second).toMatchObject({ state: "running" });
    const execs = fake.calls.filter((call) => call.method === "exec");
    expect(execs.map((call) => call.args)).toEqual([[BACKDOOR_WORKER_SCRIPT, "home", 1]]);
    expect(fake.inspect().printLogs).toEqual([
      expect.stringMatching(/^backdoor: launched backdoor\/worker\.ts pid=\d+ ram=71\.95 GB$/),
    ]);
  });

  it("reports RAM shortage and missing worker without exec", () => {
    const short = setup("sf4", 16).fake;
    expect(ensureBackdoorWorker(short.ns, setup("sf4").config)).toMatchObject({
      state: "not-launched",
      reason: "need 71.95 GB, free 16.00 GB",
    });
    expect(short.inspect().printLogs).toEqual([
      "backdoor: not launched — need 71.95 GB, free 16.00 GB",
    ]);
    const missing = createFakeNs({
      fixture: loadBn1Fixture("sf4"),
      scriptRam: { [BACKDOOR_WORKER_SCRIPT]: 0 },
    });
    expect(ensureBackdoorWorker(missing.ns, setup("sf4").config)).toMatchObject({
      state: "not-launched",
      reason: "backdoor/worker.ts is not on home",
    });
    expect(missing.calls.some((call) => call.method === "exec")).toBe(false);
  });

  it("is unavailable on a Source-File-4-locked save and respects a hot disable", () => {
    const fresh = setup("fresh", 64);
    expect(ensureBackdoorWorker(fresh.fake.ns, fresh.config)).toMatchObject({
      state: "unavailable",
    });
    expect(fresh.fake.calls.some((call) => call.method === "exec")).toBe(false);

    const { fake, config } = setup("sf4", 64);
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, backdoor: { ...config.backdoor, enabled: false } }),
    );
    const before = fake.calls.length;
    expect(ensureBackdoorWorker(fake.ns, config)).toEqual({
      state: "disabled",
      reason: "backdoor.enabled is false",
    });
    const methods = fake.calls.slice(before).map((call) => call.method);
    expect(methods.every((method) => method === "fileExists" || method === "read")).toBe(true);
    expect(methods).not.toContain("ps");
    expect(methods).not.toContain("getScriptRam");
    expect(methods).not.toContain("exec");
  });

  it("launches again when a hot config change re-enables the module", () => {
    const { fake, config } = setup("sf4", 128);
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, backdoor: { ...config.backdoor, enabled: false } }),
    );
    expect(ensureBackdoorWorker(fake.ns, config).state).toBe("disabled");
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, backdoor: { ...config.backdoor, enabled: true } }),
    );
    expect(ensureBackdoorWorker(fake.ns, config)).toMatchObject({ state: "launched" });
  });

  it("act.ts launches the worker on ordinary ticks and not on reset ticks", async () => {
    const { fake, config } = setup("sf4", 128);
    const decision = (actions: Decision["actions"], phase: Decision["phase"]): Decision => ({
      phase,
      target: null,
      nextGoal: "test",
      reason: "test",
      actions,
      warnings: [],
      thresholds: {},
      parked: false,
    });
    const execute = (actions: Decision["actions"], phase: Decision["phase"]) =>
      createActionExecutor(fake.ns, {
        config,
        destroyWorldDaemon: () => undefined,
      }).execute(decision(actions, phase), {
        observation: makeObservation({ ownedAugmentations: [GEN1] }),
        ledger: createLedger("run", 0),
        now: 1_000,
      });
    const ordinary = await execute([], "augments");
    expect(ordinary.backdoorLaunch).toMatchObject({ state: "launched" });
    expect(
      fake.calls.filter(
        (call) => call.method === "exec" && call.args[0] === BACKDOOR_WORKER_SCRIPT,
      ),
    ).toHaveLength(1);
    fake.ns.kill(fake.inspect().procs.find((proc) => proc.filename === BACKDOOR_WORKER_SCRIPT)!.pid);
    const reset = await execute(
      [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
      "worlddaemon",
    );
    expect(reset.backdoorLaunch).toBeUndefined();
  });
});
