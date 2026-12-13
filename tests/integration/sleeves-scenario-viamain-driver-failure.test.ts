/**
 * A failure of the viaMain scenario driver itself (its timeline, planner
 * world, trace capture or game-time step, all run in the loop's post-tick
 * sleep) is the driver's, never main's: the run rejects with driver wording,
 * the tick and the last completed evaluation, and never says "main crashed",
 * even though the throw reaches `runOrchestrator`'s catch as an `exception`.
 *
 * Main's own crash is `sleeves-scenario-viamain-crash.test.ts`; a worker
 * evaluation failure is `sleeves-scenario-viamain-worker-failure.test.ts`.
 */
import { describe, expect, it } from "vitest";
import {
  runSleevesScenario,
  ViaMainPhaseError,
} from "../../packages/suite/src/simulation/runSleevesScenario";

const options = {
  bitNode: 10,
  money: 1e10,
  sleeves: [{ shock: 0, sync: 100, memory: 10, skills: { dexterity: 30, agility: 30 } }],
  evaluations: 4,
  viaMain: true,
} as const;

describe("runSleevesScenario viaMain driver failure", () => {
  it("attributes a bad player action (no sleeve 7) to the driver, not a main crash", async () => {
    const outcome = runSleevesScenario({
      ...options,
      playerActions: [{ atSec: 60, sleeve: 7, task: "CRIME:Mug" }],
    });
    await expect(outcome).rejects.toThrow(
      "runSleevesScenario viaMain: tick 1: scenario driver failed after evaluation 0 (main did not crash): fake sleeve world: no sleeve 7",
    );
    await expect(outcome).rejects.not.toThrow(/main crashed/);
    await expect(outcome).rejects.not.toThrow(/worker evaluation/);
    const error = await outcome.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ViaMainPhaseError);
    expect((error as ViaMainPhaseError).failure).toMatchObject({
      phase: "driver_after_tick",
      tick: 1,
      evaluation: 0,
    });
  });

  it("attributes a bad action at instant 0 to the driver before any evaluation", async () => {
    const outcome = runSleevesScenario({
      ...options,
      playerActions: [{ atSec: 0, sleeve: 7, task: "CRIME:Mug" }],
    });
    await expect(outcome).rejects.toThrow(
      "runSleevesScenario viaMain: tick 0: scenario driver failed before any worker evaluation (main did not crash): fake sleeve world: no sleeve 7",
    );
    await expect(outcome).rejects.not.toThrow(/main crashed/);
  });
});
