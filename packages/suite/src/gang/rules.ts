/**
 * Pure gang formulas transcribed from Bitburner v3.0.1
 * (`src/Gang/formulas/formulas.ts`, `src/Gang/GangMember.ts`).
 *
 * Used both by the strategy to rank tasks and by tests to derive expected
 * values independently from the game's cited rule tables.
 */
import { GANG_CONSTANTS, type GangMemberInfo, type GangTaskStats } from "./types.ts";

export interface GangMemberSkills {
  readonly hack: number;
  readonly str: number;
  readonly def: number;
  readonly dex: number;
  readonly agi: number;
  readonly cha: number;
}

export interface GangFormulaState {
  readonly respect: number;
  readonly wanted: number;
  readonly territory: number;
  /** BitNode multiplier for `GangSoftcap`; defaults to 1 (the BN1/general value). */
  readonly softcap?: number;
}

const clampMin = (value: number, floor: number): number => (value < floor ? floor : value);

export function gangWantedPenalty(state: GangFormulaState): number {
  return state.respect / (state.respect + state.wanted);
}

function weightedStat(
  task: GangTaskStats,
  skills: GangMemberSkills,
  difficultyFactor: number,
): number {
  const weight = (value: number): number => value / GANG_CONSTANTS.respectStatDivisor;
  const sum =
    weight(task.hackWeight) * skills.hack +
    weight(task.strWeight) * skills.str +
    weight(task.defWeight) * skills.def +
    weight(task.dexWeight) * skills.dex +
    weight(task.agiWeight) * skills.agi +
    weight(task.chaWeight) * skills.cha;
  return sum - difficultyFactor * task.difficulty;
}

function territoryMultiplier(territory: number, exponent: number): number {
  return Math.max(
    GANG_CONSTANTS.minTerritoryMultiplier,
    Math.pow(territory * GANG_CONSTANTS.territoryScale, exponent) /
      GANG_CONSTANTS.territoryScale,
  );
}

function softcapPenalty(territory: number, softcap: number): number {
  return (
    (GANG_CONSTANTS.softcapTerritoryScale * territory + GANG_CONSTANTS.softcapBase) * softcap
  );
}

/** `calculateRespectGain` (`Gang/formulas/formulas.ts`). */
export function gangRespectGain(
  task: GangTaskStats,
  skills: GangMemberSkills,
  state: GangFormulaState,
): number {
  if (task.baseRespect === 0) {
    return 0;
  }
  const statWeight = weightedStat(task, skills, GANG_CONSTANTS.wantedPenaltyDifficulty);
  if (statWeight <= 0) {
    return 0;
  }
  const territoryMult = territoryMultiplier(state.territory, task.territory.respect);
  if (!Number.isFinite(territoryMult) || territoryMult <= 0) {
    return 0;
  }
  const respectMult = gangWantedPenalty(state);
  const softcap = state.softcap ?? 1;
  const exponent = softcapPenalty(state.territory, softcap);
  return Math.pow(
    GANG_CONSTANTS.respectBaseMultiplier *
      task.baseRespect *
      statWeight *
      territoryMult *
      respectMult,
    exponent,
  );
}

/** `calculateWantedLevelGain` (`Gang/formulas/formulas.ts`). */
export function gangWantedGain(
  task: GangTaskStats,
  skills: GangMemberSkills,
  state: GangFormulaState,
): number {
  if (task.baseWanted === 0) {
    return 0;
  }
  const statWeight = weightedStat(task, skills, GANG_CONSTANTS.wantedDifficulty);
  if (statWeight <= 0) {
    return 0;
  }
  const territoryMult = territoryMultiplier(state.territory, task.territory.wanted);
  if (!Number.isFinite(territoryMult) || territoryMult <= 0) {
    return 0;
  }
  if (task.baseWanted < 0) {
    return (
      GANG_CONSTANTS.negativeWantedFactor * task.baseWanted * statWeight * territoryMult
    );
  }
  const calc =
    (7 * task.baseWanted) /
    Math.pow(
      GANG_CONSTANTS.wantedDivisor * statWeight * territoryMult,
      GANG_CONSTANTS.wantedExponent,
    );
  return Math.min(GANG_CONSTANTS.wantedCap, calc);
}

/** `calculateMoneyGain` (`Gang/formulas/formulas.ts`). */
export function gangMoneyGain(
  task: GangTaskStats,
  skills: GangMemberSkills,
  state: GangFormulaState,
): number {
  if (task.baseMoney === 0) {
    return 0;
  }
  const statWeight = weightedStat(task, skills, GANG_CONSTANTS.moneyDifficulty);
  if (statWeight <= 0) {
    return 0;
  }
  const territoryMult = territoryMultiplier(state.territory, task.territory.money);
  if (!Number.isFinite(territoryMult) || territoryMult <= 0) {
    return 0;
  }
  const respectMult = gangWantedPenalty(state);
  const softcap = state.softcap ?? 1;
  const exponent = softcapPenalty(state.territory, softcap);
  return Math.pow(
    GANG_CONSTANTS.moneyBaseMultiplier *
      task.baseMoney *
      statWeight *
      territoryMult *
      respectMult,
    exponent,
  );
}

/** `calculateAscensionPointsGain` (`Gang/formulas/formulas.ts`). */
export function ascensionPointsGain(exp: number): number {
  return Math.max(exp - GANG_CONSTANTS.ascensionPointsThreshold, 0);
}

/** `calculateAscensionMult` (`Gang/formulas/formulas.ts`). */
export function ascensionMult(points: number): number {
  return Math.max(
    Math.pow(points / GANG_CONSTANTS.ascensionPointsDivisor, GANG_CONSTANTS.ascensionExponent),
    1,
  );
}

/** `GangMember.calculateSkill` (`Gang/GangMember.ts`). */
export function gangSkillFromExp(exp: number, mult: number = 1): number {
  return Math.max(
    Math.floor(
      mult *
        (GANG_CONSTANTS.skillLogFactor * Math.log(exp + GANG_CONSTANTS.skillLogOffset) -
          GANG_CONSTANTS.skillLogSubtract),
    ),
    GANG_CONSTANTS.minimumSkill,
  );
}

/** `GangMember.getAscensionResults` (`Gang/GangMember.ts`). */
export function ascensionResult(member: GangMemberInfo): {
  readonly respect: number;
  readonly hack: number;
  readonly str: number;
  readonly def: number;
  readonly dex: number;
  readonly agi: number;
  readonly cha: number;
} {
  const points = {
    hack: ascensionPointsGain(member.hack_exp),
    str: ascensionPointsGain(member.str_exp),
    def: ascensionPointsGain(member.def_exp),
    dex: ascensionPointsGain(member.dex_exp),
    agi: ascensionPointsGain(member.agi_exp),
    cha: ascensionPointsGain(member.cha_exp),
  };
  const pre = {
    hack: ascensionMult(member.hack_asc_points),
    str: ascensionMult(member.str_asc_points),
    def: ascensionMult(member.def_asc_points),
    dex: ascensionMult(member.dex_asc_points),
    agi: ascensionMult(member.agi_asc_points),
    cha: ascensionMult(member.cha_asc_points),
  };
  const post = {
    hack: ascensionMult(member.hack_asc_points + points.hack),
    str: ascensionMult(member.str_asc_points + points.str),
    def: ascensionMult(member.def_asc_points + points.def),
    dex: ascensionMult(member.dex_asc_points + points.dex),
    agi: ascensionMult(member.agi_asc_points + points.agi),
    cha: ascensionMult(member.cha_asc_points + points.cha),
  };
  return {
    respect: member.earnedRespect,
    hack: post.hack / pre.hack,
    str: post.str / pre.str,
    def: post.def / pre.def,
    dex: post.dex / pre.dex,
    agi: post.agi / pre.agi,
    cha: post.cha / pre.cha,
  };
}

/** `GangMember.canAscend`: any skill has positive ascension points. */
export function canAscend(member: GangMemberInfo): boolean {
  return (
    ascensionPointsGain(member.hack_exp) > 0 ||
    ascensionPointsGain(member.str_exp) > 0 ||
    ascensionPointsGain(member.def_exp) > 0 ||
    ascensionPointsGain(member.dex_exp) > 0 ||
    ascensionPointsGain(member.agi_exp) > 0 ||
    ascensionPointsGain(member.cha_exp) > 0
  );
}

/** `GangMember.calculateExpGain` for one cycle. */
export function gangExpGain(
  task: GangTaskStats,
  member: GangMemberInfo,
): {
  readonly hack_exp: number;
  readonly str_exp: number;
  readonly def_exp: number;
  readonly dex_exp: number;
  readonly agi_exp: number;
  readonly cha_exp: number;
} | null {
  if (task.name === "Unassigned") {
    return null;
  }
  const difficultyMult = Math.pow(task.difficulty, GANG_CONSTANTS.expDifficultyExponent);
  const expMult = (mult: number): number => (mult - 1) / 4 + 1;
  const factor = (weight: number, expMultValue: number, asc: number): number =>
    (weight / GANG_CONSTANTS.expWeightDivisor) *
    difficultyMult *
    expMultValue *
    ascensionMult(asc);
  return {
    hack_exp: factor(
      task.hackWeight,
      expMult(member.hack_mult),
      member.hack_asc_points,
    ),
    str_exp: factor(task.strWeight, expMult(member.str_mult), member.str_asc_points),
    def_exp: factor(task.defWeight, expMult(member.def_mult), member.def_asc_points),
    dex_exp: factor(task.dexWeight, expMult(member.dex_mult), member.dex_asc_points),
    agi_exp: factor(task.agiWeight, expMult(member.agi_mult), member.agi_asc_points),
    cha_exp: factor(task.chaWeight, expMult(member.cha_mult), member.cha_asc_points),
  };
}

/** `Gang.getDiscount` (`Gang/Gang.ts`): equipment cost divides by this factor. */
export function gangDiscount(respect: number, power: number): number {
  return Math.max(
    1,
    Math.pow(respect, GANG_CONSTANTS.discountRespectExponent) +
      respect / GANG_CONSTANTS.discountRespectLinear +
      Math.pow(power, GANG_CONSTANTS.discountPowerExponent) +
      power / GANG_CONSTANTS.discountPowerLinear -
      1,
  );
}

/** `Gang.respectForNextRecruit` (`Gang/Gang.ts`). */
export function respectForNextRecruit(memberCount: number): number {
  if (memberCount < GANG_CONSTANTS.numFreeMembers) {
    return 0;
  }
  if (memberCount >= GANG_CONSTANTS.maxMembers) {
    return Number.POSITIVE_INFINITY;
  }
  const exponent = memberCount - GANG_CONSTANTS.numFreeMembers + 1;
  return Math.pow(GANG_CONSTANTS.recruitThresholdBase, exponent);
}

/** `Gang.canRecruitMember` / `getRecruitsAvailable` (`Gang/Gang.ts`). */
export function canRecruit(memberCount: number, respect: number): boolean {
  return (
    memberCount < GANG_CONSTANTS.maxMembers &&
    respect >= respectForNextRecruit(memberCount)
  );
}

export function recruitsAvailable(memberCount: number, respect: number): number {
  if (memberCount >= GANG_CONSTANTS.maxMembers) {
    return 0;
  }
  const recruitable =
    Math.floor(
      Math.max(Math.log(Math.max(respect, 1)), 0) / Math.log(GANG_CONSTANTS.recruitBase),
    ) + GANG_CONSTANTS.numFreeMembers;
  return Math.min(recruitable, GANG_CONSTANTS.maxMembers) - memberCount;
}

/** `Gang.calculatePower` for one member (before gang-level scaling). */
export function memberPower(member: GangMemberInfo): number {
  return (
    (member.hack + member.str + member.def + member.dex + member.agi + member.cha) /
    GANG_CONSTANTS.powerSkillDivisor
  );
}

export const clampTerritory = (value: number): number => clampMin(value, 0);
