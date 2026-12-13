/**
 * A main-loop crash during a viaMain scenario must reject the run with the
 * tick and reason (Iron Law 10), never turn into a worker evaluation on the
 * previous tick's coordination or a silently shortened trace. The crash is
 * raised inside the real `runOrchestrator` try block (the worker evaluation
 * runs in its post-tick sleep), so the loop's own crash handling is exercised.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/suite/src/sleeves/run", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../packages/suite/src/sleeves/run")>();
  let calls = 0;
  return {
    ...actual,
    runSleevesOnce: (...args: Parameters<typeof actual.runSleevesOnce>) => {
      calls += 1;
      if (calls === 2) throw new Error("injected evaluation failure");
      return actual.runSleevesOnce(...args);
    },
  };
});

const { runSleevesScenario } =
  await import("../../packages/suite/src/simulation/runSleevesScenario");

describe("runSleevesScenario viaMain crash", () => {
  it("rejects with the tick and the crash message", async () => {
    await expect(
      runSleevesScenario({
        bitNode: 10,
        money: 1e10,
        sleeves: [{ shock: 0, sync: 100, memory: 10, skills: { dexterity: 30, agility: 30 } }],
        evaluations: 4,
        viaMain: true,
      }),
    ).rejects.toThrow(/tick 1: main crashed: injected evaluation failure/);
  });
});
