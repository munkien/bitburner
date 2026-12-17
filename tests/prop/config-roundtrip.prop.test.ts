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
  { upgrade: "Increase Maximum Money", targetFrom: "currentTarget", when: "bladeburnerInactive" },
  { upgrade: "Exchange for Bladeburner Rank", when: "bladeburnerActive" },
] as const;

const hacknetArb = fc.record({
  enabled: fc.boolean(),
  reserve: finiteDouble(0, 1e13),
  maxPaybackHours: finiteDouble(0.1, 168),
  maxSpendShare: finiteDouble(0, 1),
  maxBuysPerCycle: fc.integer({ min: 1, max: 1000 }),
  projectionDriftTolerance: finiteDouble(0, 0.5),
  hashSellThreshold: finiteDouble(0.1, 1),
  signalMaxAgeMs: fc.integer({ min: 1000, max: 60_000 }),
  hashSpend: fc.array(fc.constantFrom(...HASH_SPEND_ENTRIES), { maxLength: 4 }),
});

const contractsArb = fc.record({
  enabled: fc.boolean(),
  scanIntervalMs: fc.integer({ min: 10_000, max: 600_000 }),
  minTriesRemaining: fc.integer({ min: 1, max: 10 }),
});

const crimeArb = fc.record({
  enabled: fc.boolean(),
  targetKills: fc.integer({ min: 0, max: 100 }),
  signalMaxAgeMs: finiteDouble(0, 600_000),
});

const GYMS = [
  "Crush Fitness Gym",
  "Snap Fitness Gym",
  "Iron Gym",
  "Powerhouse Gym",
  "Millenium Fitness Gym",
] as const;

/** A non-empty, duplicate-free phase order. */
const phaseOrderArb = fc
  .shuffledSubarray(["faction", "bladeburner", "crime"] as const, { minLength: 1 })
  .map((order) => [...order]);

/**
 * A structurally valid sleeves block. The cross-field pairs are generated as a
 * low value plus a non-negative gap so `validateConfig` accepts them, and every
 * generated override stays inside the per-key bounds.
 */
const sleevesArb = fc
  .record({
    enabled: fc.boolean(),
    evalIntervalSec: fc.integer({ min: 10, max: 3600 }),
    manualWindowSec: fc.integer({ min: 0, max: 86400 }),
    coordinationMaxAgeSec: fc.integer({ min: 5, max: 3600 }),
    reserve: finiteDouble(0, 1e13),
    maxSpendShare: finiteDouble(0, 1),
    maxBuysPerCycle: fc.integer({ min: 1, max: 100 }),
    order: phaseOrderArb,
    shockThreshold: finiteDouble(0, 100),
    syncEnabled: fc.boolean(),
    syncTarget: finiteDouble(1, 100),
    factionMaxSleeves: fc.integer({ min: 0, max: 8 }),
    maxSleevesOnPlayerFaction: fc.integer({ min: 0, max: 1 }),
    bbMaxSleeves: fc.integer({ min: 0, max: 8 }),
    maxInfiltrators: fc.integer({ min: 0, max: 8 }),
    contractsLow: finiteDouble(0, 100),
    contractsGap: finiteDouble(0, 100),
    karmaGoal: fc.option(finiteDouble(-1e6, 0), { nil: null }),
    gym: fc.constantFrom(...GYMS),
    minCrimeSuccess: finiteDouble(0, 1),
    maxStatLevel: fc.integer({ min: 1, max: 10000 }),
    memoryFloor: fc.integer({ min: 1, max: 100 }),
    memoryGap: fc.integer({ min: 0, max: 99 }),
    overrides: fc.dictionary(
      fc.integer({ min: 1, max: 15 }).map(String),
      fc.record(
        {
          enabled: fc.boolean(),
          reserve: finiteDouble(0, 1e13),
          maxSpendShare: finiteDouble(0, 1),
          phases: fc.record(
            {
              order: phaseOrderArb,
              crime: fc.record({ karmaGoal: fc.option(finiteDouble(-1e6, 0), { nil: null }) }),
              gym: fc.record({ minCrimeSuccess: finiteDouble(0, 1) }, { requiredKeys: [] }),
            },
            { requiredKeys: [] },
          ),
          augs: fc.record({ enabled: fc.boolean() }),
        },
        { requiredKeys: [] },
      ),
      { maxKeys: 3 },
    ),
  })
  .map((r) => ({
    enabled: r.enabled,
    evalIntervalSec: r.evalIntervalSec,
    manualWindowSec: r.manualWindowSec,
    coordinationMaxAgeSec: r.coordinationMaxAgeSec,
    reserve: r.reserve,
    maxSpendShare: r.maxSpendShare,
    maxBuysPerCycle: r.maxBuysPerCycle,
    phases: {
      order: r.order,
      shockThreshold: r.shockThreshold,
      sync: { enabled: r.syncEnabled, target: r.syncTarget },
      faction: {
        enabled: r.enabled,
        maxSleeves: r.factionMaxSleeves,
        maxSleevesOnPlayerFaction: r.maxSleevesOnPlayerFaction,
      },
      bladeburner: {
        enabled: r.enabled,
        maxSleeves: r.bbMaxSleeves,
        maxInfiltrators: r.maxInfiltrators,
        contractsLowThreshold: r.contractsLow,
        contractsRecoveredThreshold: r.contractsLow + r.contractsGap,
      },
      crime: { karmaGoal: r.karmaGoal },
      gym: {
        enabled: r.enabled,
        location: r.gym,
        minCrimeSuccess: r.minCrimeSuccess,
        maxStatLevel: r.maxStatLevel,
      },
      travel: { enabled: r.syncEnabled },
    },
    augs: { enabled: r.enabled },
    covenant: {
      enabled: r.enabled,
      buySleeves: r.syncEnabled,
      memoryFloor: r.memoryFloor,
      memoryCap: Math.min(100, r.memoryFloor + r.memoryGap),
    },
    bitnodeOverrides: r.overrides,
  }));

const gangArb = fc.record({
  enabled: fc.boolean(),
  evalIntervalSec: fc.integer({ min: 10, max: 3600 }),
  reserve: finiteDouble(0, 1e13),
  maxSpendShare: finiteDouble(0, 1),
  maxBuysPerCycle: fc.integer({ min: 1, max: 100 }),
  aggressiveness: fc.constantFrom("conservative", "balanced", "aggressive"),
  maxMembers: fc.integer({ min: 1, max: 12 }),
  territoryTarget: finiteDouble(0, 1),
  equipmentEnabled: fc.boolean(),
  ascendEnabled: fc.boolean(),
  ascendMinGain: finiteDouble(1, 100),
  ascendMaxRespectShare: finiteDouble(0, 1),
});

const corporationArb = fc.record({
  enabled: fc.boolean(),
  evalIntervalSec: fc.integer({ min: 10, max: 3600 }),
  autoCreate: fc.boolean(),
  name: fc.string({ minLength: 1, maxLength: 12 }),
  divisionName: fc.string({ minLength: 1, maxLength: 12 }),
  industry: fc.constantFrom(
    "Water Utilities",
    "Agriculture",
    "Fishing",
    "Mining",
    "Refinery",
    "Restaurant",
    "Tobacco",
    "Chemical",
    "Pharmaceutical",
    "Computer Hardware",
    "Robotics",
    "Software",
    "Healthcare",
    "Real Estate",
  ),
  city: fc.constantFrom("Aevum", "Chongqing", "Sector-12", "New Tokyo", "Ishima", "Volhaven"),
  selfFund: fc.boolean(),
  playerReserve: finiteDouble(0, 1e13),
  reserve: finiteDouble(0, 1e13),
  maxSpendShare: finiteDouble(0, 1),
  maxBuysPerCycle: fc.integer({ min: 1, max: 100 }),
  fundingRounds: fc.integer({ min: 0, max: 4 }),
  officeSizeTarget: fc.integer({ min: 3, max: 100 }),
  maxEmployees: fc.integer({ min: 0, max: 100 }),
  materialStockTarget: finiteDouble(0, 1e6),
});

const bladeburnerArb = fc.record({
  enabled: fc.boolean(),
  evalIntervalSec: fc.integer({ min: 1, max: 3600 }),
  autoJoin: fc.boolean(),
  staminaLowPercent: finiteDouble(0, 50),
  staminaGap: finiteDouble(0, 50),
  recoveryAction: fc.constantFrom(
    "Field Analysis",
    "Hyperbolic Regeneration Chamber",
    "Training",
    "Diplomacy",
  ),
  minSuccessChance: finiteDouble(0, 1),
  allowContracts: fc.boolean(),
  allowOperations: fc.boolean(),
  allowBlackOps: fc.boolean(),
  autoLevel: fc.boolean(),
  operationTeamSize: fc.integer({ min: 0, max: 100 }),
  upgradeSkills: fc.boolean(),
  skillPriority: fc.array(fc.constantFrom(...["Blade's Intuition","Cloak","Short-Circuit","Digital Observer","Tracer","Overclock","Reaper","Evasive System","Datamancer","Cyber's Edge","Hands of Midas","Hyperdrive"]), { maxLength: 4 }),
  cityPolicy: fc.constantFrom("stay", "highestPopulation", "lowestChaos"),
  minCityPopulation: finiteDouble(0, 1e12),
  maxCityChaos: finiteDouble(0, 1000),
  minCityCommunities: fc.integer({ min: 0, max: 1000 }),
  chaosReductionTarget: finiteDouble(0, 500),
  chaosGap: finiteDouble(0, 500),
  hpLowPercent: finiteDouble(0, 50),
  hpGap: finiteDouble(0, 50),
  hpSafetyPercent: finiteDouble(0, 100),
}).map(({ staminaGap, chaosGap, hpGap, ...r }) => ({
  ...r,
  staminaHighPercent: Math.min(100, r.staminaLowPercent + staminaGap),
  chaosReductionThreshold: Math.min(1000, r.chaosReductionTarget + chaosGap),
  hpHighPercent: Math.min(100, r.hpLowPercent + hpGap),
}));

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
    reputationPolicy: fc.record({
      mode: fc.constantFrom("work", "auto", "donation"),
      donationMinRep: finiteDouble(0, 1e9),
      donationMaxCostRatio: finiteDouble(0, 1),
      donationRetryCooldownMs: finiteDouble(0, 600000),
      bitnodeOverrides: fc.dictionary(
        fc.integer({ min: 1, max: 15 }).map(String),
        fc.record(
          {
            mode: fc.constantFrom("work", "auto", "donation"),
            donationMinRep: finiteDouble(0, 1e9),
            donationMaxCostRatio: finiteDouble(0, 1),
            donationRetryCooldownMs: finiteDouble(0, 600000),
          },
          { requiredKeys: [] },
        ),
        { maxKeys: 2 },
      ),
    }),
  }),
  augmentations: fc.record({
    priority: fc.array(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 8 }),
    keepReserve: finiteDouble(0, 1e13),
    minInstallCount: fc.integer({ min: 1, max: 100 }),
    bitnodeOverrides: fc.dictionary(
      fc.integer({ min: 1, max: 15 }).map(String),
      fc.record(
        {
          priority: fc.array(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 8 }),
          minInstallCount: fc.integer({ min: 1, max: 100 }),
        },
        { requiredKeys: [] },
      ),
      { maxKeys: 2 },
    ),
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
  backdoor: fc.record({
    enabled: fc.boolean(),
    scanIntervalMs: fc.integer({ min: 10000, max: 600000 }),
  }),
  crime: crimeArb,
  sleeves: sleevesArb,
  gang: gangArb,
  corporation: corporationArb,
  bladeburner: bladeburnerArb,
  campaign: fc.record({
    sequence: fc.constant([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
    autoAdvance: fc.boolean(),
  }),
  fresh: fc.record({ idleDelayMs: fc.integer({ min: 0, max: 60_000 }) }),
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
    const balanced = applyPreset(DEFAULTS, "balanced");
    const aggressive = applyPreset(DEFAULTS, "aggressive");
    expect(aggressive.spending.homeRam.cap).toBeGreaterThanOrEqual(
      conservative.spending.homeRam.cap,
    );
    expect(aggressive.spending.cloudServers.cap).toBeGreaterThanOrEqual(
      conservative.spending.cloudServers.cap,
    );
    expect(aggressive.spending.cloudServers.cap).toBeGreaterThanOrEqual(
      balanced.spending.cloudServers.cap,
    );
    expect(aggressive.spending.augmentations.cap).toBeGreaterThanOrEqual(
      conservative.spending.augmentations.cap,
    );
  });
});
