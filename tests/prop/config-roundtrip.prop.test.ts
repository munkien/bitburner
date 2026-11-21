import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/config-schema/src/defaults";
import { applyPreset, PRESET_NAMES } from "../../packages/config-schema/src/presets";
import { validateConfig } from "../../packages/config-schema/src/validate";

const finiteDouble = (min: number, max: number) =>
  fc.double({ min, max }).filter((v) => !Number.isNaN(v));

const configArb = fc.record({
  preset: fc.constantFrom("conservative", "balanced", "aggressive"),
  spending: fc.record({
    homeRam: fc.record({
      cap: fc.integer({ min: 0, max: 20 }),
      baseRam: fc.integer({ min: 1, max: 64 }),
    }),
    cloudServers: fc.record({ cap: fc.integer({ min: 0, max: 20 }) }),
    augmentations: fc.record({ cap: fc.integer({ min: 0, max: 20 }) }),
    reserve: finiteDouble(0, 1e13),
  }),
  targeting: fc.record({
    minMoneyRatio: finiteDouble(0, 1),
    maxSecurityRatio: finiteDouble(0, 1),
    scoreWeights: fc.record({
      money: finiteDouble(0, 5),
      security: finiteDouble(0, 5),
    }),
  }),
  batching: fc.record({
    batchType: fc.constant("hack_grow_weaken" as const),
    safetyMarginMs: fc.integer({ min: 0, max: 60000 }),
    maxBatches: fc.integer({ min: 1, max: 20 }),
    ratioTolerance: finiteDouble(0, 1),
    stealLimit: finiteDouble(0, 1),
  }),
  factions: fc.record({
    priority: fc.array(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 8 }),
    repTargets: fc.dictionary(fc.string({ minLength: 1 }), finiteDouble(0, 1e9)),
  }),
  augmentations: fc.record({
    priority: fc.array(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 8 }),
    keepReserve: finiteDouble(0, 1e13),
  }),
  watchdog: fc.record({
    crashWindowMs: fc.integer({ min: 0, max: 1000000 }),
    maxCrashes: fc.integer({ min: 1, max: 50 }),
    restartDelayMs: fc.integer({ min: 0, max: 1000000 }),
  }),
  logging: fc.record({
    level: fc.constantFrom("debug", "info", "warn", "error"),
    tprintDecisions: fc.boolean(),
    maxLines: fc.integer({ min: 100, max: 20000 }),
  }),
});

describe("config-schema property tests", () => {
  it("validateConfig round-trips any generated config", () => {
    fc.assert(
      fc.property(configArb, (cfg) => {
        expect(validateConfig(cfg)).toEqual(cfg);
      }),
      { numRuns: 1000 },
    );
  });

  it("applyPreset produces a valid config for every preset", () => {
    for (const preset of PRESET_NAMES) {
      const merged = applyPreset(DEFAULTS, preset);
      expect(merged.preset).toBe(preset);
      expect(() => validateConfig(merged)).not.toThrow();
    }
  });

  it("aggressive caps are not below conservative caps", () => {
    const conservative = applyPreset(DEFAULTS, "conservative");
    const aggressive = applyPreset(DEFAULTS, "aggressive");
    expect(aggressive.spending.homeRam.cap).toBeGreaterThanOrEqual(
      conservative.spending.homeRam.cap,
    );
    expect(aggressive.spending.cloudServers.cap).toBeGreaterThanOrEqual(
      conservative.spending.cloudServers.cap,
    );
    expect(aggressive.spending.augmentations.cap).toBeGreaterThanOrEqual(
      conservative.spending.augmentations.cap,
    );
  });
});
