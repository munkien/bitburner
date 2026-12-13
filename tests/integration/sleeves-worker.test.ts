/**
 * `sleeves/worker.ts` loop and `/data/sleeves.json` durability (job S3,
 * spec § 6.1, § 7.1, § 14.1, § 14.8):
 *
 * - the worker exits after writing a final status when the module is disabled
 *   (at start or mid-run through the hot config) or sleeve access is lost;
 * - no access makes zero `ns.sleeve` calls; zero sleeves makes no per-sleeve call;
 * - a corrupt state file starts empty with a warning and is overwritten, never
 *   deleted; a failed write carries the in-memory state; a restarted worker
 *   resumes from the file (a manual window survives the restart).
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  EMPTY_SLEEVES_STATE,
  SLEEVES_PATH,
  parseSleevesFile,
  runSleevesWorker,
  serializeSleevesFile,
} from "../../packages/suite/src/sleeves/index.ts";
import type { SleevesFile, SleeveWorkerPort } from "../../packages/suite/src/sleeves/types.ts";
import type { FixtureSleeveWorld } from "../../packages/suite/src/testing/fixtures.ts";
import {
  WRITE_CALLS,
  seedCoordination,
  sleeveHarness,
  sleevesConfig,
  type SleeveHarness,
} from "../unit/sleeves-runtime-harness.ts";

const READY = { shock: 0, sync: 100, memory: 10, skills: { dexterity: 30, agility: 30 } } as const;

function world(overrides: Partial<FixtureSleeveWorld> = {}): FixtureSleeveWorld {
  return { bitNode: 10, sourceFile10: 0, sleeves: [{ ...READY }], ...overrides };
}

/** A harness whose `sleep` also refreshes coordination, like `main.ts` does each tick. */
function harness(w: FixtureSleeveWorld, config: Config = sleevesConfig()): SleeveHarness {
  const h = sleeveHarness(w, 1e9);
  h.fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
  seedCoordination(h.fake, { at: h.fake.clock.now() });
  const ns = new Proxy(h.ns, {
    get(target, prop, receiver) {
      if (prop === "sleep") {
        return async (ms: number) => {
          await h.fake.clock.advance(ms);
          seedCoordination(h.fake, { at: h.fake.clock.now() });
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return { ...h, ns };
}

const readFile = (h: SleeveHarness): SleevesFile =>
  JSON.parse(h.fake.fs.read(SLEEVES_PATH)) as SleevesFile;
const prints = (h: SleeveHarness): string[] => h.fake.inspect().printLogs;

// maxCycles 5 bounds each loop: a missing exit shows up as `maxCycles`, not a hang.
describe("sleeves worker: exits", () => {
  it("disabled at start: writes status disabled, makes zero sleeve calls, exits after one cycle", async () => {
    const h = harness(world(), sleevesConfig({ enabled: false }));
    const result = await runSleevesWorker(h.ns, { maxCycles: 5, now: () => h.fake.clock.now() });
    expect(result).toMatchObject({ cycles: 1, exit: "disabled" });
    expect(readFile(h).status).toMatchObject({
      state: "disabled",
      reason: "sleeves.enabled is false",
    });
    expect(h.fake.counters.sleeveCalls).toBe(0);
    expect(prints(h)).toContain("sleeves: worker exiting (disabled: sleeves.enabled is false)");
  });

  it("base disabled but the current node's override enables it: the worker runs, writes, and does not exit", async () => {
    // The launcher resolves the same override and keeps the worker launched;
    // a worker that still exited on the base value would be relaunched each tick.
    const h = harness(
      world(),
      sleevesConfig({ enabled: false, bitnodeOverrides: { "10": { enabled: true } } }),
    );
    const result = await runSleevesWorker(h.ns, { maxCycles: 3, now: () => h.fake.clock.now() });
    expect(result).toMatchObject({ cycles: 3, exit: "maxCycles" });
    expect(readFile(h).status.state).toBe("running");
    expect(h.calls.filter((c) => WRITE_CALLS.has(c.call)).length).toBeGreaterThan(0);
    expect(prints(h).some((l) => l.startsWith("sleeves: worker exiting"))).toBe(false);
  });

  it("base enabled but the current node's override disables it: disabled with the override reason", async () => {
    const h = harness(world(), sleevesConfig({ bitnodeOverrides: { "10": { enabled: false } } }));
    const result = await runSleevesWorker(h.ns, { maxCycles: 5, now: () => h.fake.clock.now() });
    expect(result).toMatchObject({ cycles: 1, exit: "disabled" });
    expect(readFile(h).status).toMatchObject({
      state: "disabled",
      reason: "sleeves.bitnodeOverrides.10.enabled is false",
    });
    expect(h.fake.counters.sleeveCalls).toBe(0);
  });

  it("disabled mid-run through /data/config.json: the next evaluation writes disabled and exits", async () => {
    const h = harness(world());
    let sleeps = 0;
    const ns = new Proxy(h.ns, {
      get(target, prop, receiver) {
        if (prop === "sleep") {
          return async (ms: number) => {
            sleeps += 1;
            if (sleeps === 2) {
              h.fake.fs.seed(CONFIG_PATH, JSON.stringify(sleevesConfig({ enabled: false })));
            }
            await (target.sleep(ms) as Promise<void>);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as SleeveWorkerPort;
    const result = await runSleevesWorker(ns, { maxCycles: 5, now: () => h.fake.clock.now() });
    expect(result).toMatchObject({ cycles: 3, exit: "disabled" });
    expect(readFile(h).status.state).toBe("disabled");
    // One write in the first evaluation, none after.
    expect(h.calls.filter((c) => WRITE_CALLS.has(c.call))).toHaveLength(1);
  });

  it("no access (BN1, no SF10): unavailable with the reason, zero ns.sleeve calls", async () => {
    const h = harness(world({ bitNode: 1, sourceFile10: 0 }));
    const result = await runSleevesWorker(h.ns, { maxCycles: 5, now: () => h.fake.clock.now() });
    expect(result).toMatchObject({ cycles: 1, exit: "unavailable" });
    expect(readFile(h).status).toMatchObject({
      state: "unavailable",
      reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    });
    expect(h.fake.counters.sleeveCalls).toBe(0);
    expect(
      prints(h).filter((l) => l.startsWith("sleeves: unavailable — no Source-File 10")),
    ).toHaveLength(1);
  });

  it("access lost mid-run (an SF10 override removed): the next evaluation is unavailable and exits", async () => {
    const h = harness(world({ bitNode: 1, sourceFile10: 0, sourceFile10Override: 1 }));
    let sleeps = 0;
    const ns = new Proxy(h.ns, {
      get(target, prop, receiver) {
        if (prop === "sleep") {
          return async (ms: number) => {
            sleeps += 1;
            h.fake.mutate.setSleeveWorld({ sourceFile10Override: 0 });
            await (target.sleep(ms) as Promise<void>);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as SleeveWorkerPort;
    const callsBefore = (): number => h.fake.counters.sleeveCalls;
    const result = await runSleevesWorker(ns, { maxCycles: 5, now: () => h.fake.clock.now() });
    expect(sleeps).toBe(1);
    expect(result).toMatchObject({ cycles: 2, exit: "unavailable" });
    expect(readFile(h).status.reason).toBe(
      "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    );
    // The second evaluation made no sleeve call: every call happened in the first.
    const firstEvaluationCalls = h.calls.filter((c) => !c.call.startsWith("bladeburner.")).length;
    expect(callsBefore()).toBe(firstEvaluationCalls);
  });

  it("a transient getPlayer throw does not end the worker: the evaluation is skipped with lastError and the loop continues", async () => {
    const h = harness(world());
    let playerReads = 0;
    const ns = new Proxy(h.ns, {
      get(target, prop, receiver) {
        if (prop === "getPlayer") {
          return () => {
            playerReads += 1;
            if (playerReads === 1) throw new Error("transient");
            return target.getPlayer();
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as SleeveWorkerPort;
    const result = await runSleevesWorker(ns, { maxCycles: 3, now: () => h.fake.clock.now() });
    expect(result).toMatchObject({ cycles: 3, exit: "maxCycles" });
    expect(prints(h)).toContain("WARN sleeves: evaluation skipped: getPlayer failed: transient");
    expect(prints(h).some((l) => l.startsWith("sleeves: worker exiting"))).toBe(false);
    // The skipped first evaluation wrote nothing; the second assigned the crime.
    expect(h.calls.filter((c) => WRITE_CALLS.has(c.call)).map((c) => c.call)).toEqual([
      "setToCommitCrime",
    ]);
    expect(readFile(h).status).toMatchObject({ state: "running", lastError: null });
  });

  it("zero sleeves: running, `no sleeves owned`, and no per-sleeve call", async () => {
    const h = harness(world({ sleeves: [] }));
    const result = await runSleevesWorker(h.ns, { maxCycles: 2, now: () => h.fake.clock.now() });
    expect(result).toMatchObject({ cycles: 2, exit: "maxCycles" });
    const status = readFile(h).status;
    expect(status).toMatchObject({ state: "running", reason: "no sleeves owned", numSleeves: 0 });
    expect(status.sleeves).toEqual([]);
    expect(
      h.calls.filter(
        (c) => !["getNumSleeves"].includes(c.call) && !c.call.startsWith("bladeburner."),
      ),
    ).toEqual([]);
  });

  it("sleeps evalIntervalSec between evaluations and prints one decision line per evaluation", async () => {
    const h = harness(world(), sleevesConfig({ evalIntervalSec: 120 }));
    const start = h.fake.clock.now();
    await runSleevesWorker(h.ns, { maxCycles: 3, now: () => h.fake.clock.now() });
    expect(h.fake.clock.now() - start).toBe(2 * 120_000);
    const decisions = prints(h).filter((l) => l.startsWith("sleeves: decision "));
    expect(decisions).toHaveLength(3);
    expect(decisions[0]).toBe("sleeves: decision sleeves=1 writes=1 buys=0 paused=no reason=ok");
    expect(readFile(h).status.nextEvalAt).toBe(h.fake.clock.now() + 120_000);
  });
});

describe("/data/sleeves.json durability", () => {
  it("parses its own serialization back to the same state", () => {
    const state = {
      resetMarker: { lastAugReset: 5, lastNodeReset: 1 },
      sleeves: [
        {
          lastSet: "CRIME:Shoplift",
          lastSetAt: 10,
          manual: { since: 1, until: 2, task: "CRIME:Mug" },
          rejectedWork: { CyberSec: ["field" as const] },
        },
      ],
      bladeburnerInfiltrating: true,
    };
    const text = serializeSleevesFile(state, {} as never);
    expect(parseSleevesFile(text)).toEqual({ state, warnings: [] });
  });

  it.each([
    ["not JSON", "{ nope", "sleeves: state file unreadable — starting empty (not JSON)"],
    [
      "a wrong version",
      JSON.stringify({ version: 2, state: {} }),
      "sleeves: state file unreadable — starting empty (unknown version or shape)",
    ],
    [
      "a malformed state",
      JSON.stringify({ version: 1, state: { sleeves: "x" } }),
      "sleeves: state file unreadable — starting empty (malformed state)",
    ],
  ])("%s starts empty with a warning", (_name, text, warning) => {
    expect(parseSleevesFile(text)).toEqual({ state: EMPTY_SLEEVES_STATE, warnings: [warning] });
  });

  it("a malformed record becomes first sight; the others are kept", () => {
    const text = JSON.stringify({
      version: 1,
      state: {
        resetMarker: null,
        bladeburnerInfiltrating: false,
        sleeves: [
          { lastSet: 7, lastSetAt: null, manual: null, rejectedWork: {} },
          { lastSet: "SYNCHRO", lastSetAt: 3, manual: null, rejectedWork: {} },
        ],
      },
    });
    const parsed = parseSleevesFile(text);
    expect(parsed.state.sleeves).toEqual([
      { lastSet: null, lastSetAt: null, manual: null, rejectedWork: {} },
      { lastSet: "SYNCHRO", lastSetAt: 3, manual: null, rejectedWork: {} },
    ]);
    expect(parsed.warnings).toEqual([
      "sleeves: malformed record for sleeve 0 in /data/sleeves.json; reset",
    ]);
  });

  it("a corrupt file is logged, overwritten with a valid one, and never deleted", async () => {
    const h = harness(world());
    h.fake.fs.seed(SLEEVES_PATH, "garbage");
    let removed = 0;
    const ns = new Proxy(h.ns, {
      get(target, prop, receiver) {
        if (prop === "rm") {
          return () => {
            removed += 1;
            return false;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    await runSleevesWorker(ns, { maxCycles: 1, now: () => h.fake.clock.now() });
    expect(removed).toBe(0);
    expect(prints(h)).toContain("WARN sleeves: state file unreadable — starting empty (not JSON)");
    const file = readFile(h);
    expect(file.version).toBe(1);
    expect(file.state.sleeves[0]?.lastSet).toBe("CRIME:Shoplift");
    expect(file.status.configWarnings).toContain(
      "sleeves: state file unreadable — starting empty (not JSON)",
    );
  });

  it("a failed write is logged and the in-memory state carries a manual window to the next evaluation", async () => {
    const h = harness(world({ sleeves: [{ ...READY, task: "CRIME:Shoplift" }] }));
    let failWrites = false;
    let sleeps = 0;
    const ns = new Proxy(h.ns, {
      get(target, prop, receiver) {
        if (prop === "write") {
          return (path: string, data: string, mode?: "w" | "a") => {
            if (failWrites && path === SLEEVES_PATH) throw new Error("disk full");
            target.write(path, data, mode);
          };
        }
        if (prop === "sleep") {
          return async (ms: number) => {
            sleeps += 1;
            if (sleeps === 1) h.fake.mutate.setSleeveTask(0, "CRIME:Mug");
            if (sleeps === 1) failWrites = true;
            await (target.sleep(ms) as Promise<void>);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as SleeveWorkerPort;
    await runSleevesWorker(ns, { maxCycles: 3, now: () => h.fake.clock.now() });
    expect(
      prints(h).filter((l) =>
        l.startsWith("WARN sleeves: could not write /data/sleeves.json: disk full"),
      ),
    ).toHaveLength(2);
    // Evaluation 2 opened the window; evaluation 3 (file never updated) still respects it.
    expect(h.calls.filter((c) => WRITE_CALLS.has(c.call))).toHaveLength(0);
    expect(readFile(h).state.sleeves[0]?.manual).toBeNull(); // the file is still evaluation 1's
  });

  it("a restarted worker resumes from the file: an open manual window survives the restart", async () => {
    const h = harness(world({ sleeves: [{ ...READY, task: "CRIME:Shoplift" }] }));
    await runSleevesWorker(h.ns, { maxCycles: 1, now: () => h.fake.clock.now() });
    await h.fake.clock.advance(60_000);
    h.fake.mutate.setSleeveTask(0, "CRIME:Mug");
    seedCoordination(h.fake, { at: h.fake.clock.now() });
    await runSleevesWorker(h.ns, { maxCycles: 1, now: () => h.fake.clock.now() });
    const opened = readFile(h).state.sleeves[0]?.manual;
    expect(opened?.task).toBe("CRIME:Mug");
    // Killed and restarted ten minutes later: still manual, no write.
    await h.fake.clock.advance(600_000);
    seedCoordination(h.fake, { at: h.fake.clock.now() });
    await runSleevesWorker(h.ns, { maxCycles: 1, now: () => h.fake.clock.now() });
    expect(readFile(h).status.sleeves[0]?.phase).toBe("manual");
    expect(readFile(h).status.sleeves[0]?.manualUntil).toBe(opened?.until);
    expect(h.calls.filter((c) => WRITE_CALLS.has(c.call))).toHaveLength(0);
  });
});
