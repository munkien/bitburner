/**
 * Daedalus and The Red Pill.
 *
 * Everything here is pure over an `Observation`, the validated config and the
 * ledger. The imperative steps (purchase, ledger-first install) are executed
 * by the action executor; this module only says which step is next and why.
 */

import type { Config } from "../config/types.ts";
import { effectiveReserve, evaluateSpend } from "../orchestrator/budget.ts";
import { isInstalled } from "../orchestrator/ledger.ts";
import { planRepGain } from "../progression/factions.ts";
import type {
  AugmentationObservation,
  FactionObservation,
  Ledger,
  Observation,
} from "../orchestrator/types.ts";
import gates from "./data/gates.ts";

export const RED_PILL: string = gates.redPill;
export const DAEDALUS: string = gates.daedalus;

export interface DaedalusGate {
  readonly met: boolean;
  /** One human-readable line per unmet precondition, with current and required values. */
  readonly missing: readonly string[];
  readonly installedCount: number;
}

/** Names installed in the game or recorded as installed in the ledger. */
export function installedAugmentationNames(
  observation: Observation,
  ledger: Ledger,
): ReadonlySet<string> {
  return new Set([
    ...observation.installedAugmentations,
    ...ledger.augmentations.filter((aug) => aug.installedAt !== null).map((aug) => aug.name),
  ]);
}

/**
 * The Daedalus invitation preconditions: installed augmentations, money and
 * hacking level. Returns every unmet precondition so the log can say why the
 * run is waiting instead of guessing.
 */
export function evaluateDaedalusGate(observation: Observation, ledger: Ledger): DaedalusGate {
  const installedCount = installedAugmentationNames(observation, ledger).size;
  const missing: string[] = [];
  if (installedCount < gates.daedalusInstalledAugmentations) {
    missing.push(
      `installed augmentations ${installedCount}/${gates.daedalusInstalledAugmentations}`,
    );
  }
  if (observation.player.money < gates.daedalusMoney) {
    missing.push(`money ${observation.player.money}/${gates.daedalusMoney}`);
  }
  if (observation.player.hackingLevel < gates.daedalusHackingLevel) {
    missing.push(`hacking level ${observation.player.hackingLevel}/${gates.daedalusHackingLevel}`);
  }
  return { met: missing.length === 0, missing, installedCount };
}

/** True when the run has installed enough augmentations for a Daedalus invite to be real. */
export function hasInstalledEnough(observation: Observation, ledger: Ledger): boolean {
  return (
    installedAugmentationNames(observation, ledger).size >= gates.daedalusInstalledAugmentations
  );
}

export function redPillInstalled(observation: Observation, ledger: Ledger): boolean {
  return observation.installedAugmentations.includes(RED_PILL) || isInstalled(ledger, RED_PILL);
}

export type RedPillStep =
  | { readonly kind: "done"; readonly reason: string }
  | { readonly kind: "park"; readonly reason: string; readonly warning: string }
  | { readonly kind: "install"; readonly names: readonly string[]; readonly reason: string }
  | {
      readonly kind: "work";
      readonly faction: FactionObservation;
      readonly targetRep: number;
      readonly reason: string;
    }
  | {
      readonly kind: "donate";
      readonly faction: FactionObservation;
      readonly targetRep: number;
      readonly amount: number;
      readonly reason: string;
    }
  | { readonly kind: "farm"; readonly reason: string; readonly price: number }
  | {
      readonly kind: "purchase";
      readonly price: number;
      readonly reason: string;
    };

/** Pending (purchased, not installed) augmentation names, sorted. */
function pending(observation: Observation, ledger: Ledger): string[] {
  const installed = installedAugmentationNames(observation, ledger);
  const names = new Set<string>();
  for (const name of observation.ownedAugmentations) {
    if (!installed.has(name)) {
      names.add(name);
    }
  }
  for (const aug of ledger.augmentations) {
    if (aug.installedAt === null) {
      names.add(aug.name);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * The next Red Pill step for an invited Daedalus: grind reputation, buy
 * (free, but still through the budget function), then install. Anything the
 * game does not report parks the step; nothing is guessed.
 */
export function planRedPill(
  observation: Observation,
  config: Config,
  ledger: Ledger,
  daedalus: FactionObservation,
): RedPillStep {
  if (redPillInstalled(observation, ledger)) {
    return { kind: "done", reason: `${RED_PILL} is installed` };
  }
  if (!hasInstalledEnough(observation, ledger)) {
    const count = installedAugmentationNames(observation, ledger).size;
    const reason = `Daedalus is reported invited but only ${count}/${gates.daedalusInstalledAugmentations} augmentations are installed; refusing to advance`;
    return { kind: "park", reason, warning: `daedalus: ${reason}` };
  }
  const offer: AugmentationObservation | undefined = observation.augmentations.find(
    (augmentation) => augmentation.name === RED_PILL,
  );
  if (offer === undefined) {
    return {
      kind: "park",
      reason: "Daedalus is invited but the game reports no Red Pill offer; refusing to guess",
      warning: "redpill: Daedalus has no observed Red Pill augmentation",
    };
  }
  const owned = new Set([
    ...observation.ownedAugmentations,
    ...ledger.augmentations.map((aug) => aug.name),
  ]);
  if (owned.has(RED_PILL)) {
    const names = pending(observation, ledger);
    return {
      kind: "install",
      names: names.length > 0 ? names : [RED_PILL],
      reason: `install ${names.length > 0 ? names.length : 1} purchased augmentation(s) before buying more`,
    };
  }
  if (daedalus.rep < offer.repRequirement) {
    const gain = planRepGain(
      observation,
      config,
      daedalus,
      offer.repRequirement,
      `${RED_PILL} needs ${offer.repRequirement} rep with Daedalus; current ${daedalus.rep}`,
      ledger,
    );
    if (gain.kind === "donate") {
      return {
        kind: "donate",
        faction: daedalus,
        targetRep: gain.targetRep,
        amount: gain.amount,
        reason: gain.reason,
      };
    }
    return {
      kind: "work",
      faction: daedalus,
      targetRep: offer.repRequirement,
      reason: gain.reason,
    };
  }
  const spend = evaluateSpend({
    label: RED_PILL,
    balance: observation.player.money,
    cost: offer.price,
    reserve: effectiveReserve(config),
  });
  if (!spend.allowed) {
    return { kind: "farm", reason: spend.reason, price: offer.price };
  }
  return { kind: "purchase", price: offer.price, reason: spend.reason };
}
