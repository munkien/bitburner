/**
 * Augmentation route planner.
 *
 * The planner is a pure function of the tick observation, the validated config
 * and the durable ledger. It answers one question: which progression intent
 * comes next — install, purchase, work for reputation, or farm money — and it
 * models the mandatory re-climb after an augmentation reset.
 */

import type { Config } from "../config/types.ts";
import type {
  FactionObservation,
  Ledger,
  Observation,
  Phase,
} from "../orchestrator/types.ts";
import {
  augmentationCapReached,
  evaluateNextAugmentation,
  ownedSet,
  pendingAugmentations,
  planInstall,
} from "./augmentations.ts";
import { nextRepTarget, planRepGain, type FactionWorkPlan } from "./factions.ts";
import {
  effectiveMinInstallCount,
  hasUnownedConfiguredAugmentation,
} from "./policy.ts";

export type ProgressionIntent =
  | {
      readonly kind: "install";
      readonly names: readonly string[];
      readonly reason: string;
    }
  | {
      readonly kind: "purchase";
      readonly name: string;
      readonly faction: string;
      readonly price: number;
      readonly reason: string;
    }
  | {
      readonly kind: "donate";
      readonly faction: string;
      readonly amount: number;
      readonly targetRep: number;
      readonly reason: string;
    }
  | {
      readonly kind: "work";
      readonly faction: string;
      readonly targetRep: number;
      readonly workType: FactionWorkPlan["workType"];
      readonly reason: string;
    }
  | {
      readonly kind: "farm";
      readonly reason: string;
    };

export interface ProgressionPlan {
  readonly phase: Phase;
  readonly target: string | null;
  readonly nextGoal: string;
  readonly reason: string;
  readonly intent: ProgressionIntent;
}

function installPlanStep(
  observation: Observation,
  ledger: Ledger,
  reason?: string,
): ProgressionPlan {
  const install = planInstall(observation, ledger);
  const installReason = reason ?? install.reason;
  return {
    phase: "augments",
    target: null,
    nextGoal: "install augmentations",
    reason: installReason,
    intent: { kind: "install", names: install.names, reason: installReason },
  };
}

function repPlanStep(
  observation: Observation,
  config: Config,
  ledger: Ledger,
  faction: FactionObservation,
  targetRep: number,
  workReason: string,
): ProgressionPlan {
  const gain = planRepGain(observation, config, faction, targetRep, workReason, ledger);
  if (gain.kind === "donate") {
    return {
      phase: "rep",
      target: gain.faction,
      nextGoal: `donate ${gain.amount} to ${gain.faction} for ${gain.targetRep} reputation`,
      reason: gain.reason,
      intent: {
        kind: "donate",
        faction: gain.faction,
        amount: gain.amount,
        targetRep: gain.targetRep,
        reason: gain.reason,
      },
    };
  }
  return {
    phase: "rep",
    target: gain.faction,
    nextGoal: `reach ${gain.targetRep} reputation with ${gain.faction}`,
    reason: gain.reason,
    intent: {
      kind: "work",
      faction: gain.faction,
      targetRep: gain.targetRep,
      workType: gain.workType,
      reason: gain.reason,
    },
  };
}

/**
 * Route the pre-Daedalus progression. Config order is authoritative; every
 * reputation gate comes from the game catalogue, every budget decision from
 * the single budget function.
 */
export function planProgression(
  observation: Observation,
  config: Config,
  ledger: Ledger,
): ProgressionPlan {
  const pending = pendingAugmentations(observation, ledger);
  const capped = augmentationCapReached(observation, ledger, config);
  const minInstallCount = effectiveMinInstallCount(observation, config);

  if (capped) {
    if (pending.length > 0) {
      return installPlanStep(
        observation,
        ledger,
        `install ${pending.length} augmentation(s): augmentation cap reached`,
      );
    }
    const reason = "augmentation cap reached this cycle; refusing to buy more before an install";
    return {
      phase: "money",
      target: null,
      nextGoal: reason,
      reason,
      intent: { kind: "farm", reason },
    };
  }

  if (pending.length > 0 && pending.length >= minInstallCount) {
    return installPlanStep(
      observation,
      ledger,
      `install ${pending.length} augmentation(s): pending >= minInstallCount ${minInstallCount}`,
    );
  }

  const evaluation = evaluateNextAugmentation(observation, config, ledger);

  if (evaluation.state === "needs-rep" && evaluation.faction !== null) {
    const targetRep = evaluation.augmentation?.repRequirement ?? 0;
    return repPlanStep(
      observation,
      config,
      ledger,
      evaluation.faction,
      targetRep,
      evaluation.reason,
    );
  }

  if (
    evaluation.state === "purchasable" &&
    evaluation.name !== null &&
    evaluation.faction !== null &&
    evaluation.augmentation !== null
  ) {
    return {
      phase: "augments",
      target: evaluation.name,
      nextGoal: `buy ${evaluation.name}`,
      reason: evaluation.reason,
      intent: {
        kind: "purchase",
        name: evaluation.name,
        faction: evaluation.faction.name,
        price: evaluation.augmentation.price,
        reason: evaluation.reason,
      },
    };
  }

  if (evaluation.state === "unaffordable" && evaluation.name !== null) {
    return {
      phase: "money",
      target: null,
      nextGoal: `afford ${evaluation.name} at ${evaluation.augmentation?.price ?? 0}`,
      reason: evaluation.reason,
      intent: { kind: "farm", reason: evaluation.reason },
    };
  }

  const owned = ownedSet(observation, ledger);
  const hasUnownedConfigured = hasUnownedConfiguredAugmentation(observation, config, owned);

  if (pending.length > 0) {
    return installPlanStep(
      observation,
      ledger,
      hasUnownedConfigured
        ? `install ${pending.length} augmentation(s) before buying more`
        : `install ${pending.length} augmentation(s): all configured augmentations are owned or installed`,
    );
  }

  if (hasUnownedConfigured) {
    const work = nextRepTarget(observation, config, owned);
    if (work !== undefined) {
      const faction = observation.factions.find((candidate) => candidate.name === work.faction);
      if (faction !== undefined) {
        return repPlanStep(observation, config, ledger, faction, work.targetRep, work.reason);
      }
      return {
        phase: "rep",
        target: work.faction,
        nextGoal: `reach ${work.targetRep} reputation with ${work.faction}`,
        reason: work.reason,
        intent: {
          kind: "work",
          faction: work.faction,
          targetRep: work.targetRep,
          workType: work.workType,
          reason: work.reason,
        },
      };
    }
  }

  const reason = hasUnownedConfigured
    ? "grow money and hacking until the next gate opens"
    : "all configured augmentations are owned or installed; no faction reputation target remains; farming";
  return {
    phase: "money",
    target: null,
    nextGoal: reason,
    reason,
    intent: { kind: "farm", reason },
  };
}

export type DroppedField = "money" | "hackingLevel" | "servers" | "ramUsed" | "factionRep";

export interface PostInstallReclimbPlan {
  readonly phase: "money";
  readonly installed: readonly string[];
  readonly dropped: readonly DroppedField[];
  /** The caller must observe again; nothing from before the reset is trusted. */
  readonly requiresObservation: true;
  readonly reason: string;
}

/** The reset always resumes in the money phase; it must earn before it spends. */
export function nextPhaseAfterInstall(): "money" {
  return "money";
}

/**
 * Model the post-install reset. The game destroys money, hacking progress,
 * cloud servers, running scripts and faction reputation; only the ledger's
 * install record survives. The plan therefore requires a fresh observation
 * instead of carrying any pre-reset value forward.
 */
export function planPostInstallReclimb(names: readonly string[]): PostInstallReclimbPlan {
  return {
    phase: nextPhaseAfterInstall(),
    installed: [...new Set(names)].sort((a, b) => a.localeCompare(b)),
    dropped: ["money", "hackingLevel", "servers", "ramUsed", "factionRep"],
    requiresObservation: true,
    reason:
      "augmentation reset: re-derive money, hacking, servers, running RAM and faction rep before deciding",
  };
}

/** Route a fresh post-install observation; all state comes from the new tick. */
export function planPostInstallProgression(
  observation: Observation,
  config: Config,
  ledger: Ledger,
): ProgressionPlan {
  return planProgression(observation, config, ledger);
}
