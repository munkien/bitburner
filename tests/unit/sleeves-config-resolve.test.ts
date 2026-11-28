/**
 * S2: in-game per-BitNode override resolution (spec § 7.8, criterion 7
 * resolve side). Every rule is covered, nothing throws, and the warning text
 * names the full path.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Sleeves } from "../../packages/suite/src/config/types.ts";
import { resolveSleevesConfig } from "../../packages/suite/src/sleeves/config.ts";

function withOverrides(overrides: unknown, base: Partial<Sleeves> = {}): Sleeves {
  return { ...structuredClone(DEFAULTS.sleeves), ...base, bitnodeOverrides: overrides } as Sleeves;
}

describe("resolveSleevesConfig", () => {
  it("returns the base unchanged with no override for this BitNode", () => {
    const { config, warnings } = resolveSleevesConfig(DEFAULTS.sleeves, 10);
    expect(warnings).toEqual([]);
    const { bitnodeOverrides: _ignored, ...expected } = DEFAULTS.sleeves;
    expect(config).toEqual(expected);
    expect("bitnodeOverrides" in config).toBe(false);
  });

  it("applies a valid BN8 karma goal and drops an out-of-bounds share with the exact warning (Scenario 8)", () => {
    const base = withOverrides({
      "8": { phases: { crime: { karmaGoal: -54000 } }, maxSpendShare: 2 },
    });
    const { config, warnings } = resolveSleevesConfig(base, 8);
    expect(config.phases.crime.karmaGoal).toBe(-54000);
    expect(config.maxSpendShare).toBe(0.1);
    expect(warnings).toEqual([
      "sleeves.bitnodeOverrides.8.maxSpendShare: 2 out of bounds 0–1; base value kept",
    ]);
  });

  it("ignores the override for another BitNode", () => {
    const base = withOverrides({ "8": { reserve: 5 } });
    expect(resolveSleevesConfig(base, 10).config.reserve).toBe(DEFAULTS.sleeves.reserve);
    expect(resolveSleevesConfig(base, 8).config.reserve).toBe(5);
  });

  it("rule 1: a non-object bitnodeOverrides is ignored with a warning", () => {
    for (const bad of ["x", 3, [], null]) {
      const { config, warnings } = resolveSleevesConfig(withOverrides(bad), 8);
      expect(warnings).toEqual(["sleeves.bitnodeOverrides: not an object; ignored"]);
      expect(config.reserve).toBe(DEFAULTS.sleeves.reserve);
    }
  });

  it("rule 2: keys outside 1–15 are ignored, each named", () => {
    const { warnings } = resolveSleevesConfig(
      withOverrides({ "16": { reserve: 1 }, x: {}, "0": {}, "10": {} }),
      10,
    );
    expect(warnings).toEqual([
      "sleeves.bitnodeOverrides.0: not a BitNode 1–15; ignored",
      "sleeves.bitnodeOverrides.16: not a BitNode 1–15; ignored",
      "sleeves.bitnodeOverrides.x: not a BitNode 1–15; ignored",
    ]);
  });

  it("rule 3: a non-object value for the current BitNode is ignored", () => {
    const { config, warnings } = resolveSleevesConfig(withOverrides({ "8": 5 }), 8);
    expect(warnings).toEqual(["sleeves.bitnodeOverrides.8: not an object; ignored"]);
    expect(config.enabled).toBe(true);
  });

  it("rule 4: wrong type, unknown key, non-overridable key and bad nested object are dropped by path", () => {
    const base = withOverrides({
      "8": {
        enabled: "yes",
        bogus: 1,
        evalIntervalSec: 30,
        maxBuysPerCycle: 3,
        phases: {
          gym: { minCrimeSuccess: 2, location: "Nowhere Gym", maxStatLevel: 50 },
          sync: 4,
          extra: {},
        },
        covenant: { memoryFloor: 2.5 },
        augs: { enabled: false },
      },
    });
    const { config, warnings } = resolveSleevesConfig(base, 8);
    expect(warnings).toEqual([
      'sleeves.bitnodeOverrides.8.enabled: "yes" is not a boolean; base value kept',
      "sleeves.bitnodeOverrides.8.bogus: unknown key; ignored",
      "sleeves.bitnodeOverrides.8.evalIntervalSec: not overridable per BitNode; ignored",
      "sleeves.bitnodeOverrides.8.maxBuysPerCycle: not overridable per BitNode; ignored",
      "sleeves.bitnodeOverrides.8.phases.gym.minCrimeSuccess: 2 out of bounds 0–1; base value kept",
      'sleeves.bitnodeOverrides.8.phases.gym.location: "Nowhere Gym" is not a gym (Crush Fitness Gym, Snap Fitness Gym, Iron Gym, Powerhouse Gym, Millenium Fitness Gym); base value kept',
      "sleeves.bitnodeOverrides.8.phases.sync: not an object; ignored",
      "sleeves.bitnodeOverrides.8.phases.extra: unknown key; ignored",
      "sleeves.bitnodeOverrides.8.covenant.memoryFloor: 2.5 is not an integer; base value kept",
    ]);
    expect(config.enabled).toBe(true);
    expect(config.evalIntervalSec).toBe(60);
    expect(config.maxBuysPerCycle).toBe(10);
    expect(config.phases.gym).toEqual({ ...DEFAULTS.sleeves.phases.gym, maxStatLevel: 50 });
    expect(config.augs.enabled).toBe(false);
    expect(config.covenant.memoryFloor).toBe(10);
  });

  it("rule 4: phases.order must be a non-empty unique subset or it is dropped", () => {
    const ok = resolveSleevesConfig(
      withOverrides({ "3": { phases: { order: ["bladeburner", "faction"] } } }),
      3,
    );
    expect(ok.config.phases.order).toEqual(["bladeburner", "faction"]);
    expect(ok.warnings).toEqual([]);
    for (const bad of [[], ["crime", "crime"], ["gang"], "faction"]) {
      const { config, warnings } = resolveSleevesConfig(
        withOverrides({ "3": { phases: { order: bad } } }),
        3,
      );
      expect(config.phases.order).toEqual(["faction", "bladeburner", "crime"]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(
        /^sleeves\.bitnodeOverrides\.3\.phases\.order: .* is not a non-empty unique subset of faction, bladeburner, crime; base value kept$/,
      );
    }
  });

  it("rule 4: a positive karma goal is refused, null is accepted", () => {
    const bad = resolveSleevesConfig(
      withOverrides({ "2": { phases: { crime: { karmaGoal: 5 } } } }),
      2,
    );
    expect(bad.warnings).toEqual([
      "sleeves.bitnodeOverrides.2.phases.crime.karmaGoal: 5 out of bounds ≤ 0; base value kept",
    ]);
    const base = withOverrides(
      { "2": { phases: { crime: { karmaGoal: null } } } },
      {
        phases: { ...DEFAULTS.sleeves.phases, crime: { karmaGoal: -100 } },
      },
    );
    expect(resolveSleevesConfig(base, 2).config.phases.crime.karmaGoal).toBeNull();
  });

  it("cross-field pairs are checked after the merge and revert both values to base", () => {
    const hysteresis = resolveSleevesConfig(
      withOverrides({ "9": { phases: { bladeburner: { contractsLowThreshold: 30 } } } }),
      9,
    );
    expect(hysteresis.config.phases.bladeburner.contractsLowThreshold).toBe(10);
    expect(hysteresis.config.phases.bladeburner.contractsRecoveredThreshold).toBe(20);
    expect(hysteresis.warnings).toEqual([
      "sleeves.bitnodeOverrides.9.phases.bladeburner: contractsRecoveredThreshold 20 < contractsLowThreshold 30; base values kept for both",
    ]);
    const memory = resolveSleevesConfig(
      withOverrides({ "10": { covenant: { memoryFloor: 50, memoryCap: 40 } } }),
      10,
    );
    expect(memory.config.covenant).toEqual(DEFAULTS.sleeves.covenant);
    expect(memory.warnings).toEqual([
      "sleeves.bitnodeOverrides.10.covenant: memoryFloor 50 > memoryCap 40; base values kept for both",
    ]);
    const valid = resolveSleevesConfig(
      withOverrides({ "10": { covenant: { memoryFloor: 20, memoryCap: 40 } } }),
      10,
    );
    expect(valid.config.covenant).toMatchObject({ memoryFloor: 20, memoryCap: 40 });
    expect(valid.warnings).toEqual([]);
  });

  it("rule 5: a malformed base leaf falls back to the default with a warning", () => {
    const base = {
      ...structuredClone(DEFAULTS.sleeves),
      reserve: -1,
      manualWindowSec: "long",
      phases: {
        ...DEFAULTS.sleeves.phases,
        faction: { enabled: true, maxSleeves: 2, maxSleevesOnPlayerFaction: 3 },
      },
      covenant: { ...DEFAULTS.sleeves.covenant, memoryFloor: 90, memoryCap: 50 },
    } as unknown as Sleeves;
    const { config, warnings } = resolveSleevesConfig(base, 1);
    expect(config.reserve).toBe(DEFAULTS.sleeves.reserve);
    expect(config.manualWindowSec).toBe(1800);
    expect(config.phases.faction).toEqual({
      enabled: true,
      maxSleeves: 2,
      maxSleevesOnPlayerFaction: 1,
    });
    expect(config.covenant).toEqual(DEFAULTS.sleeves.covenant);
    expect(warnings).toEqual([
      'sleeves.manualWindowSec: "long" is not a number; default value kept',
      "sleeves.reserve: -1 out of bounds ≥ 0; default value kept",
      "sleeves.phases.faction.maxSleevesOnPlayerFaction: 3 out of bounds 0–1; default value kept",
      "sleeves.covenant: memoryFloor 90 > memoryCap 50; default values kept for both",
    ]);
  });

  it("never throws on hostile input", () => {
    const hostile: unknown[] = [
      null,
      undefined,
      42,
      {
        phases: null,
        covenant: [],
        bitnodeOverrides: { "10": { phases: { order: [1, 2] }, covenant: null } },
      },
    ];
    for (const value of hostile) {
      const { config, warnings } = resolveSleevesConfig(value as Sleeves, 10);
      expect(config.phases.order.length).toBeGreaterThan(0);
      expect(warnings.length).toBeGreaterThan(0);
    }
  });
});
