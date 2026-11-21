/**
 * Augmentation route planner.
 *
 * The planner is a pure function of the tick observation, the validated config
 * and the durable ledger. It answers one question: which progression intent
 * comes next — install, purchase, work for reputation, or farm money — and it
 * models the mandatory re-climb after an augmentation reset.
 */

import type { Config } from "../config/types.ts";
import type { Ledger, Observation, Phase } from "../orchestrator/types.ts";
import {
  augmentationCapReached,
  evaluateNextAugmentation,
  pendingAugmentations,
  planInstall,
} from "./augmentations.ts";
import { nextRepTarget, type FactionWorkPlan } from "./factions.ts";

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

function installPlanStep(observation: Observation, ledger: Ledger): ProgressionPlan {
  const install = planInstall(observation, ledger);
  return {
    phase: "augments",
    target: null,
    nextGoal: "install augmentations",
    reason: install.reason,
    intent: { kind: "install", names: install.names, reason: install.reason },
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

  if (capped) {
    if (pending.length > 0) {
      return installPlanStep(observation, ledger);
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

  const evaluation = evaluateNextAugmentation(observation, config, ledger);

  if (evaluation.state === "needs-rep" && evaluation.faction !== null) {
    const targetRep = evaluation.augmentation?.repRequirement ?? 0;
    return {
      phase: "rep",
      target: evaluation.faction.name,
      nextGoal: `reach ${targetRep} reputation with ${evaluation.faction.name}`,
      reason: evaluation.reason,
      intent: {
        kind: "work",
        faction: evaluation.faction.name,
        targetRep,
        workType: "hacking",
        reason: evaluation.reason,
      },
    };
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

  if (pending.length > 0) {
    return installPlanStep(observation, ledger);
  }

  const work = nextRepTarget(
    observation,
    config,
    new Set([
      ...observation.ownedAugmentations,
      ...ledger.augmentations.map((augmentation) => augmentation.name),
    ]),
  );
  if (work !== undefined) {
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

  const reason = "grow money and hacking until the next gate opens";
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
