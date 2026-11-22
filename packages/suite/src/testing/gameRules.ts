/**
 * Bitburner v3.0.1 progression formulas used by the mock game.
 *
 * These are transcribed from the game source, not invented:
 *
 * - `calculateSkill` / `calculateExp`: `src/PersonObjects/formulas/skill.ts`.
 * - `calculateHackingExpGain`: `src/Hacking.ts`.
 *
 * The harness needs them so a hack/grow/weaken action actually turns into
 * hacking experience and a level-up. Before this module the fake `NS` returned a
 * static level, which meant no simulated run could ever pass a level gate.
 *
 * The formula constants live in `testing/data/numbers.json`, so no bare
 * threshold is written in this file.
 */

import { N } from "./numbers.ts";

function clampMin(value: number, minimum: number): number {
  return Number.isFinite(value) ? Math.max(value, minimum) : minimum;
}

/** v3.0.1 `calculateSkill`: level from cumulative experience. */
export function calculateSkill(exp: number, mult: number = N.one): number {
  if (mult === N.zero) {
    return N.one;
  }
  const value = Math.floor(
    mult * (N.skillLogFactor * Math.log(exp + N.skillExpOffset) - N.skillLevelOffset),
  );
  return clampMin(value, N.one);
}

/**
 * v3.0.1 `calculateExp`: the experience at which `skill` is reached. Used to
 * seed a level directly (`setHacking`) without leaving experience inconsistent.
 */
export function calculateExp(skill: number, mult: number = N.one): number {
  const value = Math.exp((skill / mult + N.skillLevelOffset) / N.skillLogFactor) - N.skillExpOffset;
  return clampMin(value, N.zero);
}

/**
 * v3.0.1 `calculateHackingExpGain`: experience per action thread. The game
 * awards this for hack, grow and weaken alike, multiplied by thread count and
 * the player's `hacking_exp` multiplier.
 */
export function calculateHackingExpGain(baseDifficulty: number, expMult: number = N.one): number {
  if (!baseDifficulty) {
    return N.zero;
  }
  return (N.hackExpBase + baseDifficulty * N.hackExpDifficultyFactor) * expMult;
}
