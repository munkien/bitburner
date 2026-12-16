/**
 * v3.0.1 progression formula constants transcribed from the game source
 * (`src/Constants.ts:31,33` and `src/Faction/formulas/donation.ts`). These are
 * game rules, not operator tunables, so they live here instead of in config.
 *
 * @c1-allow-thresholds — cited game-rule constants; no module logic may invent
 * thresholds outside config or this table.
 */
export const PROGRESSION_GAME_CONSTANTS = {
  /** `CONSTANTS.BaseFavorToDonate`; scaled by the current BitNode multiplier. */
  baseFavorToDonate: 150,
  /** `CONSTANTS.DonateMoneyToRepDivisor`: money per unit of base rep. */
  donateMoneyToRepDivisor: 1_000_000,
} as const;
