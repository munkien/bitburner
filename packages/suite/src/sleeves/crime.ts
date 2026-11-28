/**
 * Sleeve crime formulas (spec § 7.4.5): pure transcriptions of v3.0.1.
 *
 * - success = min(1, (Σ w·skill + INT_CRIME_WEIGHT·int) / MAX_SKILL_LEVEL /
 *   difficulty × mults.crime_success × BN CrimeSuccessRate × intBonus(int))
 *   (`Crime/Crime.ts:120-136`, `PersonObjects/formulas/intelligence.ts:1-3`).
 * - money/s = money × mults.crime_money × success / seconds; the BitNode
 *   `CrimeMoney` factor is common to every crime and omitted, except that it
 *   is 0 in BN8 (`Work/Formulas.ts:58-79`, `BitNode.tsx:775`).
 * - karma/s = karma × success / seconds; sync is a common per-sleeve factor
 *   (`SleeveCrimeWork.ts:46`).
 */
import type { CrimeConstant, CrimeName, SleevePerson } from "./types.ts";
import { GAME_CONSTANTS } from "./types.ts";

export type CrimePerson = Pick<SleevePerson, "skills" | "mults">;
export type CrimeObjective = "money" | "karma";

export interface CrimeRates {
  readonly success: number;
  readonly moneyPerSec: number;
  readonly karmaPerSec: number;
}

export interface BestCrime extends CrimeRates {
  readonly crime: CrimeConstant;
}

const MS_PER_SECOND = 1000;

export const CRIMES: readonly CrimeConstant[] = GAME_CONSTANTS.crimes;

export function crimeConstant(name: CrimeName): CrimeConstant {
  const crime = CRIMES.find((candidate) => candidate.name === name);
  if (crime === undefined) {
    throw new Error(`unknown crime ${name}`);
  }
  return crime;
}

function crimeSuccessRate(bitNode: number): number {
  return GAME_CONSTANTS.BN_CRIME_SUCCESS_RATE[bitNode] ?? GAME_CONSTANTS.DEFAULT_CRIME_SUCCESS_RATE;
}

export function crimeMoneyIsZero(bitNode: number): boolean {
  return GAME_CONSTANTS.BN_CRIME_MONEY_ZERO.includes(bitNode);
}

export function crimeSuccess(
  person: CrimePerson,
  crime: CrimeConstant | CrimeName,
  bitNode: number,
): number {
  const c = typeof crime === "string" ? crimeConstant(crime) : crime;
  const { skills } = person;
  const weighted =
    c.weights.hacking * skills.hacking +
    c.weights.strength * skills.strength +
    c.weights.defense * skills.defense +
    c.weights.dexterity * skills.dexterity +
    c.weights.agility * skills.agility +
    c.weights.charisma * skills.charisma +
    GAME_CONSTANTS.INT_CRIME_WEIGHT * skills.intelligence;
  const intBonus =
    1 +
    Math.pow(skills.intelligence, GAME_CONSTANTS.INT_BONUS_EXPONENT) /
      GAME_CONSTANTS.INT_BONUS_DIVISOR;
  const chance =
    (weighted / GAME_CONSTANTS.MAX_SKILL_LEVEL / c.difficulty) *
    person.mults.crime_success *
    crimeSuccessRate(bitNode) *
    intBonus;
  return Math.min(1, chance);
}

export function crimeRates(
  person: CrimePerson,
  crime: CrimeConstant | CrimeName,
  bitNode: number,
): CrimeRates {
  const c = typeof crime === "string" ? crimeConstant(crime) : crime;
  const success = crimeSuccess(person, c, bitNode);
  const seconds = c.timeMs / MS_PER_SECOND;
  const moneyPerSec = crimeMoneyIsZero(bitNode)
    ? 0
    : (c.money * person.mults.crime_money * success) / seconds;
  return { success, moneyPerSec, karmaPerSec: (c.karma * success) / seconds };
}

/**
 * The best crime for an objective: argmax of the objective rate, ties to the
 * higher success, then crime-table order. In BN8 the money objective ranks
 * by success alone (every crime pays $0 there).
 */
export function bestCrime(
  person: CrimePerson,
  objective: CrimeObjective,
  bitNode: number,
): BestCrime {
  const moneyBySuccess = objective === "money" && crimeMoneyIsZero(bitNode);
  let best: BestCrime | null = null;
  for (const crime of CRIMES) {
    const rates = crimeRates(person, crime, bitNode);
    if (best === null) {
      best = { crime, ...rates };
      continue;
    }
    const score = moneyBySuccess
      ? rates.success
      : objective === "money"
        ? rates.moneyPerSec
        : rates.karmaPerSec;
    const bestScore = moneyBySuccess
      ? best.success
      : objective === "money"
        ? best.moneyPerSec
        : best.karmaPerSec;
    if (score > bestScore || (score === bestScore && rates.success > best.success)) {
      best = { crime, ...rates };
    }
  }
  if (best === null) {
    throw new Error("crime table is empty");
  }
  return best;
}
