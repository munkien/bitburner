import { describe, expect, it } from "vitest";
import {
  ORCHESTRATOR_WORKER_SCRIPT,
  bootstrapTick,
  ensureOrchestratorWorker,
  main as bootstrapMain,
  orchestratorWorkerRunning,
  type BootstrapNs,
} from "../../packages/suite/src/bootstrap/supervisor";
import { runtimeOptions } from "../../packages/suite/src/orchestrator/worker";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";

/**
 * In-game failure: "runBatches has no batch launcher; the economy module is not
 * wired" — main.ts started the loop without one. This pins the wiring.
 */
describe("in-game bootstrap wiring", () => {
  function bootstrapFake(running: string[] = [], files: Record<string, string> = {}) {
    const execs: { script: string; host: string; threads: number | undefined }[] = [];
    const killed: string[] = [];
    const procs = [...running];
    const writes: { path: string; data: string }[] = [];
    const ns: BootstrapNs = {
      ps: () => procs.map((filename, index) => ({ pid: index + 1, filename, threads: 1, args: [] })),
      exec: (script, host, threads) => {
        execs.push({
          script,
          host,
          threads: typeof threads === "number" ? threads : threads?.threads,
        });
        procs.push(script);
        return 42;
      },
      kill: (script, host) => {
        if (host !== "home") return false;
        const index = procs.indexOf(script);
        if (index < 0) return false;
        procs.splice(index, 1);
        killed.push(script);
        return true;
      },
      read: (path) => files[path] ?? "",
      write: (path, data) => {
        files[path] = data;
        writes.push({ path, data });
      },
      fileExists: (path) => Object.hasOwn(files, path),
      sleep: async () => undefined,
      tprint: () => undefined,
    };
    return { ns, execs, procs, killed, writes, files };
  }

  it("starts the orchestrator worker once and reports an already running worker", () => {
    const { ns, execs } = bootstrapFake();
    expect(orchestratorWorkerRunning(ns)).toBe(false);
    expect(ensureOrchestratorWorker(ns)).toEqual({ state: "launched", pid: 42 });
    expect(execs).toEqual([
      { script: ORCHESTRATOR_WORKER_SCRIPT, host: "home", threads: 1 },
    ]);
    expect(orchestratorWorkerRunning(ns)).toBe(true);
    expect(ensureOrchestratorWorker(ns)).toEqual({ state: "running" });
    expect(execs).toHaveLength(1);
  });

  it("reports a failed exec without throwing", () => {
    const ns: BootstrapNs = {
      ps: () => [],
      exec: () => 0,
      kill: () => false,
      read: () => "",
      write: () => undefined,
      fileExists: () => false,
      sleep: async () => undefined,
      tprint: () => undefined,
    };
    expect(ensureOrchestratorWorker(ns)).toEqual({ state: "failed", pid: 0 });
  });

  it("detects the worker even when ps reports a leading slash", () => {
    const { ns } = bootstrapFake([`/${ORCHESTRATOR_WORKER_SCRIPT}`]);
    expect(orchestratorWorkerRunning(ns)).toBe(true);
  });

  it("does not relaunch an orchestrator that stopped by watchdog after an allow-stopped first start", () => {
    const { ns, execs, files } = bootstrapFake([], {
      "/data/status.json": JSON.stringify({ runState: "failed", nextGoal: "stopped" }),
    });
    // A manual start may launch once despite an old terminal status.
    const fresh = bootstrapTick(ns, 1, { allowStoppedStart: true });
    expect(fresh.outcome.state).toBe("launched");
    expect(execs).toHaveLength(1);
    // Simulate the child ending; the terminal status now prevents relaunching.
    ns.kill(ORCHESTRATOR_WORKER_SCRIPT, "home");
    const stopped = bootstrapTick(ns, 2);
    expect(stopped.outcome.state).toBe("stopped");
    expect(stopped.restarted).toBe(false);
    expect(execs).toHaveLength(1);
    expect(files["/data/status.json"]).toContain("failed");

    // A bridge restart request still recovers from the terminal state.
    files["/data/restart.request.json"] = JSON.stringify({
      requestedAt: 3,
      requestedBy: "test",
      runId: "run-stopped",
      files: ["/orchestrator/worker.ts"],
      hash: "hash-stopped",
    });
    const recovered = bootstrapTick(ns, 3);
    expect(recovered.restarted).toBe(true);
    expect(execs).toHaveLength(2);
  });

  it("keeps retrying a failed first launch despite a stale terminal status", async () => {
    const { ns, files, execs } = bootstrapFake([], {
      "/data/status.json": JSON.stringify({ runState: "failed", nextGoal: "stopped" }),
    });
    const originalSleep = ns.sleep;
    let sleeps = 0;
    ns.sleep = async () => {
      sleeps += 1;
      if (sleeps >= 2) throw new Error("stop-test-loop");
      await originalSleep(0);
    };
    const originalExec = ns.exec;
    let failures = 1;
    ns.exec = (...args: Parameters<BootstrapNs["exec"]>) => {
      if (failures > 0) {
        failures -= 1;
        return 0;
      }
      return originalExec(...args);
    };
    await expect(bootstrapMain(ns)).rejects.toThrow("stop-test-loop");
    expect(execs).toHaveLength(1);
    expect(orchestratorWorkerRunning(ns)).toBe(true);
    expect(files["/data/status.json"]).toContain("failed");
  });

  it("handles a bridge restart request by killing old workers, relaunching and acking", () => {
    const request = {
      requestedAt: 10,
      requestedBy: "test",
      runId: "run-2",
      files: ["/main.ts", "/orchestrator/worker.ts"],
      hash: "hash-2",
    };
    const { ns, execs, killed, files } = bootstrapFake(
      [ORCHESTRATOR_WORKER_SCRIPT, "contracts/worker.ts"],
      { "/data/restart.request.json": JSON.stringify(request) },
    );
    const result = bootstrapTick(ns, 1234);
    expect(result.restarted).toBe(true);
    expect(result.killedWorkers).toBe(2);
    expect(killed).toEqual(["orchestrator/worker.ts", "contracts/worker.ts"]);
    expect(execs).toEqual([{ script: ORCHESTRATOR_WORKER_SCRIPT, host: "home", threads: 1 }]);
    expect(JSON.parse(files["/data/restart.ack.json"]!)).toEqual({
      runId: "run-2",
      hash: "hash-2",
      restartedAt: 1234,
    });
    // Same hash is already acknowledged: next tick only monitors.
    const next = bootstrapTick(ns, 1235);
    expect(next.restarted).toBe(false);
    expect(execs).toHaveLength(1);
  });

  it("does not ack a restart when the old orchestrator worker could not be killed", () => {
    const request = {
      requestedAt: 10,
      requestedBy: "test",
      runId: "run-4",
      files: ["/orchestrator/worker.ts"],
      hash: "hash-4",
    };
    const { ns, files, execs } = bootstrapFake([ORCHESTRATOR_WORKER_SCRIPT], {
      "/data/restart.request.json": JSON.stringify(request),
    });
    ns.kill = () => false;
    const result = bootstrapTick(ns, 1);
    expect(result.restarted).toBe(false);
    expect(result.outcome).toEqual({ state: "running" });
    expect(execs).toHaveLength(0);
    expect(files["/data/restart.ack.json"]).toBeUndefined();
  });

  it("does not ack a failed restart launch and retries on the next tick", () => {
    const request = {
      requestedAt: 10,
      requestedBy: "test",
      runId: "run-3",
      files: ["/orchestrator/worker.ts"],
      hash: "hash-3",
    };
    const { ns, files, execs } = bootstrapFake([], {
      "/data/restart.request.json": JSON.stringify(request),
    });
    const originalExec = ns.exec;
    let failures = 1;
    ns.exec = (...args: Parameters<BootstrapNs["exec"]>) => {
      if (failures > 0) {
        failures -= 1;
        return 0;
      }
      return originalExec(...args);
    };
    const first = bootstrapTick(ns, 1);
    expect(first.restarted).toBe(false);
    expect(files["/data/restart.ack.json"]).toBeUndefined();
    const second = bootstrapTick(ns, 2);
    expect(second.restarted).toBe(true);
    expect(execs).toHaveLength(1);
    expect(files["/data/restart.ack.json"]).toContain("hash-3");
  });
});

describe("in-game runtime wiring", () => {
  it("always supplies a batch launcher", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const options = runtimeOptions(fake.ns as unknown as NsPort, fixture.config);

    expect(options.batchLauncher).toBeTypeOf("function");
    expect(options.ns).toBe(fake.ns);
    expect(options.config).toBe(fixture.config);
    expect(options.tickDelayMs).toBeGreaterThan(0);
  });

  it("the launcher returns a launch result rather than throwing", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const options = runtimeOptions(fake.ns as unknown as NsPort, fixture.config);
    const launcher = options.batchLauncher;
    if (launcher === undefined) {
      throw new Error("no launcher");
    }

    const result = launcher({ target: "n00dles", phase: "money", reason: "test" }, {
      observation: {
        tick: 0,
        now: 0,
        player: { money: 1_000, hackingLevel: 1, portOpeners: [] },
        home: { hostname: "home", maxRam: 8, usedRam: 0, cores: 1 },
        servers: [],
        factions: [],
        augmentations: [],
        installedAugmentations: [],
        ownedAugmentations: [],
        singularityAvailable: false,
      },
    } as never);

    expect(result).toHaveProperty("launched");
  });
});
