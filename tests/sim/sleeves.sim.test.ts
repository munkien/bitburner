/**
 * A8 sleeves simulation (spec § 9 criterion 10).
 *
 * One day of game time in BN10 through the production worker loop
 * (`runSleevesWorker` → `runSleevesOnce`) over the fake sleeve world with its
 * process model on: 3 sleeves at shock 1 and sync 40, $1b, balanced preset,
 * one evaluation per 60 s. Recovery (shock 1 → 0 at 0.0015/s, ≈ 11 min) and
 * the sync to 50 (0.001/s at int 0, ≈ 2.8 h) both finish inside the window,
 * so every sleeve must pass RECOVERY → SYNCHRO → (gym →) crime, earn money
 * from crime, never take a ranked task below the sync target, never spend
 * below `sleeves.reserve`, and get at most one write per evaluation.
 */
import { describe, expect, it } from "vitest";
import {
  runSleevesScenario,
  type SleevesScenarioResult,
} from "../../packages/suite/src/simulation/runSleevesScenario";

const DAY_EVALUATIONS = (24 * 60 * 60) / 60;
// Balanced preset (spec § 5.1).
const RESERVE = 10_000_000;
const SYNC_TARGET = 50;
const START_MONEY = 1e9;
const EVAL_MS = 60_000;

/** Distinct live tasks one sleeve passed through, idle removed. */
function taskSequence(result: SleevesScenarioResult, sleeve: number): string[] {
  const sequence: string[] = [];
  for (const tasks of result.tasksByEvaluation) {
    const task = tasks[sleeve];
    if (task === undefined || task === "IDLE") continue;
    if (sequence[sequence.length - 1] !== task) sequence.push(task);
  }
  return sequence;
}

describe("sleeves 24 h BN10 simulation (sim)", () => {
  it("3 sleeves recover, sync to 50, train, then earn from crime within budget and write discipline", async () => {
    const started = Date.now();
    const result = await runSleevesScenario({
      bitNode: 10,
      money: START_MONEY,
      sleeves: [0, 1, 2].map(() => ({
        shock: 1,
        sync: 40,
        memory: 1,
        city: "Sector-12",
        task: "RECOVERY",
      })),
      evaluations: DAY_EVALUATIONS,
      processModel: true,
    });
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(result.tasksByEvaluation).toHaveLength(DAY_EVALUATIONS);

    // Phase order per sleeve: RECOVERY, SYNCHRO, then only gym until the first
    // crime, and only crime after it (no gym/crime flapping).
    for (const sleeve of [0, 1, 2]) {
      const sequence = taskSequence(result, sleeve);
      expect(sequence.slice(0, 2), `sleeve ${sleeve}: ${sequence.join(" → ")}`).toEqual([
        "RECOVERY",
        "SYNCHRO",
      ]);
      const rest = sequence.slice(2);
      // The gym step is pinned (scenarios.md Scenario 1): at stats 1 Shoplift
      // succeeds 0.041 < 0.5, and dex is its highest-weight combat stat
      // (Crimes.ts Shoplift: dex 1, agi 1; tie order str > def > dex > agi).
      expect(rest[0], `sleeve ${sleeve}: ${sequence.join(" → ")}`).toBe("CLASS:Powerhouse Gym:dex");
      const firstCrime = rest.findIndex((task) => task.startsWith("CRIME:"));
      expect(firstCrime, `sleeve ${sleeve} never commits a crime`).toBeGreaterThanOrEqual(1);
      for (const task of rest.slice(0, firstCrime)) {
        expect(task).toMatch(/^CLASS:Powerhouse Gym:(str|def|dex|agi)$/);
      }
      for (const task of rest.slice(firstCrime)) {
        expect(task).toMatch(/^CRIME:/);
      }
    }

    // One status per evaluation, 60 s apart, so status index i is evaluation i
    // (the same index `writes[].evaluation` carries).
    expect(result.statusByEvaluation).toHaveLength(DAY_EVALUATIONS);
    result.statusByEvaluation.forEach((status, index) => {
      const first = result.statusByEvaluation[0]?.at ?? 0;
      expect(status.at - first).toBe(index * EVAL_MS);
    });

    // Sync first (spec § 7.4.2): while a sleeve's sync is below the target its
    // decided task is RECOVERY or SYNCHRO, and no write gives it anything else.
    let sawSyncBelowTarget = false;
    const belowTarget = new Set<string>();
    result.statusByEvaluation.forEach((status, index) => {
      for (const sleeve of status.sleeves) {
        if ((sleeve.sync ?? 0) < SYNC_TARGET) {
          sawSyncBelowTarget = true;
          belowTarget.add(`${index}:${sleeve.index}`);
          expect(["RECOVERY", "SYNCHRO"]).toContain(sleeve.desired);
        }
      }
    });
    expect(sawSyncBelowTarget).toBe(true);
    for (const write of result.writes) {
      if (belowTarget.has(`${write.evaluation}:${write.sleeve}`)) {
        expect(["setToShockRecovery", "setToSynchronize"]).toContain(write.call);
      }
    }

    // Crime income: from the first evaluation where every sleeve commits a
    // crime (no gym cost any more) to the end, money only grows from crime.
    const allCrime = result.tasksByEvaluation.findIndex((tasks) =>
      tasks.every((task) => task.startsWith("CRIME:")),
    );
    expect(allCrime).toBeGreaterThanOrEqual(0);
    expect(allCrime).toBeLessThan(DAY_EVALUATIONS - 1);
    const last = result.moneyByEvaluation[DAY_EVALUATIONS - 1] ?? 0;
    const atCrime = result.moneyByEvaluation[allCrime] ?? Infinity;
    expect(last - atCrime).toBeGreaterThan(0);

    // Reserve never breached at any write, purchase or evaluation end. With
    // $1b the reserve is far away; the tight-wallet run below makes it bind.
    expect(Math.min(...result.moneyTrace)).toBeGreaterThanOrEqual(RESERVE);
    // The gym really cost money: the lowest balance is below the start.
    expect(Math.min(...result.moneyByEvaluation)).toBeLessThan(START_MONEY);

    // ≤ 1 task write per sleeve per evaluation across the whole trace.
    const seen = new Set<string>();
    for (const write of result.writes) {
      const key = `${write.evaluation}:${write.sleeve}`;
      expect(seen.has(key), `second write to sleeve ${write.sleeve} in ${write.evaluation}`).toBe(
        false,
      );
      seen.add(key);
    }
    expect(result.factionWorkThrows).toBe(0);
  }, 90_000);

  it("with the wallet just above the reserve, the gym never runs and money never dips below the reserve", async () => {
    // Spare $100k → cap $10k per evaluation, below one evaluation of
    // Powerhouse Gym ($2,400/s × 60 s = $144k per sleeve, LocationsMetadata.ts
    // costMult 20 × ClassWork $120/s). Unguarded, the fake's gym would charge
    // $2,400/s per sleeve and cross the reserve within the first minute.
    const money = RESERVE + 100_000;
    const evaluations = 300; // past recovery and the sync to 50 (≈ 2.8 h)
    const result = await runSleevesScenario({
      bitNode: 10,
      money,
      sleeves: [0, 1, 2].map(() => ({
        shock: 1,
        sync: 40,
        memory: 1,
        city: "Sector-12",
        task: "RECOVERY",
      })),
      evaluations,
      processModel: true,
    });
    const allTasks = result.tasksByEvaluation.flat();
    expect(allTasks.some((task) => task.startsWith("CLASS:"))).toBe(false);
    expect(allTasks.some((task) => task.startsWith("CRIME:"))).toBe(true);
    const skipped = result.statusByEvaluation.flatMap((status) => status.sleeves);
    expect(skipped.some((sleeve) => /gym skipped/.test(sleeve.reason))).toBe(true);
    // The trajectory starts $100k above the reserve and never goes below it.
    expect(result.moneyTrace[0]).toBeGreaterThanOrEqual(RESERVE);
    expect(Math.min(...result.moneyTrace)).toBeGreaterThanOrEqual(RESERVE);
    expect(Math.min(...result.moneyTrace)).toBeLessThanOrEqual(money);
    expect(result.writes.some((write) => write.call === "setToGymWorkout")).toBe(false);
  }, 60_000);
});
