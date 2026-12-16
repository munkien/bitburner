/**
 * Pure Bladeburner formulas transcribed from Bitburner v3.0.1
 * (`Bladeburner/Formulas.ts`, `Actions/Action.ts`, `Bladeburner.ts`, `Skill.ts`).
 */
import type { ResetInfoView } from "../orchestrator/ns.ts";
import {
  BLADEBURNER_BLACKOPS,
  BLADEBURNER_CONSTANTS,
  BLADEBURNER_CONTRACTS,
  BLADEBURNER_GENERAL_ACTIONS,
  BLADEBURNER_OPERATIONS,
  BLADEBURNER_SKILLS,
  type BladeburnerActionDef,
  type BladeburnerActionType,
  type BladeburnerMultState,
  type BladeburnerPlayerSkills,
  type BladeburnerSkillName,
} from "./types.ts";

const BLADEBURNER_BITNODES = new Set([6, 7]);

export function hasBladeburnerAccess(view: ResetInfoView): boolean {
  if (BLADEBURNER_BITNODES.has(view.currentNode)) {
    return true;
  }
  return (view.ownedSF.get(6) ?? 0) > 0 || (view.ownedSF.get(7) ?? 0) > 0;
}

export function bladeburnerAccessReason(view: ResetInfoView): string {
  return `no Source-File 6/7 and not in BitNode 6 or 7 (getResetInfo: node=${view.currentNode}, SF6=${view.ownedSF.get(6) ?? 0}, SF7=${view.ownedSF.get(7) ?? 0})`;
}

const DEFAULT_MULTS: BladeburnerMultState = {
  totalSuccess: 1,
  stealth: 1,
  kill: 1,
  contract: 1,
  operation: 1,
  estimate: 1,
  actionTime: 1,
  effStr: 1,
  effDef: 1,
  effDex: 1,
  effAgi: 1,
  effCha: 1,
  stamina: 1,
  money: 1,
  expGain: 1,
};

const MULT_NAME_MAP: Readonly<Record<string, keyof BladeburnerMultState>> = {
  "Total Success Chance": "totalSuccess",
  "Stealth Success Chance": "stealth",
  "Retirement Success Chance": "kill",
  "Contract Success Chance": "contract",
  "Operation Success Chance": "operation",
  "Synthoid Data Estimate": "estimate",
  "Action Time": "actionTime",
  "Effective Strength": "effStr",
  "Effective Defense": "effDef",
  "Effective Dexterity": "effDex",
  "Effective Agility": "effAgi",
  "Effective Charisma": "effCha",
  Stamina: "stamina",
  "Contract Money": "money",
  "Experience Gain": "expGain",
};

/** `Bladeburner.updateSkillMultipliers` (`Bladeburner.ts`). */
export function skillMultipliers(
  levels: Readonly<Partial<Record<BladeburnerSkillName, number>>>,
): BladeburnerMultState {
  const out: Record<keyof BladeburnerMultState, number> = { ...DEFAULT_MULTS };
  for (const [name, def] of Object.entries(BLADEBURNER_SKILLS) as [BladeburnerSkillName, typeof BLADEBURNER_SKILLS[BladeburnerSkillName]][]) {
    const level = levels[name] ?? 0;
    if (level <= 0) continue;
    for (const [multName, baseMult] of Object.entries(def.mults)) {
      const key = MULT_NAME_MAP[multName];
      if (key === undefined) continue;
      const mult = 1 + (baseMult * level) / 100;
      out[key] = Math.max(0, out[key] * mult);
    }
  }
  return out;
}

export function effectiveSkill(
  skills: BladeburnerPlayerSkills,
  mults: BladeburnerMultState,
  skill: keyof BladeburnerPlayerSkills,
): number {
  switch (skill) {
    case "strength":
      return skills.strength * mults.effStr;
    case "defense":
      return skills.defense * mults.effDef;
    case "dexterity":
      return skills.dexterity * mults.effDex;
    case "agility":
      return skills.agility * mults.effAgi;
    case "charisma":
      return skills.charisma * mults.effCha;
    default:
      return skills[skill];
  }
}

export function intelligenceBonus(intelligence: number, weight = 0.75): number {
  return 1 + (weight * Math.pow(Math.max(0, intelligence), 0.8)) / 600;
}

export function staminaPenalty(stamina: number, maxStamina: number): number {
  return Math.min(1, stamina / (BLADEBURNER_CONSTANTS.staminaMinPenalty * maxStamina));
}

export function calculateMaxStamina(
  skills: BladeburnerPlayerSkills,
  mults: BladeburnerMultState,
  playerStaminaMult = 1,
): number {
  const effAgility = effectiveSkill(skills, mults, "agility");
  const base = Math.pow(effAgility, 0.8);
  return Math.max(
    1e-9,
    (base + BLADEBURNER_CONSTANTS.maxStaminaBonus) * mults.stamina * playerStaminaMult,
  );
}

export function staminaGainPerSecond(
  skills: BladeburnerPlayerSkills,
  mults: BladeburnerMultState,
  maxStamina: number,
  playerStaminaGainMult = 1,
): number {
  const effAgility = effectiveSkill(skills, mults, "agility");
  const maxStaminaBonus = maxStamina / BLADEBURNER_CONSTANTS.maxStaminaToGainFactor;
  const gain =
    (BLADEBURNER_CONSTANTS.staminaGainPerSecond + maxStaminaBonus) *
    Math.pow(effAgility, 0.17);
  return Math.max(0, gain * mults.stamina * playerStaminaGainMult);
}

export function actionDef(
  type: BladeburnerActionType,
  name: string,
): BladeburnerActionDef | null {
  switch (type) {
    case "Contracts":
      return BLADEBURNER_CONTRACTS[name] ?? null;
    case "Operations":
      return BLADEBURNER_OPERATIONS[name] ?? null;
    case "Black Operations":
      return BLADEBURNER_BLACKOPS[name] ?? null;
    default:
      return null;
  }
}

export function actionDifficulty(
  type: BladeburnerActionType,
  def: BladeburnerActionDef,
  level = 1,
): number {
  if (type === "Contracts" || type === "Operations") {
    return def.baseDifficulty * Math.pow(def.difficultyFac ?? 1, level - 1);
  }
  return def.baseDifficulty;
}

/** `difficulty ^ DiffMultExponentialFactor + difficulty / DiffMultLinearFactor`. */
export function difficultyMultiplier(
  type: BladeburnerActionType,
  def: BladeburnerActionDef,
  level = 1,
): number {
  const difficulty = actionDifficulty(type, def, level);
  return (
    Math.pow(difficulty, BLADEBURNER_CONSTANTS.diffMultExponentialFactor) +
    difficulty / BLADEBURNER_CONSTANTS.diffMultLinearFactor
  );
}

/** Worst-case failure damage for an action (`addOffset(..., 10)` upper bound). */
export function maxActionHpLoss(
  type: BladeburnerActionType,
  def: BladeburnerActionDef,
  level = 1,
): number {
  if (!(def.hpLoss > 0)) {
    return 0;
  }
  const midpoint = def.hpLoss * difficultyMultiplier(type, def, level);
  return Math.ceil(midpoint * (1 + BLADEBURNER_CONSTANTS.hpLossOffsetFraction));
}

/** Actual failure damage for a random roll in `[0, 1)`. */
export function hpDamageForRoll(
  type: BladeburnerActionType,
  def: BladeburnerActionDef,
  level: number,
  roll: number,
): number {
  if (!(def.hpLoss > 0)) {
    return 0;
  }
  const midpoint = def.hpLoss * difficultyMultiplier(type, def, level);
  const offset = midpoint * BLADEBURNER_CONSTANTS.hpLossOffsetFraction;
  return Math.ceil(midpoint + (roll * offset * 2 - offset));
}

/** `Person.ts` max HP: floor(10 + defense / 10). */
export function maxHpForDefense(defense: number): number {
  return Math.floor(
    BLADEBURNER_CONSTANTS.baseHp + defense * BLADEBURNER_CONSTANTS.hpPerDefense,
  );
}

/** `TeamCasualties.ts` casualty bounds for an operation/black-op team. */
export function teamCasualtyBounds(
  actionTeamCount: number,
  success: boolean,
  minimumCasualties: number,
): { readonly min: number; readonly max: number } | null {
  if (!(actionTeamCount > 0)) {
    return null;
  }
  const max = success
    ? Math.ceil(actionTeamCount * BLADEBURNER_CONSTANTS.casualtyFactorLow)
    : Math.floor(actionTeamCount * BLADEBURNER_CONSTANTS.casualtyFactorHigh);
  return { min: minimumCasualties, max: Math.max(minimumCasualties, max) };
}

/** `Bladeburner.ts` Diplomacy chaos reduction percentage from charisma. */
export function diplomacyChaosReductionPercent(charisma: number): number {
  return (
    Math.pow(charisma, BLADEBURNER_CONSTANTS.diplomacyCharismaExponentialFactor) +
    charisma / BLADEBURNER_CONSTANTS.diplomacyCharismaLinearFactor
  );
}

export function actionTimeSeconds(params: {
  readonly type: BladeburnerActionType;
  readonly def?: BladeburnerActionDef | null;
  readonly name: string;
  readonly level?: number;
  readonly skills: BladeburnerPlayerSkills;
  readonly mults: BladeburnerMultState;
}): number {
  const { type, def, name, skills, mults } = params;
  if (type === "General") {
    return BLADEBURNER_GENERAL_ACTIONS[name] ?? 60;
  }
  if (def === null || def === undefined) {
    return 0;
  }
  const difficulty = actionDifficulty(type, def, params.level ?? 1);
  let baseTime = difficulty / BLADEBURNER_CONSTANTS.difficultyToTimeFactor;
  const skillFac = mults.actionTime;
  const effAgility = effectiveSkill(skills, mults, "agility");
  const effDexterity = effectiveSkill(skills, mults, "dexterity");
  const statFac =
    0.5 *
    (Math.pow(effAgility, BLADEBURNER_CONSTANTS.effAgiExponentialFactor) +
      Math.pow(effDexterity, BLADEBURNER_CONSTANTS.effDexExponentialFactor) +
      effAgility / BLADEBURNER_CONSTANTS.effAgiLinearFactor +
      effDexterity / BLADEBURNER_CONSTANTS.effDexLinearFactor);
  baseTime = Math.max(1, (baseTime * skillFac) / statFac);
  const penalty = type === "Black Operations" ? BLADEBURNER_CONSTANTS.blackOpTimePenalty : 1;
  return Math.ceil(baseTime * penalty);
}

export interface SuccessChanceParams {
  readonly type: BladeburnerActionType;
  readonly def: BladeburnerActionDef;
  readonly level?: number;
  readonly teamSize?: number;
  readonly skills: BladeburnerPlayerSkills;
  readonly mults: BladeburnerMultState;
  readonly staminaPenalty: number;
  readonly successMult?: number;
  readonly city?: {
    readonly pop: number;
    readonly popEst: number;
    readonly comms: number;
    readonly chaos: number;
  };
  readonly estimated?: boolean;
}

function populationFactor(params: SuccessChanceParams): number {
  if (params.type === "Black Operations" || params.city === undefined) {
    return 1;
  }
  const pop = params.estimated === true ? params.city.popEst : params.city.pop;
  return Math.pow(
    Math.max(0, pop) / BLADEBURNER_CONSTANTS.populationThreshold,
    BLADEBURNER_CONSTANTS.populationExponent,
  );
}

function chaosFactor(params: SuccessChanceParams): number {
  if (params.type === "Black Operations" || params.city === undefined) {
    return 1;
  }
  if (params.city.chaos > BLADEBURNER_CONSTANTS.chaosThreshold) {
    return Math.sqrt(1 + params.city.chaos - BLADEBURNER_CONSTANTS.chaosThreshold);
  }
  return 1;
}

export function successChance(params: SuccessChanceParams): number {
  const { type, def, skills, mults } = params;
  if (type === "Operations" && def.name === "Raid" && (params.city?.comms ?? 0) <= 0) {
    return 0;
  }
  if (type === "General") {
    return 1;
  }
  const difficulty = actionDifficulty(type, def, params.level ?? 1) * chaosFactor(params);
  let competence = 0;
  for (const stat of Object.keys(def.weights) as (keyof BladeburnerPlayerSkills)[]) {
    competence +=
      def.weights[stat] *
      Math.pow(effectiveSkill(skills, mults, stat), def.decays[stat] ?? 1);
  }
  competence *= intelligenceBonus(skills.intelligence, 0.75);
  competence *= params.staminaPenalty;
  if (type === "Operations" || type === "Black Operations") {
    competence *= Math.pow((params.teamSize ?? 0) + 1, 0.05);
  }
  competence *= populationFactor(params);
  competence *= mults.totalSuccess;
  if (type === "Contracts") competence *= mults.contract;
  if (type === "Operations" || type === "Black Operations") competence *= mults.operation;
  if (def.isStealth) competence *= mults.stealth;
  if (def.isKill) competence *= mults.kill;
  competence *= params.successMult ?? 1;
  if (!Number.isFinite(competence) || difficulty <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, competence / difficulty));
}

export function successRange(params: Omit<SuccessChanceParams, "estimated">): [number, number] {
  if (params.type === "General") {
    return [1, 1];
  }
  const real = successChance({ ...params, estimated: false });
  const est = successChance({ ...params, estimated: true });
  const diff = Math.abs(real - est);
  let low = real - diff;
  let high = real + diff;
  if (params.city !== undefined) {
    let ratio = params.city.pop / params.city.popEst;
    if (!Number.isFinite(ratio)) ratio = 0;
    if (ratio < 1) {
      low *= ratio;
    } else {
      high *= Math.min(ratio, Number.MAX_VALUE);
    }
  }
  const clamp = (x: number): number => Math.max(0, Math.min(1, x));
  return [clamp(low), clamp(high)];
}

export function actionRankGain(
  type: BladeburnerActionType,
  def: BladeburnerActionDef,
  level = 1,
  rankMult = 1,
  name = def.name,
): number {
  if (type === "General") {
    return name === "Field Analysis" ? 0.1 * rankMult : 0;
  }
  if (type === "Contracts" || type === "Operations") {
    return def.rankGain * Math.pow(def.rewardFac ?? 1, level - 1) * rankMult;
  }
  if (type === "Black Operations") {
    return def.rankGain * rankMult;
  }
  return 0;
}

export function actionRankLoss(
  type: BladeburnerActionType,
  def: BladeburnerActionDef,
  level = 1,
): number {
  if (type === "Contracts" || type === "Operations") {
    return def.rankLoss * Math.pow(def.rewardFac ?? 1, level - 1);
  }
  if (type === "Black Operations") {
    return def.rankLoss;
  }
  return 0;
}

export function skillUpgradeCost(
  skillName: BladeburnerSkillName,
  currentLevel: number,
  count = 1,
  costMult = 1,
): number {
  const def = BLADEBURNER_SKILLS[skillName];
  const actualCount = count;
  if (currentLevel + actualCount > def.maxLvl) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.round(
    actualCount *
      costMult *
      (def.baseCost + def.costInc * (currentLevel + (actualCount - 1) / 2)),
  );
}

