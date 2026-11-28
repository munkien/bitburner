/**
 * Spec § 5: the in-game `mergeConfig` merges a partial `sleeves` block one
 * nesting level at a time; `phases.order` and `bitnodeOverrides` replace the
 * defaults wholesale. Expected values are the spec § 5.1 balanced column.
 */
import { describe, expect, it } from "vitest";
import { mergeConfig } from "../../packages/suite/src/config/load";
import { DEFAULTS } from "../../packages/suite/src/config/defaults";

describe("mergeConfig: sleeves section", () => {
  it("fills the balanced sleeves block when the operator config omits it", () => {
    const { config, warnings } = mergeConfig({ preset: "balanced" });
    expect(config.sleeves).toEqual(DEFAULTS.sleeves);
    expect(config.sleeves.reserve).toBe(10_000_000);
    expect(config.sleeves.phases.sync.target).toBe(50);
    expect(warnings).toEqual([]);
  });

  it("merges each nesting level, keeping untouched siblings at their defaults", () => {
    const { config } = mergeConfig({
      sleeves: {
        reserve: 5,
        phases: {
          gym: { location: "Iron Gym" },
          bladeburner: { maxSleeves: 4 },
        },
        covenant: { memoryFloor: 20 },
      },
    });
    expect(config.sleeves.reserve).toBe(5);
    expect(config.sleeves.maxSpendShare).toBe(0.1);
    expect(config.sleeves.phases.gym).toEqual({
      enabled: true,
      location: "Iron Gym",
      minCrimeSuccess: 0.5,
      maxStatLevel: 100,
    });
    expect(config.sleeves.phases.bladeburner).toEqual({
      enabled: true,
      maxSleeves: 4,
      maxInfiltrators: 1,
      contractsLowThreshold: 10,
      contractsRecoveredThreshold: 20,
    });
    expect(config.sleeves.phases.sync).toEqual({ enabled: true, target: 50 });
    expect(config.sleeves.phases.order).toEqual(["faction", "bladeburner", "crime"]);
    expect(config.sleeves.covenant).toEqual({
      enabled: true,
      buySleeves: true,
      memoryFloor: 20,
      memoryCap: 100,
    });
  });

  it("replaces phases.order and bitnodeOverrides wholesale", () => {
    const { config } = mergeConfig({
      sleeves: {
        phases: { order: ["crime"] },
        bitnodeOverrides: { "8": { phases: { crime: { karmaGoal: -54000 } } } },
      },
    });
    expect(config.sleeves.phases.order).toEqual(["crime"]);
    expect(config.sleeves.bitnodeOverrides).toEqual({
      "8": { phases: { crime: { karmaGoal: -54000 } } },
    });
  });

  it("keeps a null karma goal distinct from a missing one", () => {
    const set = mergeConfig({ sleeves: { phases: { crime: { karmaGoal: -1000 } } } }).config;
    expect(set.sleeves.phases.crime.karmaGoal).toBe(-1000);
    const cleared = mergeConfig({ sleeves: { phases: { crime: { karmaGoal: null } } } }).config;
    expect(cleared.sleeves.phases.crime.karmaGoal).toBeNull();
  });

  it("ignores a non-object sleeves block or sub-block instead of spreading its characters", () => {
    const whole = mergeConfig({ sleeves: "on" }).config;
    expect(whole.sleeves).toEqual(DEFAULTS.sleeves);
    expect(Object.keys(whole.sleeves)).not.toContain("0");

    const nested = mergeConfig({ sleeves: { phases: { gym: "Iron Gym", sync: [1] } } }).config;
    expect(nested.sleeves.phases.gym).toEqual(DEFAULTS.sleeves.phases.gym);
    expect(nested.sleeves.phases.sync).toEqual(DEFAULTS.sleeves.phases.sync);
  });
});
