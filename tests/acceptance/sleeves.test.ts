/**
 * A8 sleeves acceptance tests. Red by design until job S5.
 *
 * Generated from `docs/specs/sleeves-scenarios.md` (§ Scenarios,
 * § Anti-Scenarios, § Acceptance test shapes). The expected values come from
 * the spec and the cited v3.0.1 constants below, never from the
 * implementation: spec § 5.1 balanced preset, § 7 behaviour, § 15.1 user
 * decisions.
 *
 * Timing convention for the driver (decomposition.md § Interface Contracts):
 * evaluation `i` runs at t = i × 60 s on the fake clock. A player action or
 * reset at `atSec` is applied before the first evaluation with t ≥ atSec.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import {
  runSleevesScenario,
  type SleevesScenarioOptions,
  type SleevesScenarioResult,
  type SleevesScenarioSleeve,
} from "../../packages/suite/src/simulation/runSleevesScenario.ts";

// Balanced preset (spec § 5.1).
const RESERVE = 10_000_000;
const SPEND_SHARE = 0.1;
const EVAL_SEC = 60;
const MANUAL_WINDOW_SEC = 1800;
const SYNC_TARGET = 50;
const MEMORY_FLOOR = 10;
// v3.0.1 SleeveCovenantPurchases.tsx:13-27 and Sleeve.ts:198-213.
const FIRST_SLEEVE_COST = 10e12;
const memoryStepCost = (memory: number): number => 1e12 * Math.pow(1.02, memory - 1);

/** A sleeve past recovery and sync whose best crime (Shoplift, success 1) needs no gym. */
function ready(overrides: Partial<SleevesScenarioSleeve> = {}): SleevesScenarioSleeve {
  return {
    shock: 0,
    sync: 100,
    memory: MEMORY_FLOOR,
    city: "Sector-12",
    skills: { dexterity: 30, agility: 30 },
    ...overrides,
  };
}

/** The sequence of distinct live tasks one sleeve passed through, idle removed. */
function taskSequence(result: SleevesScenarioResult, sleeve: number): string[] {
  const sequence: string[] = [];
  for (const tasks of result.tasksByEvaluation) {
    const task = tasks[sleeve];
    if (task === undefined || task === "IDLE") continue;
    if (sequence[sequence.length - 1] !== task) sequence.push(task);
  }
  return sequence;
}

/** No sleeve received more than one task write in any evaluation (spec § 7.2). */
function expectOneWritePerSleevePerEvaluation(result: SleevesScenarioResult): void {
  const seen = new Set<string>();
  for (const write of result.writes) {
    const key = `${write.evaluation}:${write.sleeve}`;
    expect(
      seen.has(key),
      `second write to sleeve ${write.sleeve} in evaluation ${write.evaluation}`,
    ).toBe(false);
    seen.add(key);
  }
}

const CYBERSEC = { name: "CyberSec", member: true, offers: ["hacking"] as const };
const NITESEC = { name: "NiteSec", member: true, offers: ["hacking"] as const };
const SECTOR12 = {
  name: "Sector-12",
  member: true,
  offers: ["hacking", "field", "security"] as const,
};

describe("Scenario 1: fresh BN10 — recover, sync to 50, gym, then crime", () => {
  it("passes RECOVERY → SYNCHRO → Powerhouse dex → Shoplift with no ranked task before sync 50", async () => {
    const result = await runSleevesScenario({
      bitNode: 10,
      money: 1e9,
      sleeves: [{ shock: 1, sync: 40, memory: 1, city: "Sector-12", task: "RECOVERY" }],
      evaluations: 240,
      processModel: true,
    });
    expect(taskSequence(result, 0)).toEqual([
      "RECOVERY",
      "SYNCHRO",
      "CLASS:Powerhouse Gym:dex",
      "CRIME:Shoplift",
    ]);
    // Phase order (spec § 7.4.2): nothing ranked or gym while sync < target.
    result.statusByEvaluation.forEach((status, index) => {
      const sleeve = status.sleeves[0];
      if (sleeve !== undefined && (sleeve.sync ?? 0) < SYNC_TARGET) {
        expect(["RECOVERY", "SYNCHRO", "IDLE"]).toContain(result.tasksByEvaluation[index]?.[0]);
      }
    });
    expect(
      result.statusByEvaluation.some((status) => status.sleeves.some((s) => s.phase === "manual")),
    ).toBe(false);
    expectOneWritePerSleevePerEvaluation(result);
    // C3: the gym line names the crime-success threshold.
    expect(
      result.printLogs.some((line) => /sleeve=0 gym "Powerhouse Gym" dex .*<0\.50/.test(line)),
    ).toBe(true);
  });
});

describe("Scenario 2: rep-target faction", () => {
  const base: SleevesScenarioOptions = {
    bitNode: 10,
    money: 1e10,
    sleeves: [ready(), ready(), ready()],
    factions: [NITESEC, CYBERSEC, SECTOR12],
    repFactions: [
      {
        faction: "NiteSec",
        targetRep: 50_000,
        currentRep: 1_000,
        augmentation: "Neural-Retention Enhancement",
      },
      { faction: "CyberSec", targetRep: 10_000, currentRep: 500, augmentation: "BitWire" },
    ],
    playerFaction: "NiteSec",
    evaluations: 1,
    viaMain: true,
  };

  const factionTasks = (result: SleevesScenarioResult, evaluation = 0): string[] =>
    (result.tasksByEvaluation[evaluation] ?? []).filter((task) => task.startsWith("FACTION:"));

  it("with defaults, puts exactly one sleeve on the player's NiteSec and none on CyberSec", async () => {
    const result = await runSleevesScenario(base);
    expect(result.statusFile?.coordination?.repFactions.map((entry) => entry.faction)).toEqual([
      "NiteSec",
      "CyberSec",
    ]);
    expect(result.statusFile?.coordination?.playerFaction).toBe("NiteSec");
    expect(factionTasks(result)).toEqual(["FACTION:NiteSec:hacking"]);
    const others = (result.tasksByEvaluation[0] ?? []).filter(
      (task) => !task.startsWith("FACTION:"),
    );
    expect(others).toHaveLength(2);
    for (const task of others) expect(task.startsWith("CRIME:")).toBe(true);
    expect(result.factionWorkThrows).toBe(0);
  });

  it("with maxSleeves 2, one sleeve each on NiteSec and CyberSec, never two on one faction", async () => {
    const result = await runSleevesScenario({
      ...base,
      config: { phases: { faction: { maxSleeves: 2 } } },
    });
    expect(factionTasks(result).sort()).toEqual([
      "FACTION:CyberSec:hacking",
      "FACTION:NiteSec:hacking",
    ]);
  });

  it("with maxSleevesOnPlayerFaction 0, skips NiteSec and takes CyberSec", async () => {
    const result = await runSleevesScenario({
      ...base,
      config: { phases: { faction: { maxSleevesOnPlayerFaction: 0 } } },
    });
    expect(factionTasks(result)).toEqual(["FACTION:CyberSec:hacking"]);
  });

  it("keeps the faction while saving (purchases paused) and falls through once CyberSec is met", async () => {
    const result = await runSleevesScenario({
      ...base,
      sleeves: [
        ready({ purchasableAugs: [{ name: "Wired Reflexes", cost: 1e6 }] }),
        ready(),
        ready(),
      ],
      evaluations: 3,
      worldChanges: [
        {
          atEvaluation: 1,
          repFactions: [
            { faction: "CyberSec", targetRep: 10_000, currentRep: 6_000, augmentation: "BitWire" },
          ],
          playerFaction: null,
          savingFor: { name: "Neurotrophic", price: 5e9 },
        },
        { atEvaluation: 2, repFactions: [], savingFor: { name: "Neurotrophic", price: 5e9 } },
      ],
    });
    expect(factionTasks(result, 1)).toEqual(["FACTION:CyberSec:hacking"]);
    expect(factionTasks(result, 2)).toEqual([]);
    expect(result.purchases.filter((p) => p.evaluation >= 1 && p.cost > 0)).toHaveLength(0);
    expect(
      result.printLogs.some((line) => line.includes("paused: saving for Neurotrophic at 5e9")),
    ).toBe(true);
  });
});

describe("Scenario 3: Covenant — memory floor, then sleeves, then memory (one buy per evaluation)", () => {
  const covenant = { bitNode: 10, covenantMember: true } as const;

  it("3a: buys augs cheapest first, then one new sleeve, and no memory", async () => {
    const money = 1.2e14;
    const result = await runSleevesScenario({
      ...covenant,
      covenantSleevesBought: 0,
      money,
      sleeves: [
        ready({
          purchasableAugs: [
            { name: "A", cost: 5e8 },
            { name: "B", cost: 2e9 },
          ],
        }),
        ready({ purchasableAugs: [{ name: "A", cost: 5e8 }] }),
      ],
      evaluations: 1,
    });
    expect(result.purchases.map((p) => [p.kind, p.sleeve, p.what])).toEqual([
      ["aug", 0, "A"],
      ["aug", 1, "A"],
      ["aug", 0, "B"],
      ["sleeve", null, expect.any(String)],
    ]);
    expect(result.purchases[3]?.cost).toBe(FIRST_SLEEVE_COST);
    const spent = result.purchases.reduce((sum, p) => sum + p.cost, 0);
    expect(spent).toBeLessThanOrEqual(SPEND_SHARE * (money - RESERVE));
    expect(Math.min(...result.moneyTrace)).toBeGreaterThanOrEqual(RESERVE);
    expect(result.printLogs.some((line) => /buy .*spent=.*\/cap=.*reserve=1e7/.test(line))).toBe(
      true,
    );
  });

  it("3b: next evaluation floors the new memory-1 sleeve instead of buying the next sleeve", async () => {
    const result = await runSleevesScenario({
      ...covenant,
      covenantSleevesBought: 0,
      money: 1.2e14,
      sleeves: [ready(), ready()],
      evaluations: 2,
    });
    const second = result.purchases.filter((p) => p.evaluation === 1);
    expect(second.map((p) => [p.kind, p.sleeve])).toEqual([["memory", 2]]);
    expect(second[0]?.cost).toBeCloseTo(memoryStepCost(1), -6);
  });

  it("3c: with all 5 Covenant sleeves bought, buys one memory step for the lowest-memory sleeve", async () => {
    const result = await runSleevesScenario({
      ...covenant,
      covenantSleevesBought: 5,
      money: 1.5e13,
      sleeves: [ready({ memory: 10 }), ready({ memory: 30 })],
      evaluations: 1,
    });
    expect(result.purchases.map((p) => [p.kind, p.sleeve])).toEqual([["memory", 0]]);
    expect(result.purchases[0]?.cost).toBeCloseTo(memoryStepCost(10), -6);
  });

  it("3d: strict — an unaffordable floor step blocks every Covenant buy this evaluation", async () => {
    const result = await runSleevesScenario({
      ...covenant,
      covenantSleevesBought: 0,
      money: 5e12,
      sleeves: [ready({ memory: 3 }), ready({ memory: 10 })],
      evaluations: 1,
    });
    expect(memoryStepCost(3)).toBeGreaterThan(SPEND_SHARE * (5e12 - RESERVE));
    expect(result.purchases.filter((p) => p.kind === "memory" || p.kind === "sleeve")).toHaveLength(
      0,
    );
  });
});

describe("Scenario 4: player takes a sleeve", () => {
  it("respects a 30-minute window that restarts on a further change, then reclaims", async () => {
    const result = await runSleevesScenario({
      bitNode: 10,
      money: 1e9,
      sleeves: [
        ready({ task: "CRIME:Shoplift" }),
        ready({ task: "CRIME:Shoplift" }),
        ready({ task: "CRIME:Shoplift" }),
      ],
      factions: [SECTOR12],
      playerActions: [
        { atSec: 330, sleeve: 2, task: "CRIME:Mug" },
        { atSec: 930, sleeve: 2, task: "FACTION:Sector-12:hacking" },
      ],
      evaluations: 50,
    });
    // Detected at t=360, restarted at t=960 → window until 960 + 1800 = 2760.
    const restartAt = 960;
    const sleeve2Writes = result.writes.filter((w) => w.sleeve === 2);
    expect(sleeve2Writes.length).toBeGreaterThan(0);
    for (const write of sleeve2Writes)
      expect(write.atSec).toBeGreaterThanOrEqual(restartAt + MANUAL_WINDOW_SEC);
    expect(sleeve2Writes[0]?.atSec).toBeLessThan(restartAt + MANUAL_WINDOW_SEC + EVAL_SEC);
    expect(sleeve2Writes[0]?.call).toBe("setToCommitCrime");
    expect(sleeve2Writes[0]?.args).toContain("Shoplift");
    // No reclaim at the first window's end (t=2160).
    expect(result.tasksByEvaluation[36]?.[2]).toBe("FACTION:Sector-12:hacking");
    // Status names the manual state and its remaining time (spec § 7.10).
    const atT420 = result.statusByEvaluation[7]?.sleeves[2];
    expect(atT420?.phase).toBe("manual");
    expect(atT420?.desired).toBeNull();
    expect(atT420?.manualRemainingSec).toBeGreaterThanOrEqual(MANUAL_WINDOW_SEC - 2 * EVAL_SEC);
    expect(atT420?.manualRemainingSec).toBeLessThanOrEqual(MANUAL_WINDOW_SEC);
    expect(result.printLogs.some((line) => /sleeve=2 manual until/.test(line))).toBe(true);
    expect(result.printLogs.some((line) => /sleeve=2 reclaimed/.test(line))).toBe(true);
    // The manual sleeve's faction is occupied: nobody else works Sector-12, and no throw.
    expect(result.factionWorkThrows).toBe(0);
    for (const tasks of result.tasksByEvaluation) {
      expect(tasks.filter((t) => t.startsWith("FACTION:Sector-12")).length).toBeLessThanOrEqual(1);
    }
  });
});

describe("Scenario 5: Bladeburner support", () => {
  it("assigns two lowest-opportunity sleeves (one infiltrator while contracts are low) with hysteresis", async () => {
    const result = await runSleevesScenario({
      bitNode: 10,
      money: 1e9,
      sleeves: [
        ready({ skills: { dexterity: 30, agility: 30 } }),
        ready({ skills: { dexterity: 10, agility: 10 } }),
        ready({ skills: { dexterity: 20, agility: 20 } }),
        ready({ skills: { dexterity: 5, agility: 5 } }),
        ready({ sync: 30 }),
      ],
      inBladeburner: true,
      repFactions: [],
      contractCounts: { Tracking: 30, "Bounty Hunter": 4, Retirement: 50 },
      worldChanges: [
        { atEvaluation: 1, contractCounts: { Tracking: 30, "Bounty Hunter": 15, Retirement: 50 } },
        { atEvaluation: 2, contractCounts: { Tracking: 30, "Bounty Hunter": 25, Retirement: 50 } },
      ],
      evaluations: 3,
    });
    const at = (evaluation: number): string[] => [...(result.tasksByEvaluation[evaluation] ?? [])];
    const bb = (tasks: string[]): string[] => [tasks[1] ?? "", tasks[3] ?? ""].sort();
    expect(bb(at(0))).toEqual(["BLADEBURNER:General:Field Analysis", "INFILTRATE"]);
    expect(at(0)[0]?.startsWith("CRIME:")).toBe(true);
    expect(at(0)[2]?.startsWith("CRIME:")).toBe(true);
    expect(at(0)[4]).toBe("SYNCHRO");
    expect(bb(at(1))).toEqual(["BLADEBURNER:General:Field Analysis", "INFILTRATE"]);
    expect(bb(at(2))).toEqual([
      "BLADEBURNER:General:Field Analysis",
      "BLADEBURNER:General:Field Analysis",
    ]);
  });
});

describe("Scenario 6: no sleeves", () => {
  it("makes zero sleeve calls, never launches the worker, and reports unavailable with a reason", async () => {
    const result = await runSleevesScenario({
      bitNode: 1,
      sourceFile10: 0,
      money: 1e9,
      sleeves: [],
      evaluations: 0,
      viaMain: true,
      mainTicks: 20,
      homeFreeRam: 1024,
    });
    expect(result.sleeveCalls).toBe(0);
    expect(result.execCalls.some((call) => call.script === "sleeves/worker.ts")).toBe(false);
    expect(result.statusFile?.sleeves).toEqual({
      state: "unavailable",
      reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    });
    expect(result.printLogs.filter((line) => line.startsWith("sleeves: unavailable"))).toHaveLength(
      1,
    );
  });
});

describe("Scenario 7: aug install mid-run", () => {
  it("treats the prestige switch to RECOVERY as game-forced: no manual windows, no writes", async () => {
    const result = await runSleevesScenario({
      bitNode: 10,
      money: 1e9,
      sleeves: [ready({ task: "CRIME:Shoplift" }), ready({ task: "CRIME:Shoplift" })],
      resetAtSec: 120,
      evaluations: 5,
    });
    const resetEvaluation = 2; // t = 120
    expect(result.writes.filter((w) => w.evaluation === resetEvaluation)).toHaveLength(0);
    expect(result.tasksByEvaluation[resetEvaluation]).toEqual(["RECOVERY", "RECOVERY"]);
    for (const status of result.statusByEvaluation.slice(resetEvaluation)) {
      expect(status.sleeves.some((s) => s.phase === "manual")).toBe(false);
      for (const sleeve of status.sleeves) expect(sleeve.phase).toBe("recovery");
    }
  });
});

describe("Scenario 8: per-BitNode override", () => {
  it("applies a valid BN8 karma goal, drops an out-of-bounds share with one warning, and never throws", async () => {
    const strong = { strength: 100, defense: 100, dexterity: 100, agility: 100 };
    const money = 1e9;
    const result = await runSleevesScenario({
      bitNode: 8,
      sourceFile10: 1,
      money,
      karma: 0,
      sleeves: [ready({ skills: strong }), ready({ skills: strong })],
      config: {
        bitnodeOverrides: { "8": { phases: { crime: { karmaGoal: -54000 } }, maxSpendShare: 2 } },
      },
      evaluations: 3,
    });
    // Homicide: success min(1, (2·100 + 2·100 + 0.5·100 + 0.5·100)/975/1) ≈ 0.51,
    // karma/s 3·0.51/3 ≈ 0.51, the highest of the 12 crimes (Crimes.ts:139-160).
    expect(result.tasksByEvaluation[0]).toEqual(["CRIME:Homicide", "CRIME:Homicide"]);
    const warning =
      "sleeves.bitnodeOverrides.8.maxSpendShare: 2 out of bounds 0–1; base value kept";
    expect(result.sleevesFile?.status.configWarnings).toContain(warning);
    expect(result.printLogs.filter((line) => line.includes(warning))).toHaveLength(1);
    expect(result.sleevesFile?.status.budget.cap).toBeCloseTo(SPEND_SHARE * (money - RESERVE), 0);
    expect(result.sleevesFile?.status.lastError).toBeNull();
  });
});

describe("A1: spending guards over fixed seeds (anti-scenarios 1–3, 12)", () => {
  /** mulberry32: deterministic, committed seeds only. */
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const SEEDS = [
    1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377, 610, 987, 1597, 2584, 4181, 6765, 10946,
  ];

  it.each(SEEDS)(
    "seed %i: reserve, cap, pause, shock-0, BN10/Covenant and Covenant order hold",
    async (seed) => {
      const r = rng(seed);
      const bitNode = r() < 0.6 ? 10 : 1 + Math.floor(r() * 15);
      const covenantMember = r() < 0.7;
      const covenantSleevesBought = Math.floor(r() * 6);
      const money = [5e6, 2e7, 1e10, 1.2e13, 1.2e14][Math.floor(r() * 5)] ?? 1e10;
      const saving = r() < 0.3 ? { name: "Neurotrophic", price: 5e9 } : null;
      const sleeves: SleevesScenarioSleeve[] = Array.from({ length: 1 + Math.floor(r() * 4) }, () =>
        ready({
          shock: r() < 0.3 ? Math.round(r() * 50) : 0,
          memory: 1 + Math.floor(r() * 40),
          purchasableAugs: [
            { name: "A", cost: [0, 5e8, 2e9, 3e12][Math.floor(r() * 4)] ?? 5e8 },
            { name: "B", cost: [1e6, 4e10][Math.floor(r() * 2)] ?? 1e6 },
          ],
        }),
      );
      const result = await runSleevesScenario({
        bitNode,
        sourceFile10: 1,
        covenantMember,
        covenantSleevesBought,
        money,
        savingFor: saving,
        sleeves,
        evaluations: 1,
      });
      const positive = result.purchases.filter((p) => p.cost > 0);
      for (const p of positive) expect(p.balanceAfter).toBeGreaterThanOrEqual(RESERVE);
      const spent = positive.reduce((sum, p) => sum + p.cost, 0);
      expect(spent).toBeLessThanOrEqual(Math.max(0, SPEND_SHARE * (money - RESERVE)));
      if (saving !== null) expect(positive).toHaveLength(0);
      for (const p of result.purchases.filter((x) => x.kind === "aug")) {
        expect(sleeves[p.sleeve ?? -1]?.shock).toBe(0);
      }
      const covenantBuys = result.purchases.filter(
        (p) => p.kind === "memory" || p.kind === "sleeve",
      );
      if (bitNode !== 10 || !covenantMember) expect(covenantBuys).toHaveLength(0);
      expect(covenantBuys.length).toBeLessThanOrEqual(1);
      const memoryBuy = covenantBuys.find((p) => p.kind === "memory");
      if (memoryBuy !== undefined && covenantSleevesBought < 5) {
        // Above-floor memory waits while a sleeve is purchasable.
        expect(sleeves[memoryBuy.sleeve ?? -1]?.memory).toBeLessThan(MEMORY_FLOOR);
      }
      for (const p of result.purchases) {
        expect(Number.isFinite(p.cost) && p.cost >= 0).toBe(true);
      }
    },
  );
});

describe("A5: vacate-and-take in one evaluation (anti-scenario 5)", () => {
  it("writes the leaving sleeve before the taking sleeve and never makes the game throw", async () => {
    const result = await runSleevesScenario({
      bitNode: 10,
      money: 1e9,
      sleeves: [ready({ shock: 50, task: "FACTION:CyberSec:hacking" }), ready()],
      factions: [CYBERSEC],
      repFactions: [
        { faction: "CyberSec", targetRep: 10_000, currentRep: 500, augmentation: "BitWire" },
      ],
      playerFaction: null,
      config: { manualWindowSec: 0 },
      evaluations: 1,
    });
    const leave = result.writes.findIndex((w) => w.sleeve === 0 && w.call === "setToShockRecovery");
    const take = result.writes.findIndex((w) => w.sleeve === 1 && w.call === "setToFactionWork");
    expect(leave).toBeGreaterThanOrEqual(0);
    expect(take).toBeGreaterThan(leave);
    expect(result.factionWorkThrows).toBe(0);
    expect(result.tasksByEvaluation[0]).toEqual(["RECOVERY", "FACTION:CyberSec:hacking"]);
  });
});

describe("A7: main RAM boundary (anti-scenario 7)", () => {
  const suiteSrc = fileURLToPath(new URL("../../packages/suite/src", import.meta.url));
  async function bundle(entry: string): Promise<{ text: string; inputs: string[] }> {
    const result = await build({
      entryPoints: [path.join(suiteSrc, entry)],
      bundle: true,
      write: false,
      format: "esm",
      platform: "neutral",
      target: "es2022",
      legalComments: "none",
      logLevel: "silent",
      metafile: true,
    });
    return {
      text: result.outputFiles[0]?.text ?? "",
      inputs: Object.keys(result.metafile.inputs).map((input) =>
        path.relative(suiteSrc, path.resolve(input)),
      ),
    };
  }
  const SLEEVE_REFERENCE =
    /\.sleeve\b|\.bladeburner\.(?:inBladeburner|joinBladeburnerDivision|joinBladeburnerFaction|getContractNames|getOperationNames|getBlackOpNames|getNextBlackOp|getGeneralActionNames|getSkillNames|startAction|stopBladeburnerAction|getCurrentAction|getActionTime|getActionCurrentTime|getActionEstimatedSuccessChance|getActionRepGain|getActionRankGain|getActionRankLoss|getActionCountRemaining|getActionMaxLevel|getActionCurrentLevel|getActionAutolevel|setActionAutolevel|setActionLevel|getRank|getSkillPoints|getSkillLevel|getSkillUpgradeCost|upgradeSkill|getTeamSize|setTeamSize|getCity|switchCity|getCityEstimatedPopulation|getCityCommunities|getCityChaos|getStamina|getBonusTime)\b|\.gang\.(?:inGang|getGangInformation|getMemberNames|getMemberInformation|canRecruitMember|getRecruitsAvailable|respectForNextRecruit|recruitMember|getTaskNames|setMemberTask|getTaskStats|getEquipmentNames|getEquipmentCost|getEquipmentType|getEquipmentStats|purchaseEquipment|ascendMember|getAscensionResult|setTerritoryWarfare)\b|getSleeve|setToShockRecovery|setToSynchronize|setToCommitCrime|setToGymWorkout|setToBladeburnerAction|purchaseSleeveAug|purchaseSleeve|getMemoryUpgradeCost|upgradeMemory|getActionCountRemaining|getGangInformation/;

  it("main.ts is slim; orchestration worker bundles the sleeves launcher without sleeve/bladeburner/gang references, and the sleeves worker has them", async () => {
    const main = await bundle("main.ts");
    expect([...main.inputs].sort()).toEqual(["bootstrap/router.ts", "main.ts"]);
    expect(SLEEVE_REFERENCE.test(main.text)).toBe(false);

    const orchestrator = await bundle(path.join("orchestrator", "worker.ts"));
    expect(orchestrator.inputs).toContain(path.join("sleeves", "launch.ts"));
    expect(orchestrator.inputs).toContain(path.join("sleeves", "coordination.ts"));
    expect(orchestrator.inputs).not.toContain(path.join("sleeves", "types.ts"));
    expect(SLEEVE_REFERENCE.test(orchestrator.text)).toBe(false);

    const worker = await bundle("sleeves/worker.ts");
    expect(SLEEVE_REFERENCE.test(worker.text)).toBe(true);
  });
});

describe("A11: sync first (anti-scenario 11)", () => {
  it("a shock-0 sleeve at sync 30 only synchronizes, even with a rep faction, Bladeburner and a good crime available", async () => {
    const result = await runSleevesScenario({
      bitNode: 10,
      money: 1e9,
      sleeves: [ready({ sync: 30 })],
      factions: [CYBERSEC],
      repFactions: [
        { faction: "CyberSec", targetRep: 10_000, currentRep: 500, augmentation: "BitWire" },
      ],
      inBladeburner: true,
      contractCounts: { Tracking: 30, "Bounty Hunter": 30, Retirement: 30 },
      evaluations: 1,
    });
    expect(result.writes.map((w) => [w.sleeve, w.call])).toEqual([[0, "setToSynchronize"]]);
    expect(result.tasksByEvaluation[0]).toEqual(["SYNCHRO"]);
  });
});

describe("A14: a $0 purchase is always allowed (anti-scenario 14)", () => {
  it("buys the free aug below reserve while saving, and not the paid one", async () => {
    const result = await runSleevesScenario({
      bitNode: 10,
      money: 5e6,
      savingFor: { name: "Neurotrophic", price: 5e9 },
      sleeves: [
        ready({
          purchasableAugs: [
            { name: "Free", cost: 0 },
            { name: "Paid", cost: 1e6 },
          ],
        }),
      ],
      evaluations: 1,
    });
    expect(5e6).toBeLessThan(RESERVE);
    expect(result.purchases.map((p) => [p.kind, p.what, p.cost])).toEqual([["aug", "Free", 0]]);
  });
});
