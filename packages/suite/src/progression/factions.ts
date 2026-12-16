/**
 * Faction helpers: invite detection, work selection and reputation tracking.
 *
 * Everything here is pure over an `Observation` and the validated config. The
 * reputation a purchase needs is read from the game (`getAugmentationRepReq`
 * via the observation); `config.factions.repTargets` is only the fallback for
 * a faction with nothing left to buy.
 */

import type { Config } from "../config/types.ts";
import { effectiveReserve, evaluateSpend } from "../orchestrator/budget.ts";
import { donationRefusalFor } from "../orchestrator/ledger.ts";
import type {
  AugmentationObservation,
  FactionObservation,
  Ledger,
  LedgerDonationRefusal,
  Observation,
  WorkType,
} from "../orchestrator/types.ts";
import { PROGRESSION_GAME_CONSTANTS } from "./gameConstants.ts";
import {
  effectiveAugmentationPriority,
  hasUnownedConfiguredAugmentation,
  resolveReputationPolicy,
} from "./policy.ts";

/** Work types in preference order. Hacking suits a hacking-only suite. */
export const WORK_TYPE_PREFERENCE: readonly WorkType[] = ["hacking", "field", "security"];

export interface InviteReport {
  /** Invited factions, configured priority first, then the rest alphabetically. */
  readonly invited: readonly FactionObservation[];
  /** Configured factions that have not (yet) invited the player, in config order. */
  readonly awaiting: readonly string[];
  /** Invited factions the config does not rank. */
  readonly unranked: readonly string[];
}

/** Rank of a faction in the configured priority list; unranked sort last. */
export function priorityRank(config: Config, name: string): number {
  const index = config.factions.priority.indexOf(name);
  return index === -1 ? config.factions.priority.length : index;
}

export function detectInvites(observation: Observation, config: Config): InviteReport {
  const byName = new Map(observation.factions.map((faction) => [faction.name, faction]));
  const invited = [...observation.factions].sort(
    (a, b) =>
      priorityRank(config, a.name) - priorityRank(config, b.name) || a.name.localeCompare(b.name),
  );
  return {
    invited,
    awaiting: config.factions.priority.filter((name) => !byName.has(name)),
    unranked: invited
      .filter((faction) => !config.factions.priority.includes(faction.name))
      .map((faction) => faction.name),
  };
}

/**
 * Choose how to work for a faction: the first type in preference order that
 * the caller says is available. With no restriction the preferred type wins.
 * Returns undefined rather than guessing when nothing is available.
 */
export function chooseWorkType(
  available: readonly WorkType[] = WORK_TYPE_PREFERENCE,
): WorkType | undefined {
  return WORK_TYPE_PREFERENCE.find((type) => available.includes(type));
}

export interface RepGoal {
  readonly faction: string;
  readonly target: number;
  readonly current: number;
  /** `game` when the number came from the game's own requirement, `config` otherwise. */
  readonly source: "game" | "config";
  /** The augmentation that sets the target, when the source is `game`. */
  readonly augmentation?: string;
}

/**
 * The next reputation target for one faction: the game-reported requirement of
 * the first configured augmentation this faction offers that is not yet owned,
 * otherwise the configured per-faction target.
 */
export function nextRepGoal(
  faction: FactionObservation,
  observation: Observation,
  config: Config,
  owned: ReadonlySet<string>,
): RepGoal | undefined {
  for (const name of effectiveAugmentationPriority(observation, config)) {
    if (owned.has(name)) {
      continue;
    }
    const augmentation: AugmentationObservation | undefined = observation.augmentations.find(
      (candidate) => candidate.name === name && candidate.factions.includes(faction.name),
    );
    if (augmentation !== undefined) {
      return {
        faction: faction.name,
        target: augmentation.repRequirement,
        current: faction.rep,
        source: "game",
        augmentation: name,
      };
    }
  }
  if (!hasUnownedConfiguredAugmentation(observation, config, owned)) {
    return undefined;
  }
  const target = config.factions.repTargets[faction.name];
  if (target === undefined) {
    return undefined;
  }
  return { faction: faction.name, target, current: faction.rep, source: "config" };
}

/** The faction to work for now: highest configured priority still below its goal. */
export function pickWorkFaction(
  observation: Observation,
  config: Config,
  owned: ReadonlySet<string>,
): RepGoal | undefined {
  for (const faction of detectInvites(observation, config).invited) {
    const goal = nextRepGoal(faction, observation, config, owned);
    if (goal !== undefined && goal.current < goal.target) {
      return goal;
    }
  }
  return undefined;
}

/** The configured reputation target for a faction. Missing entries mean no target. */
export function repTargetFor(factionName: string, config: Config): number {
  return config.factions.repTargets[factionName] ?? 0;
}

/** Progress for a named, invited faction; undefined when it is not invited. */
export function factionRepProgress(
  factionName: string,
  observation: Observation,
  config: Config,
  owned: ReadonlySet<string>,
): RepGoal | undefined {
  const faction = observation.factions.find((candidate) => candidate.name === factionName);
  if (faction === undefined) {
    return undefined;
  }
  return nextRepGoal(faction, observation, config, owned);
}

export interface FactionWorkPlan {
  readonly faction: string;
  readonly targetRep: number;
  readonly currentRep: number;
  readonly workType: WorkType;
  readonly source: "game" | "config";
  readonly reason: string;
}

/**
 * The next faction to work for, with the work type and the game/config source
 * of the reputation target. This is the planner-facing shape; `pickWorkFaction`
 * remains the lower-level goal lookup.
 */
export function nextRepTarget(
  observation: Observation,
  config: Config,
  owned: ReadonlySet<string>,
): FactionWorkPlan | undefined {
  const goal = pickWorkFaction(observation, config, owned);
  if (goal === undefined) {
    return undefined;
  }
  const workType = chooseWorkType() ?? "hacking";
  return {
    faction: goal.faction,
    targetRep: goal.target,
    currentRep: goal.current,
    workType,
    source: goal.source,
    reason: `work ${workType} for ${goal.faction}: rep ${goal.current} of target ${goal.target} (${goal.source})`,
  };
}

export const planFactionWork = nextRepTarget;

export type RepGainPlan =
  | {
      readonly kind: "donate";
      readonly faction: string;
      readonly targetRep: number;
      readonly amount: number;
      readonly reason: string;
    }
  | {
      readonly kind: "work";
      readonly faction: string;
      readonly targetRep: number;
      readonly workType: WorkType;
      readonly reason: string;
    };

/**
 * Whether any input to a state-dependent refusal changed since it was
 * recorded. Legacy string entries are treated as retryable.
 */
function refusalStateChanged(
  refusal: LedgerDonationRefusal,
  observation: Observation,
  faction: FactionObservation,
  favorRequired: number,
  amount: number,
): boolean {
  switch (refusal.reason) {
    case "legacy":
      return true;
    case "permanent":
      return false;
    case "membership":
      return faction.isMember !== refusal.isMember;
    case "favor":
      return faction.favor !== refusal.favor || favorRequired !== refusal.favorRequired;
    case "money":
      return observation.player.money !== refusal.money || amount !== refusal.amount;
    case "unknown":
      return (
        faction.isMember !== refusal.isMember ||
        faction.favor !== refusal.favor ||
        favorRequired !== refusal.favorRequired ||
        observation.player.money !== refusal.money ||
        amount !== refusal.amount
      );
  }
}

/**
 * Choose donation or work for one faction's reputation gap. Donation must be
 * unlocked (`favor >= getFavorToDonate`), pass the single budget function, and
 * in auto mode clear both the reputation bar and the spendable-money cost
 * ratio. When any condition fails the planner keeps working the faction.
 */
export function planRepGain(
  observation: Observation,
  config: Config,
  faction: FactionObservation,
  targetRep: number,
  workReason: string,
  ledger?: Ledger,
): RepGainPlan {
  const work: RepGainPlan = {
    kind: "work",
    faction: faction.name,
    targetRep,
    workType: chooseWorkType() ?? "hacking",
    reason: workReason,
  };
  const missing = targetRep - faction.rep;
  if (missing <= 0) {
    return work;
  }
  const node = observation.bitnode?.node ?? 1;
  const policy = resolveReputationPolicy(observation, config);
  if (policy.mode === "work") {
    return work;
  }
  const favorNeeded =
    observation.favorToDonate ?? PROGRESSION_GAME_CONSTANTS.baseFavorToDonate;
  const repMultiplier =
    (observation.player.factionRepMultiplier ?? 1) *
    (observation.bitnode?.multipliers.FactionWorkRepGain ?? 1);
  const amount =
    repMultiplier > 0
      ? Math.ceil(
          (missing * PROGRESSION_GAME_CONSTANTS.donateMoneyToRepDivisor) / repMultiplier,
        )
      : Number.NaN;
  const refusal =
    ledger === undefined ? undefined : donationRefusalFor(ledger, faction.name, node);
  if (refusal !== undefined) {
    if (refusal.kind === "permanent" || refusal.reason === "permanent") {
      return {
        ...work,
        reason: `${workReason}; donation permanently refused by the game for ${faction.name} on BN${node}, falling back to work`,
      };
    }
    const stateChanged = refusalStateChanged(
      refusal,
      observation,
      faction,
      favorNeeded,
      amount,
    );
    const cooldownElapsed =
      refusal.reason === "legacy" ||
      observation.now - refusal.at >= policy.donationRetryCooldownMs;
    if (!stateChanged && !cooldownElapsed) {
      return {
        ...work,
        reason: `${workReason}; donation previously refused by the game for ${faction.name} on BN${node} (${refusal.reason}), waiting for a state change or cooldown`,
      };
    }
  }
  if (faction.favor < favorNeeded) {
    return work;
  }
  if (!(repMultiplier > 0)) {
    return work;
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return work;
  }
  const reserve = effectiveReserve(config);
  const spend = evaluateSpend({
    label: `donation to ${faction.name}`,
    balance: observation.player.money,
    cost: amount,
    reserve,
  });
  if (!spend.allowed) {
    return work;
  }
  if (policy.mode === "auto") {
    const spendable = Math.max(0, observation.player.money - reserve);
    if (targetRep < policy.donationMinRep) {
      return work;
    }
    if (amount > policy.donationMaxCostRatio * spendable) {
      return work;
    }
  }
  return {
    kind: "donate",
    faction: faction.name,
    targetRep,
    amount,
    reason: `donate ${amount} to ${faction.name} for rep ${faction.rep} -> ${targetRep} (mode ${policy.mode}, bar ${policy.donationMinRep}, cost ratio ${policy.donationMaxCostRatio}, reserve ${reserve})`,
  };
}

/** Reputation still missing for a goal; never negative. */
export function repRemaining(goal: RepGoal): number {
  return Math.max(0, goal.target - goal.current);
}
