import { describe, expect, it } from "vitest";
import {
  ascensionMult,
  ascensionPointsGain,
  ascensionResult,
  canAscend,
  gangDiscount,
  gangExpGain,
  gangMoneyGain,
  gangRespectGain,
  gangSkillFromExp,
  gangWantedGain,
  gangWantedPenalty,
  memberPower,
  recruitsAvailable,
  respectForNextRecruit,
} from "../../packages/suite/src/gang/rules.ts";
import {
  GANG_CONSTANTS,
  GANG_TASK_STATS,
  type GangMemberInfo,
} from "../../packages/suite/src/gang/types.ts";

const task = GANG_TASK_STATS["Ransomware"]!;
const skills = { hack: 100, str: 1, def: 1, dex: 1, agi: 1, cha: 1 };
const state = { respect: 1000, wanted: 10, territory: 0.5 };

function member(overrides: Partial<GangMemberInfo> = {}): GangMemberInfo {
  return {
    name: "m",
    task: "Ransomware",
    earnedRespect: 5,
    hack: 100,
    str: 1,
    def: 1,
    dex: 1,
    agi: 1,
    cha: 1,
    hack_exp: 0,
    str_exp: 0,
    def_exp: 0,
    dex_exp: 0,
    agi_exp: 0,
    cha_exp: 0,
    hack_mult: 1,
    str_mult: 1,
    def_mult: 1,
    dex_mult: 1,
    agi_mult: 1,
    cha_mult: 1,
    hack_asc_mult: 1,
    str_asc_mult: 1,
    def_asc_mult: 1,
    dex_asc_mult: 1,
    agi_asc_mult: 1,
    cha_asc_mult: 1,
    hack_asc_points: 0,
    str_asc_points: 0,
    def_asc_points: 0,
    dex_asc_points: 0,
    agi_asc_points: 0,
    cha_asc_points: 0,
    upgrades: [],
    augmentations: [],
    respectGain: 0,
    wantedLevelGain: 0,
    moneyGain: 0,
    expGain: null,
    ...overrides,
  };
}

describe("gang rules (v3.0.1 formulas)", () => {
  it("wanted penalty is respect/(respect+wanted)", () => {
    expect(gangWantedPenalty(state)).toBeCloseTo(1000 / 1010, 12);
  });

  it("computes respect, wanted and money rates from the source formula", () => {
    const territoryMult = Math.max(0.005, Math.pow(0.5 * 100, 1) / 100);
    const statWeight = (100 / 100) * 100 - 4 * 1;
    const respectMult = 1000 / 1010;
    const exponent = (0.2 * 0.5 + 0.8) * 1;
    expect(gangRespectGain(task, skills, state)).toBeCloseTo(
      Math.pow(11 * 0.00005 * statWeight * territoryMult * respectMult, exponent),
      12,
    );
    // Ransomware has no baseMoney/baseMoney weight only hack; money uses 3.2 difficulty.
    const moneyWeight = 100 - 3.2 * 1;
    expect(gangMoneyGain(task, skills, state)).toBeCloseTo(
      Math.pow(5 * 3 * moneyWeight * territoryMult * respectMult, exponent),
      12,
    );
    expect(gangWantedGain(task, skills, state)).toBeGreaterThan(0);
    expect(gangWantedGain(GANG_TASK_STATS["Ethical Hacking"]!, skills, state)).toBeLessThan(0);
  });

  it("pins ascension curves, skill curve and equipment discount", () => {
    expect(ascensionPointsGain(500)).toBe(0);
    expect(ascensionPointsGain(1500)).toBe(500);
    expect(ascensionMult(0)).toBe(1);
    expect(ascensionMult(8000)).toBeCloseTo(2, 12);
    expect(gangSkillFromExp(0)).toBe(1);
    expect(gangSkillFromExp(100000)).toBeGreaterThan(1);
    expect(gangDiscount(1000, 1)).toBeCloseTo(
      Math.pow(1000, 0.01) + 1000 / 5e6 + Math.pow(1, 0.01) + 1 / 1e6 - 1,
      12,
    );
    expect(gangDiscount(0, 0)).toBe(1);
  });

  it("pins recruitment thresholds and max-member cap", () => {
    expect(respectForNextRecruit(0)).toBe(0);
    expect(respectForNextRecruit(2)).toBe(0);
    expect(respectForNextRecruit(3)).toBe(5);
    expect(respectForNextRecruit(4)).toBe(25);
    expect(respectForNextRecruit(12)).toBe(Infinity);
    expect(recruitsAvailable(3, 25)).toBe(2);
    expect(recruitsAvailable(12, 1e12)).toBe(0);
  });

  it("ascension result reports only positive gains and canAscend requires exp over 1000", () => {
    const info = member({ hack_exp: 9000, earnedRespect: 7 });
    expect(canAscend(info)).toBe(true);
    const result = ascensionResult(info);
    expect(result.respect).toBe(7);
    expect(result.hack).toBeCloseTo(Math.sqrt((8000 + 0) / 2000), 12);
    expect(result.str).toBe(1);
    expect(canAscend(member({ hack_exp: 500 }))).toBe(false);
  });

  it("exp gain and power use the source streams and skill divisor", () => {
    const exp = gangExpGain(task, member());
    expect(exp?.hack_exp).toBeCloseTo((100 / 1500) * Math.pow(1, 0.9), 12);
    expect(exp?.str_exp).toBe(0);
    expect(gangExpGain(GANG_TASK_STATS.Unassigned!, member())).toBeNull();
    expect(memberPower(member())).toBeCloseTo((100 + 1 + 1 + 1 + 1 + 1) / 95, 12);
    expect(GANG_CONSTANTS.maxMembers).toBe(12);
  });
});
