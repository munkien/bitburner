/**
 * The `viaMain` scenario driver (S5) sources coordination from the real
 * planner, never by injection: the requested rep goals and saving show up in
 * `/data/status.json` as main wrote them, and a requested state the planner
 * cannot produce is rejected instead of being faked.
 */
import { describe, expect, it } from "vitest";
import {
  runSleevesScenario,
  type SleevesScenarioOptions,
} from "../../packages/suite/src/simulation/runSleevesScenario";

const READY = {
  shock: 0,
  sync: 100,
  memory: 10,
  city: "Sector-12",
  skills: { dexterity: 30, agility: 30 },
};

const base: SleevesScenarioOptions = {
  bitNode: 10,
  money: 1e10,
  sleeves: [READY, READY],
  factions: [
    { name: "NiteSec", member: true, offers: ["hacking"] },
    { name: "CyberSec", member: true, offers: ["hacking"] },
  ],
  repFactions: [
    { faction: "NiteSec", targetRep: 50_000, currentRep: 1_000, augmentation: "Aug-N" },
    { faction: "CyberSec", targetRep: 10_000, currentRep: 500, augmentation: "Aug-C" },
  ],
  evaluations: 2,
  viaMain: true,
};

describe("runSleevesScenario viaMain", () => {
  it("main writes the requested goals and saving from the planner, and launches the worker once", async () => {
    const result = await runSleevesScenario({
      ...base,
      worldChanges: [
        {
          atEvaluation: 1,
          repFactions: [
            { faction: "CyberSec", targetRep: 10_000, currentRep: 7_000, augmentation: "Aug-C" },
          ],
          savingFor: { name: "Big Aug", price: 2e10 },
        },
      ],
    });
    const coordination = result.statusFile?.coordination;
    expect(coordination?.savingFor).toEqual({ name: "Big Aug", price: 2e10 });
    expect(coordination?.playerFaction).toBeNull();
    expect(coordination?.repFactions).toEqual([
      { faction: "CyberSec", targetRep: 10_000, currentRep: 7_000, augmentation: "Aug-C" },
    ]);
    expect(result.statusFile?.sleeves?.state).toBe("running");
    expect(result.execCalls).toEqual([{ script: "sleeves/worker.ts", host: "home", threads: 1 }]);
    // Evaluation 0 is the rep phase: the player's NiteSec gets the faction sleeve.
    expect(result.tasksByEvaluation[0]).toContain("FACTION:NiteSec:hacking");
    expect(result.tasksByEvaluation[1]).toContain("FACTION:CyberSec:hacking");
    expect(result.statusByEvaluation[1]?.paused).toBe(true);
  });

  it("rejects a playerFaction the planner would not work", async () => {
    await expect(runSleevesScenario({ ...base, playerFaction: "CyberSec" })).rejects.toThrow(
      /evaluation 0: playerFaction CyberSec cannot come from the planner \(it works NiteSec\)/,
    );
  });

  it("rejects repFactions out of planner order and goals added mid-run", async () => {
    await expect(
      runSleevesScenario({
        ...base,
        worldChanges: [
          {
            atEvaluation: 1,
            repFactions: [
              { faction: "Sector-12", targetRep: 5, currentRep: 1, augmentation: null },
            ],
          },
        ],
      }),
    ).rejects.toThrow(/Sector-12 first appears after evaluation 0/);
    await expect(
      runSleevesScenario({
        ...base,
        worldChanges: [
          {
            atEvaluation: 1,
            repFactions: [...(base.repFactions ?? [])].reverse(),
          },
        ],
      }),
    ).rejects.toThrow(/repFactions order CyberSec,NiteSec is not planner order NiteSec,CyberSec/);
  });
});
