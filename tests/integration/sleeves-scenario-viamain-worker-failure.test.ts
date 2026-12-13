/**
 * A worker evaluation failure during a viaMain scenario is the worker's, not
 * main's: the run rejects naming the worker evaluation and saying main did not
 * crash, even though the throw reaches `runOrchestrator`'s catch (the worker
 * evaluates inside the loop's post-tick sleep) and the loop records it as an
 * `exception` event. The run never continues past the failure: no later
 * worker evaluation runs on the coordination of an un-evaluated tick, and no
 * shortened trace is returned (Iron Law 10).
 *
 * Main's own crash path is `sleeves-scenario-viamain-crash.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const injected = vi.hoisted(() => ({ failOnCall: 0, calls: 0 }));

vi.mock("../../packages/suite/src/sleeves/run", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../packages/suite/src/sleeves/run")>();
  return {
    ...actual,
    runSleevesOnce: (...args: Parameters<typeof actual.runSleevesOnce>) => {
      injected.calls += 1;
      if (injected.calls === injected.failOnCall) throw new Error("injected evaluation failure");
      return actual.runSleevesOnce(...args);
    },
  };
});

const { runSleevesScenario } =
  await import("../../packages/suite/src/simulation/runSleevesScenario");

const options = {
  bitNode: 10,
  money: 1e10,
  sleeves: [{ shock: 0, sync: 100, memory: 10, skills: { dexterity: 30, agility: 30 } }],
  evaluations: 4,
  viaMain: true,
} as const;

beforeEach(() => {
  injected.calls = 0;
  injected.failOnCall = 0;
});

describe("runSleevesScenario viaMain worker evaluation failure", () => {
  it("rejects naming the worker evaluation, not a main crash, and stops there", async () => {
    injected.failOnCall = 2; // evaluation 1, after main tick 1
    const outcome = runSleevesScenario(options);
    await expect(outcome).rejects.toThrow(
      "runSleevesScenario viaMain: tick 1: worker evaluation 1 failed (main did not crash): injected evaluation failure",
    );
    await expect(outcome).rejects.not.toThrow(/main crashed/);
    // Evaluations 0 and 1 were attempted; 2 and 3 never ran.
    expect(injected.calls).toBe(2);
  });

  it("attributes a failure in the first evaluation to evaluation 0", async () => {
    injected.failOnCall = 1;
    await expect(runSleevesScenario(options)).rejects.toThrow(
      "runSleevesScenario viaMain: tick 0: worker evaluation 0 failed (main did not crash): injected evaluation failure",
    );
    expect(injected.calls).toBe(1);
  });

  it("runs every evaluation when the worker does not fail", async () => {
    const result = await runSleevesScenario(options);
    expect(injected.calls).toBe(4);
    expect(result.tasksByEvaluation).toHaveLength(4);
  });
});
