/**
 * Spec § 5.1–5.2 sleeves config and spec § 9 SC7 (schema and validator side):
 * the balanced defaults, the three presets, every bound, the two cross-field
 * rules, and the per-BitNode override shape.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { applyPreset, PRESET_NAMES } from "../src/presets";
import { ConfigError, validateConfig } from "../src/validate";

/** Spec § 5.1 balanced column, transcribed independently of `defaults.ts`. */
const SPEC_BALANCED_SLEEVES = {
  enabled: true,
  evalIntervalSec: 60,
  manualWindowSec: 1800,
  coordinationMaxAgeSec: 120,
  reserve: 10_000_000,
  maxSpendShare: 0.1,
  maxBuysPerCycle: 10,
  phases: {
    order: ["faction", "bladeburner", "crime"],
    shockThreshold: 0,
    sync: { enabled: true, target: 50 },
    faction: { enabled: true, maxSleeves: 1, maxSleevesOnPlayerFaction: 1 },
    bladeburner: {
      enabled: true,
      maxSleeves: 2,
      maxInfiltrators: 1,
      contractsLowThreshold: 10,
      contractsRecoveredThreshold: 20,
    },
    crime: { karmaGoal: null },
    gym: { enabled: true, location: "Powerhouse Gym", minCrimeSuccess: 0.5, maxStatLevel: 100 },
    travel: { enabled: true },
  },
  augs: { enabled: true },
  covenant: { enabled: true, buySleeves: true, memoryFloor: 10, memoryCap: 100 },
  bitnodeOverrides: {},
} as const;

type Json = Record<string, unknown>;

function withSleeves(mutate: (sleeves: Json) => void): Json {
  const config = JSON.parse(JSON.stringify(DEFAULTS)) as Json;
  mutate(config["sleeves"] as Json);
  return config;
}

function at(root: Json, path: string): Json {
  return path.split(".").reduce((node, key) => node[key] as Json, root);
}

interface Violation {
  readonly instancePath: string;
  readonly keyword: string;
}

/** The ConfigError's errors: ajv violations for schema failures, strings for cross-field ones. */
function rejection(value: Json): unknown[] {
  let caught: unknown;
  try {
    validateConfig(value);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  return (caught as ConfigError).errors as unknown[];
}

function schemaPaths(value: Json): string[] {
  return (rejection(value) as Violation[]).map((violation) => violation.instancePath);
}

const rootConfig = JSON.parse(
  readFileSync(new URL("../../../config.json", import.meta.url), "utf8"),
) as unknown;

describe("config-schema: sleeves defaults and presets (spec § 5.1, C4)", () => {
  it("DEFAULTS carries the balanced sleeves block", () => {
    expect(validateConfig(DEFAULTS).sleeves).toEqual(SPEC_BALANCED_SLEEVES);
  });

  it("the root config.json validates with the balanced sleeves block", () => {
    expect(validateConfig(rootConfig).sleeves).toEqual(SPEC_BALANCED_SLEEVES);
  });

  it("all three presets load and carry the documented reserve/share differences", () => {
    for (const preset of PRESET_NAMES) {
      expect(() => validateConfig(applyPreset(DEFAULTS, preset)), preset).not.toThrow();
    }
    const conservative = applyPreset(DEFAULTS, "conservative").sleeves;
    expect([conservative.reserve, conservative.maxSpendShare]).toEqual([100_000_000, 0.05]);
    const aggressive = applyPreset(DEFAULTS, "aggressive").sleeves;
    expect([aggressive.reserve, aggressive.maxSpendShare]).toEqual([1_000_000, 0.25]);
    expect(applyPreset(DEFAULTS, "balanced").sleeves).toEqual(SPEC_BALANCED_SLEEVES);
    // Everything else is identical across presets.
    expect({ ...conservative, reserve: 0, maxSpendShare: 0 }).toEqual({
      ...SPEC_BALANCED_SLEEVES,
      reserve: 0,
      maxSpendShare: 0,
    });
  });

  it("a config without a sleeves block is rejected (the key is required)", () => {
    const config = JSON.parse(JSON.stringify(DEFAULTS)) as Json;
    delete config["sleeves"];
    expect(rejection(config)).toContainEqual(
      expect.objectContaining({ keyword: "required", instancePath: "" }),
    );
  });
});

describe("config-schema: sleeves bounds (spec § 5.1)", () => {
  const rejections: ReadonlyArray<readonly [path: string, key: string, value: unknown]> = [
    ["", "evalIntervalSec", 9],
    ["", "evalIntervalSec", 3601],
    ["", "evalIntervalSec", 60.5],
    ["", "manualWindowSec", -1],
    ["", "manualWindowSec", 86401],
    ["", "coordinationMaxAgeSec", 4],
    ["", "coordinationMaxAgeSec", 3601],
    ["", "reserve", -1],
    ["", "maxSpendShare", -0.01],
    ["", "maxSpendShare", 1.01],
    ["", "maxBuysPerCycle", 0],
    ["", "maxBuysPerCycle", 101],
    ["", "enabled", "yes"],
    ["phases", "shockThreshold", -1],
    ["phases", "shockThreshold", 101],
    ["phases.sync", "target", 0.5],
    ["phases.sync", "target", 101],
    ["phases.faction", "maxSleeves", 9],
    ["phases.faction", "maxSleeves", -1],
    ["phases.faction", "maxSleevesOnPlayerFaction", 2],
    ["phases.faction", "maxSleevesOnPlayerFaction", -1],
    ["phases.bladeburner", "maxSleeves", 9],
    ["phases.bladeburner", "maxInfiltrators", 9],
    ["phases.bladeburner", "contractsLowThreshold", -1],
    ["phases.crime", "karmaGoal", 1],
    ["phases.crime", "karmaGoal", "-54000"],
    ["phases.gym", "location", "Muscle Beach"],
    ["phases.gym", "minCrimeSuccess", 1.01],
    ["phases.gym", "minCrimeSuccess", -0.01],
    ["phases.gym", "maxStatLevel", 0],
    ["phases.gym", "maxStatLevel", 10001],
    ["covenant", "memoryFloor", 0],
    ["covenant", "memoryFloor", 101],
    ["covenant", "memoryCap", 0],
    ["covenant", "memoryCap", 101],
  ];

  for (const [path, key, value] of rejections) {
    const full = path === "" ? key : `${path}.${key}`;
    it(`rejects sleeves.${full} = ${JSON.stringify(value)}`, () => {
      const bad = withSleeves((sleeves) => {
        (path === "" ? sleeves : at(sleeves, path))[key] = value;
      });
      const instancePath = `/sleeves/${full.replaceAll(".", "/")}`;
      expect(schemaPaths(bad)).toContain(instancePath);
    });
  }

  it("rejects an unknown key at every sleeves level", () => {
    for (const path of ["", "phases", "phases.gym", "covenant", "augs"]) {
      const bad = withSleeves((sleeves) => {
        (path === "" ? sleeves : at(sleeves, path))["university"] = true;
      });
      expect(() => validateConfig(bad), path).toThrow(ConfigError);
    }
  });

  it("rejects a missing nested key", () => {
    const bad = withSleeves((sleeves) => {
      delete at(sleeves, "phases.sync")["target"];
    });
    expect(rejection(bad)).toContainEqual(
      expect.objectContaining({ instancePath: "/sleeves/phases/sync", keyword: "required" }),
    );
  });

  it("accepts every bound endpoint, every gym and the karma goal forms", () => {
    const low = validateConfig(
      withSleeves((s) => {
        s["evalIntervalSec"] = 10;
        s["manualWindowSec"] = 0;
        s["coordinationMaxAgeSec"] = 5;
        s["reserve"] = 0;
        s["maxSpendShare"] = 0;
        s["maxBuysPerCycle"] = 1;
        at(s, "phases")["shockThreshold"] = 0;
        at(s, "phases.sync")["target"] = 1;
        at(s, "phases.faction")["maxSleeves"] = 0;
        at(s, "phases.faction")["maxSleevesOnPlayerFaction"] = 0;
        at(s, "phases.crime")["karmaGoal"] = 0;
        at(s, "phases.gym")["maxStatLevel"] = 1;
        at(s, "covenant")["memoryFloor"] = 1;
        at(s, "covenant")["memoryCap"] = 1;
      }),
    );
    expect(low.sleeves.evalIntervalSec).toBe(10);
    expect(low.sleeves.phases.crime.karmaGoal).toBe(0);

    const high = validateConfig(
      withSleeves((s) => {
        s["evalIntervalSec"] = 3600;
        s["manualWindowSec"] = 86400;
        s["coordinationMaxAgeSec"] = 3600;
        s["maxSpendShare"] = 1;
        s["maxBuysPerCycle"] = 100;
        at(s, "phases")["shockThreshold"] = 100;
        at(s, "phases.sync")["target"] = 100;
        at(s, "phases.faction")["maxSleeves"] = 8;
        at(s, "phases.crime")["karmaGoal"] = -54000;
        at(s, "phases.gym")["maxStatLevel"] = 10000;
        at(s, "covenant")["memoryFloor"] = 100;
      }),
    );
    expect(high.sleeves.phases.crime.karmaGoal).toBe(-54000);

    for (const gym of [
      "Crush Fitness Gym",
      "Snap Fitness Gym",
      "Iron Gym",
      "Powerhouse Gym",
      "Millenium Fitness Gym",
    ]) {
      const config = validateConfig(withSleeves((s) => (at(s, "phases.gym")["location"] = gym)));
      expect(config.sleeves.phases.gym.location).toBe(gym);
    }
  });
});

describe("config-schema: sleeves phase order (spec § 5.1)", () => {
  it("rejects a duplicate, an unknown entry and an empty order", () => {
    for (const order of [["faction", "faction"], ["faction", "university"], []]) {
      const bad = withSleeves((s) => (at(s, "phases")["order"] = order));
      expect(schemaPaths(bad), JSON.stringify(order)).toContainEqual(
        expect.stringMatching(/^\/sleeves\/phases\/order/),
      );
    }
  });

  it("accepts any non-empty unique permutation", () => {
    for (const order of [
      ["bladeburner", "faction", "crime"],
      ["crime"],
      ["bladeburner", "faction"],
    ]) {
      const config = validateConfig(withSleeves((s) => (at(s, "phases")["order"] = order)));
      expect(config.sleeves.phases.order).toEqual(order);
    }
  });
});

describe("config-schema: sleeves cross-field rules (spec § 5.1)", () => {
  it("rejects contractsRecoveredThreshold below contractsLowThreshold, naming both keys", () => {
    const bad = withSleeves((s) => {
      at(s, "phases.bladeburner")["contractsLowThreshold"] = 20;
      at(s, "phases.bladeburner")["contractsRecoveredThreshold"] = 19;
    });
    expect(rejection(bad)).toEqual([
      "sleeves.phases.bladeburner.contractsRecoveredThreshold (19) must be at least contractsLowThreshold (20)",
    ]);
  });

  it("accepts an equal hysteresis band", () => {
    const ok = withSleeves((s) => {
      at(s, "phases.bladeburner")["contractsLowThreshold"] = 15;
      at(s, "phases.bladeburner")["contractsRecoveredThreshold"] = 15;
    });
    expect(validateConfig(ok).sleeves.phases.bladeburner.contractsRecoveredThreshold).toBe(15);
  });

  it("rejects memoryFloor above memoryCap", () => {
    const bad = withSleeves((s) => {
      at(s, "covenant")["memoryFloor"] = 50;
      at(s, "covenant")["memoryCap"] = 40;
    });
    expect(rejection(bad)).toEqual([
      "sleeves.covenant.memoryFloor (50) must not exceed memoryCap (40)",
    ]);
  });

  it("checks each override as merged over the base block", () => {
    const bad = withSleeves((s) => {
      s["bitnodeOverrides"] = {
        "8": { phases: { bladeburner: { contractsRecoveredThreshold: 5 } } },
        "10": { covenant: { memoryFloor: 100, memoryCap: 99 } },
      };
    });
    expect(rejection(bad)).toEqual([
      "sleeves.bitnodeOverrides.8.phases.bladeburner.contractsRecoveredThreshold (5) must be at least contractsLowThreshold (10)",
      "sleeves.bitnodeOverrides.10.covenant.memoryFloor (100) must not exceed memoryCap (99)",
    ]);
  });
});

describe("config-schema: sleeves per-BitNode overrides (spec § 5.2)", () => {
  it("accepts the documented BN8 karma override and a deep partial of every overridable key", () => {
    const config = validateConfig(
      withSleeves((s) => {
        s["bitnodeOverrides"] = {
          "8": { phases: { crime: { karmaGoal: -54000 } } },
          "10": {
            enabled: false,
            reserve: 0,
            maxSpendShare: 0.5,
            phases: { order: ["crime"], gym: { enabled: false }, sync: { target: 100 } },
            augs: { enabled: false },
            covenant: { buySleeves: false },
          },
          "15": {},
        };
      }),
    );
    expect(config.sleeves.bitnodeOverrides["8"]).toEqual({
      phases: { crime: { karmaGoal: -54000 } },
    });
  });

  it('rejects the override keys "16", "0", "x" and "01"', () => {
    for (const key of ["16", "0", "x", "01"]) {
      const bad = withSleeves((s) => (s["bitnodeOverrides"] = { [key]: {} }));
      expect(schemaPaths(bad), key).toContain("/sleeves/bitnodeOverrides");
    }
  });

  it("rejects every non-overridable key inside an override", () => {
    for (const key of [
      "evalIntervalSec",
      "manualWindowSec",
      "coordinationMaxAgeSec",
      "maxBuysPerCycle",
      "bitnodeOverrides",
    ]) {
      const bad = withSleeves((s) => (s["bitnodeOverrides"] = { "8": { [key]: 60 } }));
      expect(schemaPaths(bad), key).toContain("/sleeves/bitnodeOverrides/8");
    }
  });

  it("rejects an out-of-bounds or unknown leaf inside an override", () => {
    const share = withSleeves((s) => (s["bitnodeOverrides"] = { "8": { maxSpendShare: 2 } }));
    expect(schemaPaths(share)).toContain("/sleeves/bitnodeOverrides/8/maxSpendShare");

    const gym = withSleeves(
      (s) => (s["bitnodeOverrides"] = { "8": { phases: { gym: { minCrimeSuccess: 2 } } } }),
    );
    expect(schemaPaths(gym)).toContain("/sleeves/bitnodeOverrides/8/phases/gym/minCrimeSuccess");

    const unknown = withSleeves(
      (s) => (s["bitnodeOverrides"] = { "8": { phases: { university: { enabled: true } } } }),
    );
    expect(schemaPaths(unknown)).toContain("/sleeves/bitnodeOverrides/8/phases");

    const order = withSleeves(
      (s) => (s["bitnodeOverrides"] = { "8": { phases: { order: ["crime", "crime"] } } }),
    );
    expect(schemaPaths(order)).toContain("/sleeves/bitnodeOverrides/8/phases/order");
  });

  it("rejects a non-object override value and a non-object overrides map", () => {
    const value = withSleeves((s) => (s["bitnodeOverrides"] = { "8": "aggressive" }));
    expect(schemaPaths(value)).toContain("/sleeves/bitnodeOverrides/8");
    const map = withSleeves((s) => (s["bitnodeOverrides"] = []));
    expect(schemaPaths(map)).toContain("/sleeves/bitnodeOverrides");
  });
});
