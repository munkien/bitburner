/**
 * SC8 end to end (spec § 9.8): main and the worker on one fake and one clock.
 *
 * `runOrchestrator` (what `main.ts` runs, with the production executor) writes
 * `status.coordination` from the real planner and launches the worker; the
 * production worker evaluation (`runSleevesOnce`) then reads that same
 * `/data/status.json`, assigns sleeves, writes `/data/sleeves.json` in the
 * § 6.1 / § 7.10 shape and prints one decision line. A worker evaluation
 * without a fresh main tick pauses spending as "coordination unavailable",
 * and the next main tick clears the pause. Too little home RAM leaves the
 * worker unlaunched and the sleeve API untouched.
 *
 * Expected values are derived by hand from the fixture: augmentation priority
 * X (NiteSec, 50k rep; NiteSec rep 1k) then Y (CyberSec, 10k rep; rep 500),
 * faction priority CyberSec, NiteSec. The planner is in its rep phase for
 * NiteSec (the head, and the player's faction); the queue adds CyberSec.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { STATUS_PATH } from "../../packages/suite/src/orchestrator/ledger";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import type { Status } from "../../packages/suite/src/orchestrator/types";
import { SLEEVES_WORKER_SCRIPT } from "../../packages/suite/src/sleeves/launch";
import { runSleevesOnce } from "../../packages/suite/src/sleeves/run";
import { SLEEVES_PATH } from "../../packages/suite/src/sleeves/state";
import type {
  SleevesState,
  SleevesStatus,
  SleeveWorkerPort,
} from "../../packages/suite/src/sleeves/types";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, withSleeveWorld } from "../../packages/suite/src/testing/fixtures";
import { N } from "../../packages/suite/src/testing/numbers";

/** Derived from RamCostGenerator (tests/unit/sleeves-worker-ram.test.ts). */
const WORKER_RAM = N.sleevesWorkerRam;
const TICK_MS = 1_000;
// Balanced preset (spec § 5.1).
const COORDINATION_MAX_AGE_SEC = 120;

/** A ready sleeve: shock 0, synced, Shoplift at success 1 (no gym). */
const READY = {
  shock: 0,
  sync: 100,
  memory: 10,
  city: "Sector-12",
  skills: { dexterity: 30, agility: 30 },
} as const;

function world(homeRam: number): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const fixture = withSleeveWorld(base, {
    bitNode: 10,
    sourceFile10: 0,
    sleeves: [{ ...READY }, { ...READY }],
    factions: [
      { name: "NiteSec", member: true, offers: ["hacking"] },
      { name: "CyberSec", member: true, offers: ["hacking"] },
    ],
  });
  const fake = createFakeNs({
    fixture: {
      ...fixture,
      servers: [],
      home: { ...fixture.home, neighbors: [], maxRam: homeRam },
      player: { ...fixture.player, money: 1e9 },
      factions: [
        { name: "NiteSec", rep: 1000, favor: 0, invited: true, augmentations: ["X"] },
        { name: "CyberSec", rep: 500, favor: 0, invited: true, augmentations: ["Y"] },
      ],
      augmentations: [
        { name: "X", price: 1e8, repReq: 50_000, prereqs: [] },
        { name: "Y", price: 1e7, repReq: 10_000, prereqs: [] },
      ],
    },
    scriptRam: { [SLEEVES_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled worker");
  const config: Config = {
    ...base.config,
    contracts: { ...base.config.contracts, enabled: false },
    augmentations: { ...base.config.augmentations, priority: ["X", "Y"] },
    factions: { ...base.config.factions, priority: ["CyberSec", "NiteSec"], repTargets: {} },
  };
  return { fake, config };
}

async function mainTick(fake: FakeNsHandle, config: Config): Promise<Status> {
  const run = await runOrchestrator({
    ns: fake.ns,
    config,
    runId: "sleeves-e2e",
    now: () => fake.clock.now(),
    maxTicks: 1,
    tickDelayMs: TICK_MS,
    executor: createActionExecutor(fake.ns, { config }),
    sleep: (ms) => fake.clock.advance(ms),
  });
  return run.status;
}

const workerNs = (fake: FakeNsHandle): SleeveWorkerPort => fake.ns as unknown as SleeveWorkerPort;
const statusFile = (fake: FakeNsHandle): Status => JSON.parse(fake.ns.read(STATUS_PATH)) as Status;
const sleevesFile = (fake: FakeNsHandle) =>
  JSON.parse(fake.ns.read(SLEEVES_PATH)) as {
    version: number;
    state: SleevesState;
    status: SleevesStatus;
  };
const decisionLines = (fake: FakeNsHandle): string[] =>
  fake.inspect().printLogs.filter((line) => line.startsWith("sleeves: decision "));
const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === SLEEVES_WORKER_SCRIPT);

describe("SC8 end to end: main writes coordination and launches; the worker reads it", () => {
  it("BN10 with RAM: launch, real-planner coordination, one worker evaluation acting on it", async () => {
    const { fake, config } = world(1024);

    // Main tick 1: coordination from the planner, launcher execs the worker once.
    await mainTick(fake, config);
    const status = statusFile(fake);
    expect(status.sleeves?.state).toBe("launched");
    expect(workerExecs(fake).map((call) => call.args)).toEqual([
      [SLEEVES_WORKER_SCRIPT, "home", 1],
    ]);
    expect(status.coordination?.at).toBe(status.updatedAt);
    expect(status.coordination?.savingFor).toBeNull();
    expect(status.coordination?.playerFaction).toBe("NiteSec");
    expect(status.coordination?.repFactions.map((entry) => entry.faction)).toEqual([
      "NiteSec",
      "CyberSec",
    ]);
    expect(fake.counters.sleeveCalls).toBe(0);

    // Worker evaluation on the same fake and clock.
    const now = fake.clock.now();
    const cycle = runSleevesOnce(workerNs(fake), config, now);

    // The defaults (maxSleeves 1, maxSleevesOnPlayerFaction 1) put one sleeve
    // on the planner's head, which is the player's faction; the other does crime.
    const tasks = fake.inspect().sleeves.sleeves.map((sleeve) => sleeve.task);
    expect(tasks.filter((task) => task.startsWith("FACTION:"))).toEqual([
      "FACTION:NiteSec:hacking",
    ]);
    expect(tasks.filter((task) => task.startsWith("CRIME:"))).toHaveLength(1);
    expect(fake.counters.factionWorkThrows).toBe(0);

    // /data/sleeves.json: § 6.1 state and § 7.10 status.
    const file = sleevesFile(fake);
    expect(file.version).toBe(1);
    const reset = fake.ns.getResetInfo();
    expect(file.state.resetMarker).toEqual({
      lastAugReset: reset.lastAugReset,
      lastNodeReset: reset.lastNodeReset,
    });
    expect(file.state.bladeburnerInfiltrating).toBe(false);
    expect(file.state.sleeves).toHaveLength(2);
    file.state.sleeves.forEach((record, index) => {
      expect(record.lastSet).toBe(tasks[index]);
      expect(record.lastSetAt).toBe(now);
      expect(record.manual).toBeNull();
      expect(record.rejectedWork).toEqual({});
    });
    expect(file.state).toEqual(cycle.state);
    expect(file.status).toMatchObject({
      at: now,
      state: "running",
      bitNode: 10,
      numSleeves: 2,
      paused: false,
      pauseReason: null,
      lastError: null,
      configWarnings: [],
      coordination: {
        fresh: true,
        ageSec: (now - (status.coordination?.at ?? Number.NaN)) / 1000,
        savingFor: null,
        repFactions: ["NiteSec", "CyberSec"],
        playerFaction: "NiteSec",
      },
    });
    expect(file.status.nextEvalAt).toBe(now + config.sleeves.evalIntervalSec * 1000);
    expect(file.status.budget.reserve).toBe(config.sleeves.reserve);
    expect(file.status.sleeves.map((sleeve) => [sleeve.index, sleeve.phase, sleeve.task])).toEqual(
      tasks.map((task, index) => [index, task.startsWith("FACTION:") ? "faction" : "crime", task]),
    );
    for (const sleeve of file.status.sleeves) {
      expect(sleeve.desired).toBe(sleeve.task);
      expect(sleeve.manualUntil).toBeNull();
      expect(sleeve.reason.length).toBeGreaterThan(0);
    }

    // C3: exactly one decision line on the print channel; the terminal gets
    // the same summary only when logging.tprintDecisions is on, and nothing else.
    expect(decisionLines(fake)).toHaveLength(1);
    expect(decisionLines(fake)[0]).toMatch(
      /^sleeves: decision sleeves=2 writes=2 buys=0 paused=no /,
    );
    const terminal = fake.inspect().tprintLogs.filter((line) => line.includes("sleeves:"));
    expect(terminal).toEqual(config.logging.tprintDecisions ? decisionLines(fake) : []);
  });

  it("without a fresh main tick the worker pauses spending; the next main tick clears it", async () => {
    const { fake, config } = world(1024);
    await mainTick(fake, config);
    runSleevesOnce(workerNs(fake), config, fake.clock.now());
    expect(sleevesFile(fake).status.paused).toBe(false);

    // Main stops writing; coordination ages past coordinationMaxAgeSec.
    await fake.clock.advance((COORDINATION_MAX_AGE_SEC + 1) * 1000);
    runSleevesOnce(workerNs(fake), config, fake.clock.now());
    const stale = sleevesFile(fake).status;
    expect(stale.paused).toBe(true);
    expect(stale.pauseReason).toMatch(/^paused: coordination unavailable \(/);
    expect(stale.coordination.fresh).toBe(false);
    // No coordination means no faction phase: the faction sleeve falls through.
    expect(
      fake.inspect().sleeves.sleeves.filter((sleeve) => sleeve.task.startsWith("FACTION:")),
    ).toEqual([]);

    await mainTick(fake, config);
    runSleevesOnce(workerNs(fake), config, fake.clock.now());
    const fresh = sleevesFile(fake).status;
    expect(fresh.paused).toBe(false);
    expect(fresh.coordination.fresh).toBe(true);
    expect(fake.inspect().sleeves.sleeves.map((sleeve) => sleeve.task)).toContain(
      "FACTION:NiteSec:hacking",
    );
    // Main ran again but the worker was already launched once by tick 1.
    expect(workerExecs(fake)).toHaveLength(1);
  });

  it("too little home RAM: not-launched with need/free, and the sleeve API is never touched", async () => {
    const { fake, config } = world(64);
    await mainTick(fake, config);
    expect(statusFile(fake).sleeves).toEqual({
      state: "not-launched",
      reason: "need 73.20 GB, free 64.00 GB",
    });
    expect(workerExecs(fake)).toEqual([]);
    expect(fake.counters.sleeveCalls).toBe(0);
    expect(fake.fs.exists(SLEEVES_PATH)).toBe(false);
  });
});
