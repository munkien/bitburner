/**
 * Pure BitNode strategy selection (A13).
 *
 * The live game exposes `getBitNodeMultipliers()` in BN5 / with Source-File 5.
 * We identify the matching profile from the multiplier table when it is
 * available, and fall back to the profile for the node reported by
 * `getResetInfo()` when the API is locked (for example a fresh BN1).
 */
import type { BitNodeMultiplierValues, BitNodeStrategy } from "./types.ts";
import { BN12_LEVELS, VALID_BITNODES, bitNodeProfile, bitNodeProfileMultipliers } from "./profiles.ts";

export type { BitNodeMultiplierValues, BitNodeStrategy };

export type BitNodeMultiplierSource =
  | BitNodeMultiplierValues
  | Readonly<Record<string, unknown>>;

const MULTIPLIER_KEYS = Object.keys(bitNodeProfile(1).multipliers) as (keyof BitNodeMultiplierValues)[];

function numericMultipliers(raw: BitNodeMultiplierSource): BitNodeMultiplierValues {
  const defaults = bitNodeProfile(1).multipliers;
  const out: Record<string, number> = { ...defaults };
  const source = raw as Readonly<Record<string, unknown>>;
  for (const key of MULTIPLIER_KEYS) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return out as unknown as BitNodeMultiplierValues;
}

function sameMultipliers(
  left: BitNodeMultiplierValues,
  right: BitNodeMultiplierValues,
): boolean {
  return MULTIPLIER_KEYS.every(
    (key) => Math.abs(left[key] - right[key]) <= 1e-9,
  );
}

/** Match the multiplier table against all fifteen valid BitNode profiles. */
export function matchBitNodeProfile(
  raw: BitNodeMultiplierSource,
): { readonly node: number; readonly level: number } | undefined {
  const actual = numericMultipliers(raw);
  for (const level of BN12_LEVELS) {
    for (const node of VALID_BITNODES) {
      const expected = bitNodeProfileMultipliers(node, level);
      if (sameMultipliers(actual, expected)) {
        return { node, level: node === 12 ? level : 1 };
      }
    }
  }
  return undefined;
}

export interface SelectStrategyInput {
  readonly node: number;
  readonly level?: number;
  readonly multipliers?: BitNodeMultiplierSource | null;
}

/**
 * Select the strategy for the active BitNode. Multipliers are authoritative
 * when present and matching; otherwise the reset-info node chooses the
 * profile and `multiplierSource` records that the table was not read.
 */
export function selectBitNodeStrategy(input: SelectStrategyInput): BitNodeStrategy {
  const level = input.level ?? 1;
  if (input.multipliers !== null && input.multipliers !== undefined) {
    const actual = numericMultipliers(input.multipliers);
    const matched = matchBitNodeProfile(input.multipliers);
    if (matched !== undefined) {
      const profile = bitNodeProfile(matched.node, matched.level);
      return {
        ...profile,
        multipliers: actual,
        multiplierSource: "api",
        level: matched.level,
      };
    }
  }
  return {
    ...bitNodeProfile(input.node, level),
    multiplierSource: "profile",
    level,
  };
}

/** Can the game's BitNode-multiplier API be read right now? */
export function canReadBitNodeMultipliers(
  currentNode: number,
  ownedSF: ReadonlyMap<number, number>,
): boolean {
  return currentNode === 5 || (ownedSF.get(5) ?? 0) > 0;
}
