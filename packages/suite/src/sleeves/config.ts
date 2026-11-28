/**
 * Per-BitNode sleeves config resolution (spec § 7.8): pure, never throws.
 *
 * 1. The base `sleeves` block (as merged by `mergeConfig`) is leaf-checked
 *    against the spec § 5.1 bounds; a malformed base leaf falls back to the
 *    default with a warning.
 * 2. `bitnodeOverrides[currentNode]` is applied leaf by leaf. A valid leaf
 *    overrides; an invalid, unknown or non-overridable one is dropped with a
 *    warning naming its full path.
 * 3. The cross-field pairs (`contractsRecoveredThreshold ≥
 *    contractsLowThreshold`, `memoryFloor ≤ memoryCap`) are checked after the
 *    merge; a failing pair reverts both values (to the base for an override,
 *    to the defaults for the base itself).
 *
 * The bounds are the schema's validation bounds (spec § 5.1,
 * `packages/config-schema/schema.json`), not tunables: game-rule bounds come
 * from `GAME_CONSTANTS`, the rest from `SLEEVES_CONFIG_BOUNDS` (both cited in
 * `types.ts`, parity-pinned against the schema).
 */
import { DEFAULTS } from "../config/defaults.ts";
import type { Sleeves } from "../config/types.ts";
import type { ResolvedSleevesConfig } from "./types.ts";
import { GAME_CONSTANTS, SLEEVES_CONFIG_BOUNDS } from "./types.ts";

type Leaf =
  | { readonly kind: "boolean" }
  | {
      readonly kind: "number" | "integer";
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly kind: "karmaGoal" }
  | { readonly kind: "gym" }
  | { readonly kind: "order" };

interface Branch {
  readonly kind: "branch";
  readonly children: Readonly<Record<string, Leaf | Branch>>;
}

type Node = Leaf | Branch;

const BOOL: Leaf = { kind: "boolean" };
const PHASE_NAMES = ["faction", "bladeburner", "crime"] as const;
const {
  MAX_SLEEVES,
  MAX_SLEEVES_ON_PLAYER_FACTION,
  MAX_STAT_LEVEL,
  MAX_INTERVAL_SEC,
  MAX_WINDOW_SEC,
  MIN_EVAL_INTERVAL_SEC,
  MIN_COORDINATION_SEC,
  MAX_BUYS_PER_CYCLE,
} = SLEEVES_CONFIG_BOUNDS;

function branch(children: Readonly<Record<string, Node>>): Branch {
  return { kind: "branch", children };
}

const PHASES = branch({
  order: { kind: "order" },
  shockThreshold: { kind: "number", min: 0, max: GAME_CONSTANTS.MAX_SHOCK },
  sync: branch({
    enabled: BOOL,
    target: { kind: "number", min: GAME_CONSTANTS.START_SYNC, max: GAME_CONSTANTS.MAX_SYNC },
  }),
  faction: branch({
    enabled: BOOL,
    maxSleeves: { kind: "integer", min: 0, max: MAX_SLEEVES },
    maxSleevesOnPlayerFaction: { kind: "integer", min: 0, max: MAX_SLEEVES_ON_PLAYER_FACTION },
  }),
  bladeburner: branch({
    enabled: BOOL,
    maxSleeves: { kind: "integer", min: 0, max: MAX_SLEEVES },
    maxInfiltrators: { kind: "integer", min: 0, max: MAX_SLEEVES },
    contractsLowThreshold: { kind: "number", min: 0 },
    contractsRecoveredThreshold: { kind: "number", min: 0 },
  }),
  crime: branch({ karmaGoal: { kind: "karmaGoal" } }),
  gym: branch({
    enabled: BOOL,
    location: { kind: "gym" },
    minCrimeSuccess: { kind: "number", min: 0, max: 1 },
    maxStatLevel: { kind: "integer", min: 1, max: MAX_STAT_LEVEL },
  }),
  travel: branch({ enabled: BOOL }),
});

const AUGS = branch({ enabled: BOOL });
const COVENANT = branch({
  enabled: BOOL,
  buySleeves: BOOL,
  memoryFloor: { kind: "integer", min: 1, max: GAME_CONSTANTS.MAX_MEMORY },
  memoryCap: { kind: "integer", min: 1, max: GAME_CONSTANTS.MAX_MEMORY },
});

/** Every resolved key; `bitnodeOverrides` is handled separately. */
const SCHEMA = branch({
  enabled: BOOL,
  evalIntervalSec: { kind: "integer", min: MIN_EVAL_INTERVAL_SEC, max: MAX_INTERVAL_SEC },
  manualWindowSec: { kind: "integer", min: 0, max: MAX_WINDOW_SEC },
  coordinationMaxAgeSec: { kind: "integer", min: MIN_COORDINATION_SEC, max: MAX_INTERVAL_SEC },
  reserve: { kind: "number", min: 0 },
  maxSpendShare: { kind: "number", min: 0, max: 1 },
  maxBuysPerCycle: { kind: "integer", min: 1, max: MAX_BUYS_PER_CYCLE },
  phases: PHASES,
  augs: AUGS,
  covenant: COVENANT,
});

/** Top-level keys a per-BitNode override may set (spec § 5.2). */
const OVERRIDABLE = new Set(["enabled", "reserve", "maxSpendShare", "phases", "augs", "covenant"]);
const BITNODE_KEY = /^(1[0-5]|[1-9])$/;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function show(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function boundsText(min: number | undefined, max: number | undefined): string {
  if (min !== undefined && max !== undefined) {
    return `${min}–${max}`;
  }
  return min !== undefined ? `≥ ${min}` : `≤ ${String(max)}`;
}

/** Null when `value` is a valid leaf value, else the reason (without path). */
export function leafError(value: unknown, leaf: Leaf): string | null {
  switch (leaf.kind) {
    case "boolean":
      return typeof value === "boolean" ? null : `${show(value)} is not a boolean`;
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return `${show(value)} is not a number`;
      }
      if (leaf.kind === "integer" && !Number.isInteger(value)) {
        return `${show(value)} is not an integer`;
      }
      if (
        (leaf.min !== undefined && value < leaf.min) ||
        (leaf.max !== undefined && value > leaf.max)
      ) {
        return `${show(value)} out of bounds ${boundsText(leaf.min, leaf.max)}`;
      }
      return null;
    }
    case "karmaGoal":
      if (value === null) {
        return null;
      }
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return `${show(value)} is not a number or null`;
      }
      return value <= 0 ? null : `${show(value)} out of bounds ≤ 0`;
    case "gym":
      return typeof value === "string" && Object.hasOwn(GAME_CONSTANTS.GYMS, value)
        ? null
        : `${show(value)} is not a gym (${Object.keys(GAME_CONSTANTS.GYMS).join(", ")})`;
    case "order": {
      const names: readonly string[] = PHASE_NAMES;
      const ok =
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((entry) => typeof entry === "string" && names.includes(entry)) &&
        new Set(value).size === value.length;
      return ok ? null : `${show(value)} is not a non-empty unique subset of ${names.join(", ")}`;
    }
  }
}

/** Base pass: every leaf of `candidate` valid, else the default's leaf with a warning. */
function resolveBase(
  candidate: unknown,
  fallback: Json,
  node: Branch,
  path: string,
  warnings: string[],
): Json {
  const source = isObject(candidate) ? candidate : {};
  if (!isObject(candidate)) {
    warnings.push(`${path}: not an object; default kept`);
  }
  const out: Json = {};
  for (const [key, child] of Object.entries(node.children)) {
    const childPath = `${path}.${key}`;
    const value = source[key];
    if (child.kind === "branch") {
      out[key] = resolveBase(value, fallback[key] as Json, child, childPath, warnings);
      continue;
    }
    const error = leafError(value, child);
    if (error === null) {
      out[key] = value;
    } else {
      warnings.push(`${childPath}: ${error}; default value kept`);
      out[key] = fallback[key];
    }
  }
  return out;
}

/** Override pass: apply valid leaves of `override` onto a copy of `base`. */
function applyOverride(
  base: Json,
  override: Json,
  node: Branch,
  path: string,
  warnings: string[],
  topLevel: boolean,
): Json {
  const out: Json = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const childPath = `${path}.${key}`;
    const child = node.children[key];
    if (child === undefined) {
      warnings.push(`${childPath}: unknown key; ignored`);
      continue;
    }
    if (topLevel && !OVERRIDABLE.has(key)) {
      warnings.push(`${childPath}: not overridable per BitNode; ignored`);
      continue;
    }
    if (child.kind === "branch") {
      if (!isObject(value)) {
        warnings.push(`${childPath}: not an object; ignored`);
        continue;
      }
      out[key] = applyOverride(base[key] as Json, value, child, childPath, warnings, false);
      continue;
    }
    const error = leafError(value, child);
    if (error === null) {
      out[key] = value;
    } else {
      warnings.push(`${childPath}: ${error}; base value kept`);
    }
  }
  return out;
}

/** Revert both values of a failing cross-field pair to `revert`'s, with one warning. */
function checkPairs(
  resolved: Json,
  revert: Json,
  path: string,
  kept: string,
  warnings: string[],
): Json {
  const phases = resolved["phases"] as Json;
  const bladeburner = phases["bladeburner"] as Json;
  const covenant = resolved["covenant"] as Json;
  let out = resolved;
  const low = bladeburner["contractsLowThreshold"] as number;
  const recovered = bladeburner["contractsRecoveredThreshold"] as number;
  if (recovered < low) {
    const base = (revert["phases"] as Json)["bladeburner"] as Json;
    warnings.push(
      `${path}.phases.bladeburner: contractsRecoveredThreshold ${recovered} < contractsLowThreshold ${low}; ${kept} values kept for both`,
    );
    out = {
      ...out,
      phases: {
        ...phases,
        bladeburner: {
          ...bladeburner,
          contractsLowThreshold: base["contractsLowThreshold"],
          contractsRecoveredThreshold: base["contractsRecoveredThreshold"],
        },
      },
    };
  }
  const floor = covenant["memoryFloor"] as number;
  const cap = covenant["memoryCap"] as number;
  if (floor > cap) {
    const base = revert["covenant"] as Json;
    warnings.push(
      `${path}.covenant: memoryFloor ${floor} > memoryCap ${cap}; ${kept} values kept for both`,
    );
    out = {
      ...out,
      covenant: { ...covenant, memoryFloor: base["memoryFloor"], memoryCap: base["memoryCap"] },
    };
  }
  return out;
}

/**
 * Resolve the `sleeves` block for `bitNode`. Never throws; every dropped
 * value produces one warning naming its full path.
 */
export function resolveSleevesConfig(
  base: Sleeves,
  bitNode: number,
): { config: ResolvedSleevesConfig; warnings: string[] } {
  const warnings: string[] = [];
  const defaults = DEFAULTS.sleeves as unknown as Json;
  const raw: unknown = base;
  let resolved = resolveBase(raw, defaults, SCHEMA, "sleeves", warnings);
  resolved = checkPairs(resolved, defaults, "sleeves", "default", warnings);
  const baseResolved = resolved;

  const overrides: unknown = isObject(raw) ? raw["bitnodeOverrides"] : undefined;
  if (overrides !== undefined) {
    if (!isObject(overrides)) {
      warnings.push("sleeves.bitnodeOverrides: not an object; ignored");
    } else {
      for (const key of Object.keys(overrides)) {
        if (!BITNODE_KEY.test(key)) {
          warnings.push(`sleeves.bitnodeOverrides.${key}: not a BitNode 1–15; ignored`);
        }
      }
      const key = String(bitNode);
      const override = BITNODE_KEY.test(key) ? overrides[key] : undefined;
      const path = `sleeves.bitnodeOverrides.${key}`;
      if (override !== undefined) {
        if (!isObject(override)) {
          warnings.push(`${path}: not an object; ignored`);
        } else {
          resolved = applyOverride(baseResolved, override, SCHEMA, path, warnings, true);
          resolved = checkPairs(resolved, baseResolved, path, "base", warnings);
        }
      }
    }
  }
  return { config: resolved as unknown as ResolvedSleevesConfig, warnings };
}
