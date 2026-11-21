/**
 * Target scoring for the hacking economy.
 *
 * The score is the documented maxMoney/minSecurity heuristic, expressed on a
 * log scale so a single late-game server cannot dominate the ranking by raw
 * magnitude. The two weights come from `config.targeting.scoreWeights`; no
 * threshold is baked into this module (C1).
 *
 * Ranking is deterministic: score descending, then hostname ascending. That
 * tiebreak matters because two servers can score identically and an unstable
 * order would make decisions oscillate between ticks.
 */

import type { Config } from "../config/types.ts";
import type { ServerObservation } from "../orchestrator/types.ts";

export interface ScoringOptions {
  /**
   * Farmable targets must be rooted. Defaults to true: a non-rooted server
   * cannot be hacked, so it is not a target candidate.
   */
  readonly requireRooted?: boolean;
}

export interface TargetScore {
  readonly hostname: string;
  readonly score: number;
  readonly moneyTerm: number;
  readonly securityPenalty: number;
  readonly reason: string;
}

/** The security excess above the minimum, as a ratio of the minimum. */
export function securityExcess(server: ServerObservation): number {
  if (server.minDifficulty <= 0) {
    return 0;
  }
  return Math.max(0, (server.hackDifficulty - server.minDifficulty) / server.minDifficulty);
}

/** Money available as a fraction of the server's maximum. */
export function moneyRatio(server: ServerObservation): number {
  return server.moneyMax > 0 ? server.moneyAvailable / server.moneyMax : 0;
}

/**
 * A server is a target only when it can pay, is in level, and is rooted.
 * `home` and purchased servers are excluded outright: hacking them is illegal
 * (the game throws "cannot hack home server because it is your server") and they
 * carry no money of their own. They are RAM for workers, never income.
 */
export function isTargetEligible(
  server: ServerObservation,
  hackingLevel: number,
  options: ScoringOptions = {},
): boolean {
  if (server.hostname === "home" || server.purchasedByPlayer) {
    return false;
  }
  // `home` reports an infinite moneyMax in the game; any non-finite score would
  // dominate the ranking and is meaningless as an income target.
  if (!Number.isFinite(server.moneyMax) || server.moneyMax <= 0) {
    return false;
  }
  if (server.requiredHackingSkill > hackingLevel) {
    return false;
  }
  if ((options.requireRooted ?? true) && !server.hasAdminRights) {
    return false;
  }
  return true;
}

/**
 * Score one server. `moneyTerm` uses maxMoney / minSecurity (the documented
 * heuristic) behind a log10 so the weight is comparable to the security
 * penalty, which is expressed as a ratio.
 */
export function scoreTarget(server: ServerObservation, config: Config): number {
  const weights = config.targeting.scoreWeights;
  const hardness = Math.max(1, server.minDifficulty);
  const moneyTerm = Math.log10(1 + server.moneyMax / hardness);
  const securityPenalty = weights.security * securityExcess(server);
  return weights.money * moneyTerm - securityPenalty;
}

function describe(server: ServerObservation, config: Config, score: number): string {
  return `score ${server.hostname}=${score.toFixed(6)} from maxMoney ${server.moneyMax} / minSecurity ${server.minDifficulty} with weights money=${config.targeting.scoreWeights.money} security=${config.targeting.scoreWeights.security}`;
}

/** Score every eligible target and sort deterministically. */
export function rankTargets(
  servers: readonly ServerObservation[],
  hackingLevel: number,
  config: Config,
  options: ScoringOptions = {},
): readonly TargetScore[] {
  const weights = config.targeting.scoreWeights;
  const ranked: TargetScore[] = [];
  for (const server of servers) {
    if (!isTargetEligible(server, hackingLevel, options)) {
      continue;
    }
    const hardness = Math.max(1, server.minDifficulty);
    const moneyTerm = Math.log10(1 + server.moneyMax / hardness);
    const securityPenalty = weights.security * securityExcess(server);
    const score = weights.money * moneyTerm - securityPenalty;
    ranked.push({
      hostname: server.hostname,
      score,
      moneyTerm,
      securityPenalty,
      reason: describe(server, config, score),
    });
  }
  ranked.sort((a, b) => b.score - a.score || a.hostname.localeCompare(b.hostname));
  return Object.freeze(ranked);
}

/** The best eligible target, or `undefined` when nothing is farmable. */
export function bestTarget(
  servers: readonly ServerObservation[],
  hackingLevel: number,
  config: Config,
  options: ScoringOptions = {},
): TargetScore | undefined {
  return rankTargets(servers, hackingLevel, config, options)[0];
}
