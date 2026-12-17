/**
 * Issue #13 / requirement A1: fresh-save install e2e.
 *
 * Builds the real upload with `tools/push.mjs` into a temporary folder, deploys
 * every file into the fake game's home filesystem, derives each bundle's
 * v3.0.1 static RAM with the same identifier-cost table as the RAM boundary
 * test, and starts `main.ts` through the game's own RAM check on the 4 GB
 * default home. No manual RAM upgrade happens before `main.ts` runs.
 *
 * On the locked fresh save the router spawns `fresh/worker.ts` (also within
 * 4 GB), which roots/farms the economy and enters the first world-daemon state
 * honestly. It must never call singularity or claim a completion.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterNs } from "../../packages/suite/src/main";
import type { FreshNs } from "../../packages/suite/src/fresh/worker";
import { createFakeNs, type FakeProcess } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { derivedStaticRamGb } from "../unit/static-ram";

const root = fileURLToPath(new URL("../..", import.meta.url));
const RAM_COSTS = JSON.parse(
  readFileSync(new URL("../fixtures/ram-costs.json", import.meta.url), "utf8"),
) as Record<string, number>;
/** v3.0.1 `spawnOptions` default `spawnDelay` (`NetscriptHelpers.tsx:260-268`). */
const SPAWN_DELAY_MS = 10_000;

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full, base));
    } else {
      out.push(path.relative(base, full).split(path.sep).join("/"));
    }
  }
  return out;
}

let uploadDir = "";
let uploadFiles: Record<string, string> = {};
let scriptRam: Record<string, number> = {};
let routerMain: (ns: RouterNs) => Promise<void>;
let freshWorkerMain: (ns: FreshNs) => Promise<void>;

async function importBundle(pathInHome: string): Promise<Record<string, unknown>> {
  const source = uploadFiles[pathInHome];
  if (source === undefined) {
    throw new Error(`fresh-save test: missing deployed bundle ${pathInHome}`);
  }
  const encoded = Buffer.from(source, "utf8").toString("base64");
  return (await import(`data:text/javascript;base64,${encoded}`)) as Record<string, unknown>;
}

beforeAll(async () => {
  uploadDir = mkdtempSync(path.join(tmpdir(), "bitburner-fresh-upload-"));
  execFileSync(process.execPath, [path.join(root, "tools/push.mjs"), "--out", uploadDir], {
    cwd: root,
    encoding: "utf8",
  });
  uploadFiles = {};
  scriptRam = {};
  for (const relative of walk(uploadDir)) {
    const text = readFileSync(path.join(uploadDir, relative), "utf8");
    uploadFiles[`/${relative}`] = text;
    if (relative.endsWith(".ts")) {
      scriptRam[relative] = derivedStaticRamGb(text, RAM_COSTS).capped;
    }
  }
  const routerModule = await importBundle("/main.ts");
  const freshModule = await importBundle("/fresh/worker.ts");
  routerMain = routerModule["main"] as (ns: RouterNs) => Promise<void>;
  freshWorkerMain = freshModule["main"] as (ns: FreshNs) => Promise<void>;
  expect(routerMain).toBeTypeOf("function");
  expect(freshWorkerMain).toBeTypeOf("function");
});

afterAll(() => {
  if (uploadDir.length > 0) {
    rmSync(uploadDir, { recursive: true, force: true });
  }
});

class SpawnExit extends Error {
  public constructor() {
    super("spawn replaced the calling script");
    this.name = "SpawnExit";
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await flush();
  }
}

function freshInstall() {
  const fixture = loadBn1Fixture("fresh");
  const started: FakeProcess[] = [];
  const running: Promise<void>[] = [];
  const fake = createFakeNs({
    fixture,
    scriptRam,
    onExec: (proc) => {
      started.push(proc);
      queueMicrotask(() => {
        const job = runProcess(fake, proc).catch((error: unknown) => {
          if (!(error instanceof SpawnExit)) {
            throw error;
          }
        });
        running.push(job);
      });
    },
  });
  for (const [relative, text] of Object.entries(uploadFiles)) {
    const gamePath = relative.startsWith("/data/") ? relative : relative.slice(1);
    fake.fs.seed(gamePath, text);
  }
  const runProcess = async (
    handle: typeof fake,
    proc: FakeProcess,
  ): Promise<void> => {
    const baseNs = handle.ns as unknown as Record<string, unknown>;
    const proxy = new Proxy(baseNs, {
      get(target, prop, receiver) {
        if (prop === "args") {
          return [...proc.args];
        }
        if (prop === "spawn") {
          return (
            script: string,
            threads?: number | { readonly threads?: number },
            ...args: unknown[]
          ): never => {
            // v3.0.1 spawn kills the caller immediately and starts the target
            // after `spawnDelay` (default 10 s) with the caller's RAM freed.
            handle.ns.kill(proc.pid);
            handle.clock.schedule(SPAWN_DELAY_MS, () => {
              const pid = handle.ns.exec(script, proc.host, threads, ...args);
              if (pid === 0) {
                throw new Error(
                  `spawn ${script} failed (home RAM ${handle.ns.getServerMaxRam("home")})`,
                );
              }
            });
            throw new SpawnExit();
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as unknown as RouterNs & FreshNs;
    if (proc.filename === "main.ts") {
      await routerMain(proxy);
      return;
    }
    if (proc.filename === "fresh/worker.ts") {
      await freshWorkerMain(proxy);
      return;
    }
    throw new Error(`fresh-save test: unexpected exec of ${proc.filename}`);
  };

  return { fake, started, running };
}

async function readStatus(fake: ReturnType<typeof freshInstall>["fake"]) {
  return JSON.parse(fake.fs.read("/data/status.json")) as {
    phase: string;
    target: string;
    hackingLevel: number;
    money: number;
    nextGoal: string;
    warnings: string[];
    bitnodeComplete: boolean;
    runState: string;
  };
}

describe("fresh-save install e2e on the 4 GB headless game", () => {
  it("deploys the real upload, runs main.ts at 4 GB and spawns the fresh economy worker", async () => {
    const fixture = loadBn1Fixture("fresh");
    expect(fixture.home.maxRam).toBe(4);
    expect(scriptRam["main.ts"]).toBeLessThanOrEqual(4);
    expect(scriptRam["fresh/worker.ts"]).toBeLessThanOrEqual(4);

    const { fake, started, running } = freshInstall();
    // The terminal action `run main.ts` on the conservative 4 GB home.
    const pid = fake.ns.run("main.ts", 1);
    expect(pid).toBeGreaterThan(0);
    await flushMicrotasks();

    // The deployed router bundle runs, frees its home RAM by spawning, and the
    // target starts only after v3.0.1's 10 s spawnDelay.
    expect(fake.inspect().procs).toEqual([]);
    expect(started.map((proc) => proc.filename)).toEqual(["main.ts"]);
    await fake.clock.advance(SPAWN_DELAY_MS);
    await flushMicrotasks();

    // fresh/worker.ts is the only script on home and its static RAM fits 4 GB.
    expect(fake.inspect().procs.map((proc) => proc.filename)).toEqual(["fresh/worker.ts"]);
    expect(fake.ns.getServerUsedRam("home")).toBeLessThanOrEqual(4);
    expect(started.map((proc) => proc.filename)).toEqual(["main.ts", "fresh/worker.ts"]);

    // First observation enters the first world-daemon state (locate: in
    // v3.0.1 the daemon is not on the scanned network until The Red Pill is
    // installed) and explains the manual action on a Source-File-4-locked save.
    const status = await readStatus(fake);
    expect(status.phase).toBe("worlddaemon");
    expect(status.nextGoal).toMatch(/install The Red Pill|locate|manual action/i);
    expect(status.warnings.join(" ")).toMatch(/Source-File 4/i);
    expect(status.warnings.join(" ")).toMatch(/The Red Pill/i);
    expect(status.warnings.join(" ")).toMatch(/manual/i);
    expect(status.bitnodeComplete).toBe(false);

    // Drive the sequential economy actions through the fake clock: weaken,
    // grow and then hack a rooted target. Every action is logged with its
    // rule/target/reason (C3).
    for (let step = 0; step < 6; step += 1) {
      await fake.clock.advance(250_000);
      await flushMicrotasks();
    }
    const after = await readStatus(fake);
    expect(after.warnings.join(" ")).toMatch(/Source-File 4/i);
    expect(fake.calls.some((call) => call.method === "weaken")).toBe(true);
    expect(fake.calls.some((call) => call.method === "grow")).toBe(true);
    expect(fake.calls.some((call) => call.method === "hack")).toBe(true);
    expect(after.money).toBeGreaterThan(1_000);
    expect(after.hackingLevel).toBeGreaterThan(1);
    expect(fake.calls.some((call) => call.method.startsWith("singularity."))).toBe(false);
    const printLogs = fake.inspect().printLogs;
    expect(printLogs.some((line) => /\[fresh\] root target=\S+ rule=installed-port-openers/.test(line))).toBe(true);
    expect(
      printLogs.some((line) =>
        /\[fresh\] action=(grow|hack|weaken) target=\S+ rule=sequential-economy-cycle step=\d+ reason=/.test(
          line,
        ),
      ),
    ).toBe(true);

    // No fabricated completion: durable ledger stays in progress and the game
    // boundary is untouched.
    const ledger = JSON.parse(fake.fs.read("/data/ledger.json")) as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(ledger.bitnodes["1"]?.status).toBe("in_progress");
    expect(ledger.bitnodes["1"]?.completedAt).toBeNull();
    expect(fake.inspect().bitNodeFinished).toBe(false);

    // Stop the infinite worker loop by killing the fake process: the next action
    // rejects/never resolves after the clock stops, so let the microtask queue drain.
    fake.ns.kill(fake.inspect().procs[0]!.pid);
    await flushMicrotasks(2);
    expect(running.length).toBeGreaterThan(0);
  });

  it("reaches the manual final boundary honestly after The Red Pill reveals the daemon and programs root it at the floor", async () => {
    const { fake } = freshInstall();
    // Manual game-UI progress on the same fresh save: The Red Pill is
    // installed (which links the daemon into the network), hacking reached the
    // world-daemon floor, and the five port programs are installed on home.
    fake.mutate.setInstalled(["The Red Pill"]);
    fake.mutate.setHacking(3_000);
    for (const program of [
      "BruteSSH.exe",
      "FTPCrack.exe",
      "relaySMTP.exe",
      "HTTPWorm.exe",
      "SQLInject.exe",
    ]) {
      fake.mutate.giveProgram(program);
    }
    expect(fake.ns.run("main.ts", 1)).toBeGreaterThan(0);
    await flushMicrotasks();
    await fake.clock.advance(SPAWN_DELAY_MS);
    await flushMicrotasks();

    const status = await readStatus(fake);
    expect(status.phase).toBe("worlddaemon");
    expect(status.target).toBe("w0r1d_d43m0n");
    expect(status.nextGoal).toMatch(/manual action/i);
    expect(status.nextGoal).toMatch(/hack or backdoor/i);
    expect(status.warnings.join(" ")).toMatch(/Singularity|singularity|Source-File 4/i);
    expect(status.bitnodeComplete).toBe(false);
    expect(fake.calls.some((call) => call.method === "brutessh")).toBe(true);
    expect(fake.calls.some((call) => call.method === "sqlinject")).toBe(true);
    expect(
      fake.inspect().servers.find((server) => server.hostname === "w0r1d_d43m0n")
        ?.hasAdminRights,
    ).toBe(true);
    expect(fake.calls.some((call) => call.method.startsWith("singularity."))).toBe(false);
    expect(fake.inspect().bitNodeFinished).toBe(false);
    expect(fake.calls.some((call) => call.method === "hack")).toBe(false);

    fake.ns.kill(fake.inspect().procs[0]!.pid);
    await flushMicrotasks(2);
  });
});
