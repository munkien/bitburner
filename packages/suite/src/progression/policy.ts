/**
 * Pure per-BitNode policy resolution for progression.
 *
 * The repo schema validates every leaf before config reaches the game; the
 * game-side loader does not run ajv, so this resolver also ignores malformed
 * override leaves and falls back to the base config value. It never throws.
 */

import type { Config, FactionRepMode } from "../config/types.ts";
import { DEFAULTS } from "../config/defaults.ts";
import type { Observation } from "../orchestrator/types.ts";

const RED_PILL = "The Red Pill";

export interface ResolvedReputationPolicy {
  readonly mode: FactionRepMode;
  readonly donationMinRep: number;
  readonly donationMaxCostRatio: number;
  readonly donationRetryCooldownMs: number;
}

function validPriority(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => typeof entry === "string" && entry.length > 0)
  );
}

function validInstallCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function validMode(value: unknown): value is FactionRepMode {
  return value === "work" || value === "auto" || value === "donation";
}

function validNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function validRatio(value: unknown): value is number {
  return validNonNegative(value) && value <= 1;
}

function currentNode(observation: Observation): number | undefined {
  return observation.bitnode?.node;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function augmentationOverride(
  observation: Observation,
  config: Config,
): Record<string, unknown> | undefined {
  const node = currentNode(observation);
  if (node === undefined) {
    return undefined;
  }
  const overrides: unknown = config.augmentations.bitnodeOverrides;
  return asRecord(asRecord(overrides)?.[String(node)]);
}

function factionPolicyOverride(
  observation: Observation,
  config: Config,
): Record<string, unknown> | undefined {
  const node = currentNode(observation);
  if (node === undefined) {
    return undefined;
  }
  const overrides: unknown = config.factions.reputationPolicy?.bitnodeOverrides;
  return asRecord(asRecord(overrides)?.[String(node)]);
}

/** The priority list for the active BitNode, or the base list. */
export function effectiveAugmentationPriority(
  observation: Observation,
  config: Config,
): readonly string[] {
  const override = augmentationOverride(observation, config);
  const priority = override?.["priority"];
  if (validPriority(priority)) {
    return priority;
  }
  return validPriority(config.augmentations.priority)
    ? config.augmentations.priority
    : DEFAULTS.augmentations.priority;
}

/** The pending-install trigger for the active BitNode, or the base threshold. */
export function effectiveMinInstallCount(observation: Observation, config: Config): number {
  const override = augmentationOverride(observation, config);
  const value = override?.["minInstallCount"];
  if (validInstallCount(value)) {
    return value;
  }
  return validInstallCount(config.augmentations.minInstallCount)
    ? config.augmentations.minInstallCount
    : DEFAULTS.augmentations.minInstallCount;
}

/** The faction reputation policy for the active BitNode. */
export function resolveReputationPolicy(
  observation: Observation,
  config: Config,
): ResolvedReputationPolicy {
  const defaults = DEFAULTS.factions.reputationPolicy;
  const base = config.factions.reputationPolicy;
  const override = factionPolicyOverride(observation, config);
  const baseMode = validMode(base?.mode) ? base.mode : defaults.mode;
  const baseMinRep = validNonNegative(base?.donationMinRep)
    ? base.donationMinRep
    : defaults.donationMinRep;
  const baseRatio = validRatio(base?.donationMaxCostRatio)
    ? base.donationMaxCostRatio
    : defaults.donationMaxCostRatio;
  const baseCooldown = validNonNegative(base?.donationRetryCooldownMs)
    ? base.donationRetryCooldownMs
    : defaults.donationRetryCooldownMs;
  return {
    mode: validMode(override?.["mode"]) ? override["mode"] : baseMode,
    donationMinRep: validNonNegative(override?.["donationMinRep"])
      ? override["donationMinRep"]
      : baseMinRep,
    donationMaxCostRatio: validRatio(override?.["donationMaxCostRatio"])
      ? override["donationMaxCostRatio"]
      : baseRatio,
    donationRetryCooldownMs: validNonNegative(override?.["donationRetryCooldownMs"])
      ? override["donationRetryCooldownMs"]
      : baseCooldown,
  };
}

/**
 * True while at least one configured, non-Red-Pill augmentation is unowned.
 * Red Pill has its own Daedalus flow, so it does not keep generic configured
 * faction targets alive forever.
 */
export function hasUnownedConfiguredAugmentation(
  observation: Observation,
  config: Config,
  owned: ReadonlySet<string>,
): boolean {
  return effectiveAugmentationPriority(observation, config).some(
    (name) => name !== RED_PILL && !owned.has(name),
  );
}
