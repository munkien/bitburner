/**
 * In-game copy of the config types.
 *
 * The game resolves every import specifier, including `import type`, and cannot
 * resolve workspace package names. The suite therefore carries its own copy and
 * a test asserts it stays structurally identical to packages/config-schema.
 */

export type PresetName = "conservative" | "balanced" | "aggressive";
export type BatchType = "hack_grow_weaken";
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface ScoreWeights {
  readonly money: number;
  readonly security: number;
}

export interface HomeRamCap {
  readonly cap: number;
  /**
   * Home RAM at a fresh save (4 GB in the BN1 fixture). The number of RAM
   * upgrades is re-derived from `getServerMaxRam("home") / baseRam`, never from
   * a counter held in memory.
   */
  readonly baseRam: number;
}

export interface CloudServersCap {
  readonly cap: number;
}

export interface AugmentationCaps {
  readonly cap: number;
}

export interface Spending {
  readonly homeRam: HomeRamCap;
  readonly cloudServers: CloudServersCap;
  readonly augmentations: AugmentationCaps;
  readonly reserve: number;
}

export interface Targeting {
  readonly minMoneyRatio: number;
  readonly maxSecurityRatio: number;
  readonly scoreWeights: ScoreWeights;
}

export interface Batching {
  readonly batchType: BatchType;
  readonly safetyMarginMs: number;
  readonly maxBatches: number;
  /** Maximum relative thread-count error a launchable batch may have. */
  readonly ratioTolerance: number;
  /** Maximum share of a server's money one batch may steal. */
  readonly stealLimit: number;
}

export interface FactionPriorities {
  readonly priority: readonly string[];
  readonly repTargets: Record<string, number>;
}

export interface AugmentationPriority {
  readonly priority: readonly string[];
  readonly keepReserve: number;
}

export interface Watchdog {
  readonly crashWindowMs: number;
  readonly maxCrashes: number;
  readonly restartDelayMs: number;
}

export interface Logging {
  readonly level: LogLevel;
  readonly tprintDecisions: boolean;
  /** Maximum run-record lines before `/data/runs/current.txt` stops growing. */
  readonly maxLines: number;
}

export interface StockAccess {
  readonly enabled: boolean;
  /** Balance must be at least this multiple of a tier's cumulative cost. */
  readonly netWorthMultiple: number;
  /** Largest cumulative stock-access purchase the suite may make. */
  readonly spendCap: number;
}

export interface StockTuning {
  readonly enabled: boolean;
  /** Lower clamp for the tuned threshold; must stay below `entryThreshold`. */
  readonly minThreshold: number;
  /** Upper clamp for the tuned threshold; must stay above `entryThreshold`. */
  readonly maxThreshold: number;
  /** Lower clamp for the tuned `minFraction`; must not exceed `minFraction`. */
  readonly minFractionFloor: number;
  /** Upper clamp for the tuned `minFraction`; must be at least `minFraction`. */
  readonly minFractionCeiling: number;
  /** EWMA weight for the newest realized-edge sample. */
  readonly ewmaAlpha: number;
}

export interface Stocks {
  readonly enabled: boolean;
  readonly access: StockAccess;
  /** Default `|forecast - 0.5|` gate before tuning. */
  readonly entryThreshold: number;
  /** Smallest share of allocatable capital one position may target. */
  readonly minFraction: number;
  /** Largest share of allocatable capital one position may target. */
  readonly maxFraction: number;
  /** Fraction of a position's entry value that triggers a forced exit. */
  readonly perPositionLossLimit: number;
  /** Fraction of portfolio startValue that halts new entries. */
  readonly portfolioLossLimit: number;
  readonly tuning: StockTuning;
  /** Act at most once per this many market updates. */
  readonly actEveryStockUpdates: number;
  /** Maker offset from bid/ask for limit entries. */
  readonly limitOffsetFraction: number;
  /** Write the stocks summary into `/data/status.json` every N orchestrator ticks. */
  readonly statusEveryTicks: number;
}

/**
 * v3.0.1 `HashUpgradeEnum` members, as the script-visible strings the game's
 * enum helper accepts (schema.json carries the same list as an `enum`).
 */
export type HashUpgradeName =
  | "Sell for Money"
  | "Sell for Corporation Funds"
  | "Reduce Minimum Security"
  | "Increase Maximum Money"
  | "Improve Studying"
  | "Improve Gym Training"
  | "Exchange for Corporation Research"
  | "Exchange for Bladeburner Rank"
  | "Exchange for Bladeburner SP"
  | "Generate Coding Contract"
  | "Company Favor";

/** One ordered entry in the Hacknet hash-spend list. */
export interface HashSpendEntry {
  readonly upgrade: HashUpgradeName;
  /** Required for the three targeted upgrades; forbidden for every other name. */
  readonly target?: string;
  /** Stop buying this upgrade once its level reaches this cap. */
  readonly maxLevel?: number;
}

export interface Hacknet {
  readonly enabled: boolean;
  /** The only reserve binding Hacknet purchases (the global spending reserve is ignored). */
  readonly reserve: number;
  /** Highest accepted payback period; a candidate above it is ineligible. */
  readonly maxPaybackHours: number;
  /** Share of spare money (money - reserve) Hacknet may spend in one cycle. */
  readonly maxSpendShare: number;
  /** Hard ceiling on buy/upgrade write calls in one cycle. */
  readonly maxBuysPerCycle: number;
  /** Relative projection drift at which execution stops the cycle. */
  readonly projectionDriftTolerance: number;
  /** Sell hashes for money once hashes reach this share of capacity. */
  readonly hashSellThreshold: number;
  /** Ordered hash upgrades; strict priority, lower entries never jump the head. */
  readonly hashSpend: readonly HashSpendEntry[];
}

export interface Contracts {
  readonly enabled: boolean;
  /** Delay between contract scan cycles in the worker loop. */
  readonly scanIntervalMs: number;
  /** Skip a contract whose remaining tries fall below this floor. */
  readonly minTriesRemaining: number;
}

export interface Config {
  readonly preset: PresetName;
  readonly spending: Spending;
  readonly targeting: Targeting;
  readonly batching: Batching;
  readonly factions: FactionPriorities;
  readonly augmentations: AugmentationPriority;
  readonly watchdog: Watchdog;
  readonly logging: Logging;
  readonly stocks: Stocks;
  readonly hacknet: Hacknet;
  readonly contracts: Contracts;
}
