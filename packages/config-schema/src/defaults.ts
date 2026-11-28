import type { Config } from "./types";

/**
 * Baseline configuration: the values behind the "balanced" preset. Presets
 * overlay their partial values over this object via `applyPreset`.
 */
export const DEFAULTS: Config = {
  preset: "balanced",
  spending: {
    homeRam: { cap: 5, baseRam: 4 },
    cloudServers: { cap: 3 },
    augmentations: { cap: 6 },
    reserve: 1000000000000,
  },
  targeting: {
    minMoneyRatio: 0.5,
    maxSecurityRatio: 0.7,
    scoreWeights: { money: 1.5, security: 0.8 },
  },
  batching: {
    batchType: "hack_grow_weaken",
    safetyMarginMs: 5000,
    maxBatches: 5,
    ratioTolerance: 0.05,
    stealLimit: 0.5,
  },
  factions: {
    priority: ["Daedalus", "Aevum", "Chongqing", "Sector-03", "Bachman Industries", "ECorp"],
    repTargets: {
      Daedalus: 10000000,
      Aevum: 8000000,
      Chongqing: 5000000,
      "Sector-03": 3000000,
      "Bachman Industries": 2000000,
      ECorp: 1000000,
    },
  },
  augmentations: {
    priority: ["The Red Pill", "Buffer Overflow", "Deep Dive", "Enhanced Processing"],
    keepReserve: 500000000000,
  },
  watchdog: {
    crashWindowMs: 300000,
    maxCrashes: 3,
    restartDelayMs: 2000,
  },
  logging: {
    level: "info",
    tprintDecisions: true,
    maxLines: 20000,
  },
  stocks: {
    enabled: true,
    access: {
      enabled: true,
      netWorthMultiple: 5,
      spendCap: 50_000_000_000,
    },
    entryThreshold: 0.1,
    minFraction: 0.02,
    maxFraction: 0.5,
    perPositionLossLimit: 0.1,
    portfolioLossLimit: 0.2,
    tuning: {
      enabled: true,
      minThreshold: 0.05,
      maxThreshold: 0.25,
      minFractionFloor: 0.01,
      minFractionCeiling: 0.1,
      ewmaAlpha: 0.2,
    },
    actEveryStockUpdates: 1,
    limitOffsetFraction: 0.002,
    statusEveryTicks: 1,
  },
  hacknet: {
    enabled: true,
    reserve: 10_000_000,
    maxPaybackHours: 4,
    maxSpendShare: 0.25,
    maxBuysPerCycle: 50,
    projectionDriftTolerance: 0.01,
    hashSellThreshold: 0.9,
    hashSpend: [{ upgrade: "Sell for Money" }],
  },
  contracts: {
    enabled: true,
    scanIntervalMs: 60_000,
    minTriesRemaining: 1,
  },
  sleeves: {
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
      gym: {
        enabled: true,
        location: "Powerhouse Gym",
        minCrimeSuccess: 0.5,
        maxStatLevel: 100,
      },
      travel: { enabled: true },
    },
    augs: { enabled: true },
    covenant: { enabled: true, buySleeves: true, memoryFloor: 10, memoryCap: 100 },
    bitnodeOverrides: {},
  },
};
