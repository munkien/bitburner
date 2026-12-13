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
      const firstCrime = rest.findIndex((task) => task.startsWith("CRIME:"));
      expect(firstCrime, `sleeve ${sleeve} never commits a crime`).toBeGreaterThanOrEqual(0);
      for (const task of rest.slice(0, firstCrime)) {
        expect(task).toMatch(/^CLASS:Powerhouse Gym:(str|def|dex|agi)$/);
      }
      for (const task of rest.slice(firstCrime)) {
        expect(task).toMatch(/^CRIME:/);
      }
    }

    // Sync first (spec § 7.4.2): no ranked or gym task while sync < target.
    let sawSyncBelowTarget = false;
    result.statusByEvaluation.forEach((status, index) => {
      for (const sleeve of status.sleeves) {
        if ((sleeve.sync ?? 0) < SYNC_TARGET) {
          sawSyncBelowTarget = true;
          expect(["RECOVERY", "SYNCHRO", "IDLE"]).toContain(
            result.tasksByEvaluation[index]?.[sleeve.index],
          );
        }
      }
    });
    expect(sawSyncBelowTarget).toBe(true);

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

    // Reserve never breached at any write, purchase or evaluation end.
    expect(Math.min(...result.moneyTrace)).toBeGreaterThanOrEqual(RESERVE);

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
});
