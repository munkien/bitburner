/**
 * S2: sleeve crime formulas (spec § 7.4.5) and TaskKey identity (spec § 6.3).
 *
 * Expected crimes and chances come from the independent oracle in
 * `sleeves-test-oracle.ts` and from hand-checked values in the research note
 * (`research/sleeve-api-v3.0.1.md` § 6: Shoplift 0.041 at stats 1).
 */
import { describe, expect, it } from "vitest";
import { bestCrime, crimeRates, crimeSuccess } from "../../packages/suite/src/sleeves/crime.ts";
import {
  isBladeburnerContractTask,
  isBladeburnerTask,
  parseTaskKey,
  taskFaction,
  taskKey,
  writeTaskKey,
} from "../../packages/suite/src/sleeves/tasks.ts";
import type { SleeveTask } from "../../packages/suite/src/sleeves/types.ts";
import {
  ORACLE_CRIMES,
  oracleBest,
  oracleSuccess,
  stats,
  type OracleStats,
} from "./sleeves-test-oracle.ts";

function person(
  skills: OracleStats,
  mults: Partial<{ crime_success: number; crime_money: number }> = {},
) {
  return {
    skills,
    mults: { crime_success: 1, crime_money: 1, faction_rep: 1, ...mults },
  };
}

describe("crime formulas", () => {
  it("a fresh sleeve shoplifts at 0.041 (research § 6 worked example)", () => {
    const fresh = person(stats());
    expect(crimeSuccess(fresh, "Shoplift", 1)).toBeCloseTo(0.041, 3);
    expect(crimeSuccess(fresh, "Mug", 1)).toBeCloseTo(0.0205, 3);
    // $/s = 15e3 × 0.041 / 2 ≈ $307/s.
    expect(crimeRates(fresh, "Shoplift", 1).moneyPerSec).toBeCloseTo(307.7, 0);
  });

  it("matches the oracle for every crime at three stat profiles", () => {
    const profiles = [
      stats(),
      stats({ dexterity: 60, agility: 40, strength: 30, hacking: 20 }),
      stats({
        strength: 300,
        defense: 300,
        dexterity: 300,
        agility: 300,
        charisma: 200,
        hacking: 150,
        intelligence: 50,
      }),
    ];
    for (const profile of profiles) {
      for (const [name] of ORACLE_CRIMES) {
        expect(crimeSuccess(person(profile), name as "Shoplift", 1)).toBeCloseTo(
          oracleSuccess(profile, name),
          12,
        );
      }
    }
  });

  it("applies the BN14 crime success rate 0.4 and the sleeve's crime_success multiplier", () => {
    const profile = stats({ dexterity: 10, agility: 10 });
    expect(crimeSuccess(person(profile), "Shoplift", 14)).toBeCloseTo(
      oracleSuccess(profile, "Shoplift", 1, 0.4),
      12,
    );
    expect(crimeSuccess(person(profile, { crime_success: 1.5 }), "Shoplift", 1)).toBeCloseTo(
      oracleSuccess(profile, "Shoplift", 1.5),
      12,
    );
  });

  it("caps success at 1 and scales money by crime_money", () => {
    const strong = person(stats({ dexterity: 100, agility: 100 }), { crime_money: 2 });
    const rates = crimeRates(strong, "Shoplift", 1);
    expect(rates.success).toBe(1);
    expect(rates.moneyPerSec).toBe((15e3 * 2) / 2);
    expect(rates.karmaPerSec).toBe(0.1 / 2);
  });

  it("picks the oracle's money argmax: fresh → Shoplift, mid stats → oracle, strong → oracle", () => {
    const fresh = stats();
    expect(bestCrime(person(fresh), "money", 1).crime.name).toBe("Shoplift");
    expect(oracleBest(fresh, "money")).toBe("Shoplift");
    const mid = stats({
      strength: 80,
      defense: 80,
      dexterity: 120,
      agility: 90,
      charisma: 40,
      hacking: 50,
    });
    expect(bestCrime(person(mid), "money", 1).crime.name).toBe(oracleBest(mid, "money"));
    const strong = stats({
      strength: 400,
      defense: 400,
      dexterity: 400,
      agility: 400,
      charisma: 400,
      hacking: 400,
    });
    expect(bestCrime(person(strong), "money", 1).crime.name).toBe(oracleBest(strong, "money"));
  });

  it("picks Homicide under the karma objective for a strong combat sleeve", () => {
    const combat = stats({ strength: 100, defense: 100, dexterity: 100, agility: 100 });
    expect(oracleBest(combat, "karma")).toBe("Homicide");
    expect(bestCrime(person(combat), "karma", 1).crime.name).toBe("Homicide");
  });

  it("in BN8 the money objective ranks by success alone (every crime pays $0)", () => {
    const profile = stats({ dexterity: 5, agility: 5 });
    const best = bestCrime(person(profile), "money", 8);
    // Shoplift has the lowest difficulty, so the highest success at these stats.
    const highest = ORACLE_CRIMES.map(
      ([name]) => [name, oracleSuccess(profile, name)] as const,
    ).sort((a, b) => b[1] - a[1])[0]?.[0];
    expect(best.crime.name).toBe(highest);
    expect(best.moneyPerSec).toBe(0);
  });

  it("breaks an exact rate tie by the higher success, then table order", () => {
    // Every success capped at 1 in BN8: all tie on success → table order picks Shoplift.
    const godlike = stats({
      hacking: 1e6,
      strength: 1e6,
      defense: 1e6,
      dexterity: 1e6,
      agility: 1e6,
      charisma: 1e6,
    });
    expect(bestCrime(person(godlike), "money", 8).crime.name).toBe("Shoplift");
  });
});

describe("taskKey (spec § 6.3)", () => {
  const cases: [SleeveTask | null, string][] = [
    [null, "IDLE"],
    [{ type: "RECOVERY" }, "RECOVERY"],
    [{ type: "SYNCHRO" }, "SYNCHRO"],
    [{ type: "SUPPORT" }, "SUPPORT"],
    [{ type: "INFILTRATE", cyclesWorked: 5, cyclesNeeded: 300 }, "INFILTRATE"],
    [
      { type: "CRIME", crimeType: "Mug", cyclesWorked: 3, cyclesNeeded: 20, tasksCompleted: 7 },
      "CRIME:Mug",
    ],
    [
      { type: "FACTION", factionName: "CyberSec", factionWorkType: "hacking" },
      "FACTION:CyberSec:hacking",
    ],
    [{ type: "CLASS", location: "Powerhouse Gym", classType: "dex" }, "CLASS:Powerhouse Gym:dex"],
    [{ type: "COMPANY", companyName: "ECorp" }, "COMPANY:ECorp"],
    [
      {
        type: "BLADEBURNER",
        actionType: "General",
        actionName: "Field Analysis",
        cyclesWorked: 1,
        cyclesNeeded: 2,
        tasksCompleted: 0,
      },
      "BLADEBURNER:General:Field Analysis",
    ],
  ];
  it.each(cases)("%j → %s", (task, key) => {
    expect(taskKey(task)).toBe(key);
  });

  it("ignores progress fields", () => {
    const a = taskKey({
      type: "CRIME",
      crimeType: "Shoplift",
      cyclesWorked: 1,
      cyclesNeeded: 10,
      tasksCompleted: 0,
    });
    const b = taskKey({
      type: "CRIME",
      crimeType: "Shoplift",
      cyclesWorked: 9,
      cyclesNeeded: 10,
      tasksCompleted: 44,
    });
    expect(a).toBe(b);
  });

  it("maps an unknown type to OTHER:<type>", () => {
    expect(taskKey({ type: "GRAFTING" } as unknown as SleeveTask)).toBe("OTHER:GRAFTING");
  });

  it("parses keys back into their identifying fields", () => {
    expect(parseTaskKey("FACTION:Bachman & Associates:security")).toEqual({
      kind: "FACTION",
      faction: "Bachman & Associates",
      workType: "security",
    });
    expect(parseTaskKey("BLADEBURNER:Contracts:Bounty Hunter")).toEqual({
      kind: "BLADEBURNER",
      actionType: "Contracts",
      actionName: "Bounty Hunter",
    });
    expect(taskFaction("FACTION:NiteSec:hacking")).toBe("NiteSec");
    expect(taskFaction("CRIME:Mug")).toBeNull();
    expect(isBladeburnerTask("INFILTRATE")).toBe(true);
    expect(isBladeburnerTask("BLADEBURNER:General:Field Analysis")).toBe(true);
    expect(isBladeburnerContractTask("BLADEBURNER:General:Field Analysis")).toBe(false);
    expect(isBladeburnerContractTask("BLADEBURNER:Contracts:Tracking")).toBe(true);
  });

  it("names the live task each write produces (travel idles the sleeve)", () => {
    expect(writeTaskKey({ call: "travel", city: "Aevum" })).toBe("IDLE");
    expect(writeTaskKey({ call: "setToBladeburnerAction", action: "Infiltrate Synthoids" })).toBe(
      "INFILTRATE",
    );
    expect(writeTaskKey({ call: "setToBladeburnerAction", action: "Field Analysis" })).toBe(
      "BLADEBURNER:General:Field Analysis",
    );
    expect(writeTaskKey({ call: "setToGymWorkout", gym: "Powerhouse Gym", stat: "dex" })).toBe(
      "CLASS:Powerhouse Gym:dex",
    );
  });
});
