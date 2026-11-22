/**
 * BN1 completion-chain gates. These are game rules for Bitburner v3.0.1
 * BitNode 1 (Daedalus invitation requirements, w0r1d_d43m0n level floor),
 * not tunables, so they live here rather than in config.json.
 *
 * Kept as a TypeScript module rather than JSON because the in-game module
 * loader runs the pushed tree directly and JSON imports are not portable.
 *
 * @c1-allow-thresholds — these are v3.0.1 game rules, not tunables; they cannot
 * come from config.json without making the completion chain configurable in a
 * way that would let a bad edit declare the game beaten.
 */
const gates = {
  daedalusInstalledAugmentations: 30,
  daedalusMoney: 100_000_000_000,
  daedalusHackingLevel: 2_500,
  worldDaemonHackingLevel: 3_000,
  worldDaemonHost: "w0r1d_d43m0n",
  /** BitNode to enter after destroying BN1 (v3.0.1 `destroyW0r1dD43m0n(nextBN)`). */
  nextBitnode: 2,
  redPill: "The Red Pill",
  daedalus: "Daedalus",
} as const;

export default gates;
