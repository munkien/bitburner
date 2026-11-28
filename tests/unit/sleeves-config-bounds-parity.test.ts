/**
 * S2: the in-game resolver's bounds (spec § 7.8) and the schema's bounds
 * (spec § 5.1, `packages/config-schema/schema.json`) are one set of numbers.
 *
 * Part 1 pins every `SLEEVES_CONFIG_BOUNDS` entry to the schema path it cites.
 * Part 2 drives `resolveSleevesConfig` at each schema minimum/maximum of every
 * bounded `sleeves` key, so a resolver bound that drifts from the schema (in
 * either constants table) fails here.
 */
import { describe, expect, it } from "vitest";
import schema from "../../packages/config-schema/schema.json" with { type: "json" };
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Sleeves } from "../../packages/suite/src/config/types.ts";
import { resolveSleevesConfig } from "../../packages/suite/src/sleeves/config.ts";
import { SLEEVES_CONFIG_BOUNDS } from "../../packages/suite/src/sleeves/types.ts";

type Bound = "minimum" | "maximum";

/** Resolve a JSON pointer (`#/a/b`) in the schema. */
function at(pointer: string): Record<string, unknown> {
  let node: unknown = schema;
  for (const part of pointer.replace(/^#\//, "").split("/")) {
    node = (node as Record<string, unknown>)[part];
  }
  return node as Record<string, unknown>;
}

function schemaBound(pointer: string, bound: Bound): number {
  const value = at(pointer)[bound];
  if (typeof value !== "number") {
    throw new Error(`${pointer} has no ${bound}`);
  }
  return value;
}

const S = "#/properties/sleeves/properties";
const D = "#/definitions";

describe("SLEEVES_CONFIG_BOUNDS mirrors schema.json", () => {
  const cases: readonly [keyof typeof SLEEVES_CONFIG_BOUNDS, string, Bound][] = [
    ["MIN_EVAL_INTERVAL_SEC", `${S}/evalIntervalSec`, "minimum"],
    ["MAX_INTERVAL_SEC", `${S}/evalIntervalSec`, "maximum"],
    ["MAX_INTERVAL_SEC", `${S}/coordinationMaxAgeSec`, "maximum"],
    ["MAX_WINDOW_SEC", `${S}/manualWindowSec`, "maximum"],
    ["MIN_COORDINATION_SEC", `${S}/coordinationMaxAgeSec`, "minimum"],
    ["MAX_BUYS_PER_CYCLE", `${S}/maxBuysPerCycle`, "maximum"],
    ["MAX_SLEEVES", `${D}/sleevesFactionPhase/properties/maxSleeves`, "maximum"],
    ["MAX_SLEEVES", `${D}/sleevesBladeburnerPhase/properties/maxSleeves`, "maximum"],
    ["MAX_SLEEVES", `${D}/sleevesBladeburnerPhase/properties/maxInfiltrators`, "maximum"],
    [
      "MAX_SLEEVES_ON_PLAYER_FACTION",
      `${D}/sleevesFactionPhase/properties/maxSleevesOnPlayerFaction`,
      "maximum",
    ],
    ["MAX_STAT_LEVEL", `${D}/sleevesGymPhase/properties/maxStatLevel`, "maximum"],
  ];

  it.each(cases)("%s equals %s %s", (name, pointer, bound) => {
    expect(SLEEVES_CONFIG_BOUNDS[name]).toBe(schemaBound(pointer, bound));
  });

  it("every entry is pinned by at least one schema path", () => {
    expect(new Set(cases.map(([name]) => name))).toEqual(
      new Set(Object.keys(SLEEVES_CONFIG_BOUNDS)),
    );
  });
});

describe("resolveSleevesConfig accepts exactly the schema range", () => {
  // [config path under `sleeves`, schema pointer]. Every bounded leaf.
  const leaves: readonly [string, string][] = [
    ["evalIntervalSec", `${S}/evalIntervalSec`],
    ["manualWindowSec", `${S}/manualWindowSec`],
    ["coordinationMaxAgeSec", `${S}/coordinationMaxAgeSec`],
    ["maxSpendShare", `${S}/maxSpendShare`],
    ["maxBuysPerCycle", `${S}/maxBuysPerCycle`],
    ["phases.shockThreshold", `${D}/sleevesPhases/properties/shockThreshold`],
    ["phases.sync.target", `${D}/sleevesSyncPhase/properties/target`],
    ["phases.faction.maxSleeves", `${D}/sleevesFactionPhase/properties/maxSleeves`],
    [
      "phases.faction.maxSleevesOnPlayerFaction",
      `${D}/sleevesFactionPhase/properties/maxSleevesOnPlayerFaction`,
    ],
    ["phases.bladeburner.maxSleeves", `${D}/sleevesBladeburnerPhase/properties/maxSleeves`],
    [
      "phases.bladeburner.maxInfiltrators",
      `${D}/sleevesBladeburnerPhase/properties/maxInfiltrators`,
    ],
    ["phases.gym.minCrimeSuccess", `${D}/sleevesGymPhase/properties/minCrimeSuccess`],
    ["phases.gym.maxStatLevel", `${D}/sleevesGymPhase/properties/maxStatLevel`],
    ["covenant.memoryFloor", `${D}/sleevesCovenant/properties/memoryFloor`],
    ["covenant.memoryCap", `${D}/sleevesCovenant/properties/memoryCap`],
  ];

  function withLeaf(path: string, value: number): Sleeves {
    const base = structuredClone(DEFAULTS.sleeves) as unknown as Record<string, unknown>;
    const parts = path.split(".");
    let node = base;
    for (const part of parts.slice(0, -1)) {
      node = node[part] as Record<string, unknown>;
    }
    node[parts[parts.length - 1] as string] = value;
    return base as unknown as Sleeves;
  }

  function boundWarnings(path: string, value: number): string[] {
    return resolveSleevesConfig(withLeaf(path, value), 1).warnings.filter(
      (w) => w.startsWith(`sleeves.${path}:`) && w.includes("out of bounds"),
    );
  }

  it.each(leaves)("%s: the schema minimum is kept and one below it is refused", (path, pointer) => {
    const min = schemaBound(pointer, "minimum");
    expect(boundWarnings(path, min)).toEqual([]);
    expect(boundWarnings(path, min - 1)).toHaveLength(1);
  });

  it.each(leaves)("%s: the schema maximum is kept and one above it is refused", (path, pointer) => {
    const max = schemaBound(pointer, "maximum");
    expect(boundWarnings(path, max)).toEqual([]);
    expect(boundWarnings(path, max + 1)).toHaveLength(1);
  });
});
