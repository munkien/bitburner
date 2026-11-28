/**
 * Independent oracle for the sleeve tests: the v3.0.1 crime table and formulas
 * transcribed from `.tenet/runs/2026-11-28-sleeves/research/sleeve-api-v3.0.1.md`
 * § 6 (`Crime/Crimes.ts:6-260`, `Crime/Crime.ts:120-136`). It deliberately does
 * not import `sleeves/crime.ts` or `GAME_CONSTANTS`, so a ranking test cannot be
 * tautological (anti-scenario 10).
 */

type W = Partial<Record<"hack" | "str" | "def" | "dex" | "agi" | "cha", number>>;

/** [name, time s, money, difficulty, karma, success weights] in table order. */
export const ORACLE_CRIMES: readonly [string, number, number, number, number, W][] = [
  ["Shoplift", 2, 15e3, 1 / 20, 0.1, { dex: 1, agi: 1 }],
  ["Rob Store", 60, 400e3, 1 / 5, 0.5, { hack: 0.5, dex: 2, agi: 1 }],
  ["Mug", 4, 36e3, 1 / 5, 0.25, { str: 1.5, def: 0.5, dex: 1.5, agi: 0.5 }],
  ["Larceny", 90, 800e3, 1 / 3, 1.5, { hack: 0.5, dex: 1, agi: 1 }],
  ["Deal Drugs", 10, 120e3, 1, 0.5, { cha: 3, dex: 2, agi: 1 }],
  ["Bond Forgery", 300, 4.5e6, 1 / 2, 0.1, { hack: 0.05, dex: 1.25 }],
  ["Traffick Arms", 40, 600e3, 2, 1, { cha: 1, str: 1, def: 1, dex: 1, agi: 1 }],
  ["Homicide", 3, 45e3, 1, 3, { str: 2, def: 2, dex: 0.5, agi: 0.5 }],
  ["Grand Theft Auto", 80, 1.6e6, 8, 5, { hack: 1, str: 1, dex: 4, agi: 2, cha: 2 }],
  ["Kidnap", 120, 3.6e6, 5, 6, { cha: 1, str: 1, dex: 1, agi: 1 }],
  ["Assassination", 300, 12e6, 8, 10, { str: 1, dex: 2, agi: 1 }],
  ["Heist", 600, 120e6, 18, 15, { hack: 1, str: 1, def: 1, dex: 1, agi: 1, cha: 1 }],
];

export interface OracleStats {
  hacking: number;
  strength: number;
  defense: number;
  dexterity: number;
  agility: number;
  charisma: number;
  intelligence: number;
}

export function oracleSuccess(
  stats: OracleStats,
  crime: string,
  crimeSuccessMult = 1,
  bnRate = 1,
): number {
  const row = ORACLE_CRIMES.find((entry) => entry[0] === crime);
  if (row === undefined) throw new Error(crime);
  const w = row[5];
  const sum =
    (w.hack ?? 0) * stats.hacking +
    (w.str ?? 0) * stats.strength +
    (w.def ?? 0) * stats.defense +
    (w.dex ?? 0) * stats.dexterity +
    (w.agi ?? 0) * stats.agility +
    (w.cha ?? 0) * stats.charisma +
    0.025 * stats.intelligence;
  const intBonus = 1 + Math.pow(stats.intelligence, 0.8) / 600;
  return Math.min(1, (sum / 975 / row[3]) * crimeSuccessMult * bnRate * intBonus);
}

/** The oracle's best crime by money/s or karma/s (ties: higher success, table order). */
export function oracleBest(stats: OracleStats, objective: "money" | "karma"): string {
  let best = "";
  let bestScore = -1;
  let bestSuccess = -1;
  for (const [name, time, money, , karma] of ORACLE_CRIMES) {
    const success = oracleSuccess(stats, name);
    const score = ((objective === "money" ? money : karma) * success) / time;
    if (score > bestScore || (score === bestScore && success > bestSuccess)) {
      best = name;
      bestScore = score;
      bestSuccess = success;
    }
  }
  return best;
}

export function stats(overrides: Partial<OracleStats> = {}): OracleStats {
  return {
    hacking: 1,
    strength: 1,
    defense: 1,
    dexterity: 1,
    agility: 1,
    charisma: 1,
    intelligence: 0,
    ...overrides,
  };
}
