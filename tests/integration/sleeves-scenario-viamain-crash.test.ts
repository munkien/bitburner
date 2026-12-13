/**
 * A crash of main's own tick during a viaMain scenario rejects the run as a
 * main crash with the tick and the reason (Iron Law 10), never as a worker
 * failure, never as a worker evaluation on the previous tick's coordination,
 * and never as a silently shortened trace. Both crash points are inside the
 * real `runOrchestrator` try block, so the loop's own crash handling (and its
 * watchdog restart pause) is exercised:
 * - `shouldCrash` (the loop's crash hook, via `mainShouldCrash`), before `runTick`;
 * - a throw from `decide`, inside `runTick` itself.
 *
 * Worker evaluation failures are `sleeves-scenario-viamain-worker-failure.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const injected = vi.hoisted(() => ({ decideFailOnCall: 0, decideCalls: 0, workerCalls: 0 }));

vi.mock("../../packages/suite/src/orchestrator/decide", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../packages/suite/src/orchestrator/decide")>();
  return {
    ...actual,
    decide: (...args: Parameters<typeof actual.decide>) => {
      injected.decideCalls += 1;
      if (injected.decideCalls === injected.decideFailOnCall) {
        throw new Error("injected decide failure");
      }
      return actual.decide(...args);
    },
  };
});

vi.mock("../../packages/suite/src/sleeves/run", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../packages/suite/src/sleeves/run")>();
  return {
    ...actual,
    runSleevesOnce: (...args: Parameters<typeof actual.runSleevesOnce>) => {
      injected.workerCalls += 1;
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
  injected.decideFailOnCall = 0;
  injected.decideCalls = 0;
  injected.workerCalls = 0;
});

describe("runSleevesScenario viaMain main crash", () => {
  it("rejects a shouldCrash tick as a main crash, after only the earlier evaluations", async () => {
    const outcome = runSleevesScenario({ ...options, mainShouldCrash: (tick) => tick === 1 });
    await expect(outcome).rejects.toThrow(
      "runSleevesScenario viaMain: tick 1: main crashed: orchestrator: simulated crash at tick 1",
    );
    await expect(outcome).rejects.not.toThrow(/worker evaluation/);
    // Evaluation 0 ran after tick 0; nothing evaluated on tick 0's coordination after the crash.
    expect(injected.workerCalls).toBe(1);
  });

  it("rejects a throw inside runTick (decide) as a main crash", async () => {
    injected.decideFailOnCall = 3; // tick 2's decision
    const outcome = runSleevesScenario(options);
    await expect(outcome).rejects.toThrow(
      "runSleevesScenario viaMain: tick 2: main crashed: injected decide failure",
    );
    await expect(outcome).rejects.not.toThrow(/worker evaluation/);
    expect(injected.workerCalls).toBe(2);
  });

  it("completes when main never crashes", async () => {
    const result = await runSleevesScenario({ ...options, mainShouldCrash: () => false });
    expect(injected.workerCalls).toBe(4);
    expect(result.tasksByEvaluation).toHaveLength(4);
  });
});
