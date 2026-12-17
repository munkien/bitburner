/**
 * Augmentation routing: priority list, affordability and the ledger-first
 * install. Planning functions are pure; `installLedgerFirst` is the single
 * imperative path that may call `installAugmentations`.
 */

import { BOOTSTRAP_ENTRYPOINT } from "../bootstrap/router.ts";
import type { Config } from "../config/types.ts";
import { effectiveReserve, evaluateSpend } from "../orchestrator/budget.ts";
import { effectiveAugmentationPriority } from "./policy.ts";
import {
  currentCyclePurchases,
  persistLedger,
  recordAugmentationInstall,
} from "../orchestrator/ledger.ts";
import type { LedgerIo, NsPort } from "../orchestrator/ns.ts";
import type {
  AugmentationObservation,
  FactionObservation,
  Ledger,
  Observation,
} from "../orchestrator/types.ts";

export const RED_PILL = "The Red Pill";
export const DAEDALUS = "Daedalus";

/** The configured purchase order. The planner never invents a priority. */
export function augmentationPriority(
  config: Config,
  observation?: Observation,
): readonly string[] {
  return observation === undefined
    ? config.augmentations.priority
    : effectiveAugmentationPriority(observation, config);
}

export interface AugmentationPurchaseInput {
  readonly name: string;
  readonly faction: string;
  readonly price: number;
  readonly balance: number;
  readonly config: Config;
}

export interface AugmentationPurchasePlan {
  readonly name: string;
  readonly faction: string;
  readonly price: number;
  readonly allowed: boolean;
  readonly balanceAfter: number;
  readonly reserve: number;
  readonly reason: string;
}

/**
 * Budgeted purchase plan. The single budget function owns the reserve check;
 * `keepReserve` can raise the floor but never lower `spending.reserve`.
 */
export function planAugmentationPurchase(
  input: AugmentationPurchaseInput,
): AugmentationPurchasePlan {
  const reserve = effectiveReserve(input.config);
  const spend = evaluateSpend({
    label: input.name,
    balance: input.balance,
    cost: input.price,
    reserve,
  });
  return {
    name: input.name,
    faction: input.faction,
    price: input.price,
    allowed: spend.allowed,
    balanceAfter: spend.balanceAfter,
    reserve,
    reason: spend.reason,
  };
}

export type AugmentationEvaluationState = "purchasable" | "needs-rep" | "unaffordable" | "none";

export interface AugmentationEvaluation {
  readonly state: AugmentationEvaluationState;
  readonly name: string | null;
  readonly augmentation: AugmentationObservation | null;
  readonly faction: FactionObservation | null;
  readonly purchase: AugmentationPurchasePlan | null;
  readonly reason: string;
}

/**
 * Structured view over `nextPurchase` for the route planner. The first
 * actionable configured augmentation decides the next step; owned, unoffered
 * and prerequisite-locked entries are skipped by `nextPurchase`.
 */
export function evaluateNextAugmentation(
  observation: Observation,
  config: Config,
  ledger: Ledger,
): AugmentationEvaluation {
  const step = nextPurchase(observation, ledger, config);
  if (step.kind === "none") {
    return {
      state: "none",
      name: null,
      augmentation: null,
      faction: null,
      purchase: null,
      reason: step.reason,
    };
  }
  const augmentation =
    observation.augmentations.find((candidate) => candidate.name === step.name) ?? null;
  if (step.kind === "needRep") {
    return {
      state: "needs-rep",
      name: step.name,
      augmentation,
      faction: step.faction,
      purchase: null,
      reason: step.reason,
    };
  }
  const faction =
    step.kind === "purchase"
      ? (observation.factions.find((candidate) => candidate.name === step.faction) ?? null)
      : augmentation === null
        ? null
        : (sellerFor(augmentation, observation.factions) ?? null);
  const purchase =
    step.kind === "purchase" || step.kind === "needMoney"
      ? planAugmentationPurchase({
          name: step.name,
          faction: step.kind === "purchase" ? step.faction : (faction?.name ?? ""),
          price: step.price,
          balance: observation.player.money,
          config,
        })
      : null;
  return {
    state: step.kind === "purchase" ? "purchasable" : "unaffordable",
    name: step.name,
    augmentation,
    faction,
    purchase,
    reason: step.reason,
  };
}

export interface AugmentationInstallPlan {
  readonly names: readonly string[];
  readonly allowed: boolean;
  readonly reason: string;
}

export function planInstall(
  observation: Observation,
  ledger: Ledger,
  requested: readonly string[] = [],
): AugmentationInstallPlan {
  const names = installTargets(requested, observation, ledger);
  if (names.length === 0) {
    return { names: [], allowed: false, reason: "no pending augmentations to install" };
  }
  return {
    names,
    allowed: true,
    reason: `install ${names.length} augmentation(s) before buying more`,
  };
}

/** Aliases used by the route planner and the exported package surface. */
export const augmentationCapReached = capReached;
export const cyclePurchaseCount = cycleCount;
export const factionOffering = sellerFor;
export const ownedAugmentations = ownedSet;
export const installedAugmentations = installedSet;

export function pendingAugmentations(observation: Observation, ledger: Ledger): string[] {
  const installed = installedSet(observation, ledger);
  const pending = new Set<string>();
  for (const name of observation.ownedAugmentations) {
    if (!installed.has(name)) {
      pending.add(name);
    }
  }
  for (const aug of ledger.augmentations) {
    if (aug.installedAt === null && !installed.has(aug.name)) {
      pending.add(aug.name);
    }
  }
  return [...pending].sort((a, b) => a.localeCompare(b));
}

export function installedSet(observation: Observation, ledger: Ledger): ReadonlySet<string> {
  return new Set([
    ...observation.installedAugmentations,
    ...ledger.augmentations.filter((aug) => aug.installedAt !== null).map((aug) => aug.name),
  ]);
}

export function ownedSet(observation: Observation, ledger: Ledger): ReadonlySet<string> {
  return new Set([
    ...observation.ownedAugmentations,
    ...ledger.augmentations.map((aug) => aug.name),
  ]);
}

/** Purchases counted against `spending.augmentations.cap` this install cycle. */
export function cycleCount(observation: Observation, ledger: Ledger): number {
  const names = new Set(currentCyclePurchases(ledger).map((aug) => aug.name));
  for (const name of pendingAugmentations(observation, ledger)) {
    names.add(name);
  }
  return names.size;
}

/** True when the cycle has bought as many augmentations as the config allows. */
export function capReached(observation: Observation, ledger: Ledger, config: Config): boolean {
  return cycleCount(observation, ledger) >= config.spending.augmentations.cap;
}

/** The invited faction to buy from: the one with the most reputation. */
export function sellerFor(
  augmentation: AugmentationObservation,
  factions: readonly FactionObservation[],
): FactionObservation | undefined {
  return factions
    .filter((faction) => augmentation.factions.includes(faction.name))
    .sort((a, b) => b.rep - a.rep || a.name.localeCompare(b.name))[0];
}

export type PurchaseStep =
  | {
      readonly kind: "purchase";
      readonly name: string;
      readonly faction: string;
      readonly price: number;
      readonly reason: string;
    }
  | {
      readonly kind: "needRep";
      readonly name: string;
      readonly faction: FactionObservation;
      readonly repRequirement: number;
      readonly reason: string;
    }
  | {
      readonly kind: "needMoney";
      readonly name: string;
      readonly price: number;
      readonly reason: string;
    }
  | { readonly kind: "none"; readonly reason: string };

/**
 * Walk `config.augmentations.priority` in order and return the first
 * augmentation that is not owned, has its prerequisites, is offered by an
 * invited faction and is not The Red Pill (Daedalus owns that route).
 * Affordability goes through `evaluateSpend` against the effective reserve.
 */
export function nextPurchase(
  observation: Observation,
  ledger: Ledger,
  config: Config,
): PurchaseStep {
  const owned = ownedSet(observation, ledger);
  for (const name of effectiveAugmentationPriority(observation, config)) {
    if (name === RED_PILL || owned.has(name)) {
      continue;
    }
    const augmentation = observation.augmentations.find((candidate) => candidate.name === name);
    if (augmentation === undefined) {
      continue;
    }
    if (!augmentation.prerequisites.every((prerequisite) => owned.has(prerequisite))) {
      continue;
    }
    const faction = sellerFor(augmentation, observation.factions);
    if (faction === undefined) {
      continue;
    }
    if (faction.rep < augmentation.repRequirement) {
      return {
        kind: "needRep",
        name,
        faction,
        repRequirement: augmentation.repRequirement,
        reason: `${name} needs ${augmentation.repRequirement} rep with ${faction.name}; current ${faction.rep}`,
      };
    }
    const spend = evaluateSpend({
      label: name,
      balance: observation.player.money,
      cost: augmentation.price,
      reserve: effectiveReserve(config),
    });
    if (!spend.allowed) {
      return { kind: "needMoney", name, price: augmentation.price, reason: spend.reason };
    }
    return {
      kind: "purchase",
      name,
      faction: faction.name,
      price: augmentation.price,
      reason: spend.reason,
    };
  }
  return { kind: "none", reason: "no configured augmentation is purchasable" };
}

/** Names that still need installing out of `requested`, plus anything pending. */
export function installTargets(
  requested: readonly string[],
  observation: Observation,
  ledger: Ledger,
): string[] {
  const installed = installedSet(observation, ledger);
  const names = new Set<string>(requested.filter((name) => !installed.has(name)));
  for (const name of pendingAugmentations(observation, ledger)) {
    names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export type InstallOutcome =
  | { readonly ok: true; readonly names: readonly string[]; readonly ledger: Ledger }
  | { readonly ok: false; readonly reason: string; readonly ledger: Ledger };

/**
 * Install pending augmentations. The ledger is written and confirmed first;
 * if the write fails, `installAugmentations` is never called. Names already
 * installed (ledger or game) are dropped, so a second call, or a replay after
 * a restart, cannot install the same augmentation twice; with nothing left
 * the game is not called at all.
 */
export function installLedgerFirst(
  ns: LedgerIo & Pick<NsPort, "singularity">,
  observation: Observation,
  ledger: Ledger,
  requested: readonly string[],
  now: number,
): InstallOutcome {
  const names = installTargets(requested, observation, ledger);
  if (names.length === 0) {
    return {
      ok: false,
      reason: "nothing to install: all requested augmentations are installed",
      ledger,
    };
  }
  const next = recordAugmentationInstall(ledger, names, now);
  if (!persistLedger(ns, next)) {
    return {
      ok: false,
      reason: "refusing to install augmentations without a durable ledger write",
      ledger,
    };
  }
  // Prestige kills every running script; the callback restarts the suite
  // router after the reset so the next cycle can resume (including Homicide).
  ns.singularity.installAugmentations(BOOTSTRAP_ENTRYPOINT);
  return { ok: true, names, ledger: next };
}

export interface PostInstallReset {
  readonly phase: "money";
  readonly installed: readonly string[];
  readonly requiresObservation: true;
  readonly reason: string;
}

/**
 * The reset boundary after a successful install. Money, hacking progress,
 * servers, running scripts and faction reputation are gone; the caller must
 * observe again and resume in the money phase. Nothing from before the reset
 * is allowed to survive in memory.
 */
export function postInstallReset(names: readonly string[]): PostInstallReset {
  return {
    phase: "money",
    installed: [...new Set(names)].sort((a, b) => a.localeCompare(b)),
    requiresObservation: true,
    reason: "augmentation reset: re-derive all game state and resume in the money phase",
  };
}
