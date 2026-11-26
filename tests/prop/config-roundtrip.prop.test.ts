import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/config-schema/src/defaults";
import { applyPreset, PRESET_NAMES } from "../../packages/config-schema/src/presets";
import { validateConfig } from "../../packages/config-schema/src/validate";

const finiteDouble = (min: number, max: number) =>
  fc.double({ min, max }).filter((v) => !Number.isNaN(v));

/**
 * A structurally valid stocks block. Tuning bounds are derived from the base
 * fractions/threshold so the generated config always satisfies the cross-field
 * rules enforced by `validateConfig`.
 */
const stocksArb = fc
  .record({
    enabled: fc.boolean(),
    accessEnabled: fc.boolean(),
    netWorthMultiple: finiteDouble(1, 100),
    spendCap: finiteDouble(0, 1e13),
    entryThreshold: finiteDouble(0.01, 0.4),
    minFraction: finiteDouble(0.001, 0.2),
    maxFraction: finiteDouble(0.05, 1),
    perPositionLossLimit: finiteDouble(0.01, 0.5),
    portfolioLossLimit: finiteDouble(0.05, 0.8),
    tuningEnabled: fc.boolean(),
    ewmaAlpha: finiteDouble(0.01, 1),
    actEveryStockUpdates: fc.integer({ min: 1, max: 20 }),
    limitOffsetFraction: finiteDouble(0, 0.05),
    statusEveryTicks: fc.integer({ min: 1, max: 20 }),
  })
  .map((record) => ({
    enabled: record.enabled,
    access: {
      enabled: record.accessEnabled,
      netWorthMultiple: record.netWorthMultiple,
      spendCap: record.spendCap,
    },
    entryThreshold: record.entryThreshold,
    minFraction: record.minFraction,
    maxFraction: Math.max(record.maxFraction, record.minFraction),
    perPositionLossLimit: record.perPositionLossLimit,
    portfolioLossLimit: record.portfolioLossLimit,
    tuning: {
      enabled: record.tuningEnabled,
      minThreshold: record.entryThreshold * 0.5,
      maxThreshold: record.entryThreshold + (1 - record.entryThreshold) * 0.5,
      minFractionFloor: record.minFraction * 0.5,
      minFractionCeiling: record.minFraction + (1 - record.minFraction) * 0.5,
      ewmaAlpha: record.ewmaAlpha,
    },
    actEveryStockUpdates: record.actEveryStockUpdates,
    limitOffsetFraction: record.limitOffsetFraction,
    statusEveryTicks: record.statusEveryTicks,
  }));

/**
 * Valid hash-spend entries: a non-targeted upgrade, a capped upgrade, and a
 * targeted upgrade (which the schema requires to carry `target`).
 */
const HASH_SPEND_ENTRIES = [
  { upgrade: "Sell for Money" },
  { upgrade: "Improve Studying", maxLevel: 3 },
  { upgrade: "Reduce Minimum Security", target: "n00dles" },
] as const;

const hacknetArb = fc.record({
  enabled: fc.boolean(),
  reserve: finiteDouble(0, 1e13),
  maxPaybackHours: finiteDouble(0.1, 168),
  maxSpendShare: finiteDouble(0, 1),
  maxBuysPerCycle: fc.integer({ min: 1, max: 1000 }),
  projectionDriftTolerance: finiteDouble(0, 0.5),
  hashSellThreshold: finiteDouble(0.1, 1),
  hashSpend: fc.array(fc.constantFrom(...HASH_SPEND_ENTRIES), { maxLength: 4 }),
});

const contractsArb = fc.record({
  enabled: fc.boolean(),
  scanIntervalMs: fc.integer({ min: 10_000, max: 600_000 }),
  minTriesRemaining: fc.integer({ min: 1, max: 10 }),
});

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
  stocks: stocksArb,
  hacknet: hacknetArb,
  contracts: contractsArb,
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
