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

export type FactionRepMode = "work" | "auto" | "donation";

export interface FactionRepPolicyOverride {
  readonly mode?: FactionRepMode;
  readonly donationMinRep?: number;
  readonly donationMaxCostRatio?: number;
  readonly donationRetryCooldownMs?: number;
}

export interface FactionReputationPolicy {
  readonly mode: FactionRepMode;
  readonly donationMinRep: number;
  readonly donationMaxCostRatio: number;
  /** Fallback cooldown before retrying a state-dependent refusal whose state is unchanged. */
  readonly donationRetryCooldownMs: number;
  /** Keyed "1".."15"; replaced wholesale on merge. */
  readonly bitnodeOverrides: Readonly<Record<string, FactionRepPolicyOverride>>;
}

export interface FactionPriorities {
  readonly priority: readonly string[];
  readonly repTargets: Record<string, number>;
  readonly reputationPolicy: FactionReputationPolicy;
}

export interface AugmentationOverride {
  readonly priority?: readonly string[];
  readonly minInstallCount?: number;
}

export interface AugmentationPriority {
  readonly priority: readonly string[];
  readonly keepReserve: number;
  readonly minInstallCount: number;
  /** Keyed "1".."15"; replaced wholesale on merge. */
  readonly bitnodeOverrides: Readonly<Record<string, AugmentationOverride>>;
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

export type HashSpendCondition = "bladeburnerActive" | "bladeburnerInactive";
export type HashSpendTargetSource = "currentTarget";

/** One ordered entry in the Hacknet hash-spend list. */
export interface HashSpendEntry {
  readonly upgrade: HashUpgradeName;
  /**
   * Required for the three targeted upgrades unless `targetFrom` is used;
   * forbidden for every other name.
   */
  readonly target?: string;
  /**
   * Resolve a targeted upgrade from the current economy target each tick
   * instead of a fixed hostname. Mutually exclusive with `target`.
   */
  readonly targetFrom?: HashSpendTargetSource;
  /** Stop buying this upgrade once its level reaches this cap. */
  readonly maxLevel?: number;
  /**
   * Optional campaign condition. `bladeburnerActive` only runs while the
   * Bladeburner worker reports a running division session; `bladeburnerInactive`
   * runs otherwise. Unset entries always apply.
   */
  readonly when?: HashSpendCondition;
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
  /**
   * Maximum age of the `/data/status.json` main signal before Hacknet ignores
   * its `economyTarget` and `bladeburnerActive` fields (stale/missing signal
   * falls back to no target and inactive Bladeburner).
   */
  readonly signalMaxAgeMs: number;
  /** Ordered hash upgrades; strict priority, lower entries never jump the head for affordability. */
  readonly hashSpend: readonly HashSpendEntry[];
}

export interface Contracts {
  readonly enabled: boolean;
  /** Delay between contract scan cycles in the worker loop. */
  readonly scanIntervalMs: number;
  /** Skip a contract whose remaining tries fall below this floor. */
  readonly minTriesRemaining: number;
}

export interface Backdoor {
  readonly enabled: boolean;
  /** Delay between backdoor scan cycles in the worker loop. */
  readonly scanIntervalMs: number;
}

/** The three ranked sleeve phases (spec § 5.1 `sleeves.phases.order`). */
export type SleevePhaseName = "faction" | "bladeburner" | "crime";

/** v3.0.1 gym `LocationName` values (`Locations/Enums.ts:6,13,32,36,54`). */
export type GymName =
  | "Crush Fitness Gym"
  | "Snap Fitness Gym"
  | "Iron Gym"
  | "Powerhouse Gym"
  | "Millenium Fitness Gym";

export interface SleevesSyncPhase {
  readonly enabled: boolean;
  /** Synchronize until sync reaches this value before any ranked phase. */
  readonly target: number;
}

export interface SleevesFactionPhase {
  readonly enabled: boolean;
  /** Total faction slots (the game allows one sleeve per faction). */
  readonly maxSleeves: number;
  /** Sleeves allowed on the faction the suite has the player on (0 or 1). */
  readonly maxSleevesOnPlayerFaction: number;
}

export interface SleevesBladeburnerPhase {
  readonly enabled: boolean;
  readonly maxSleeves: number;
  readonly maxInfiltrators: number;
  /** Start infiltrating when the lowest contract count drops below this. */
  readonly contractsLowThreshold: number;
  /** Stop infiltrating once the lowest contract count reaches this; ≥ the low threshold. */
  readonly contractsRecoveredThreshold: number;
}

export interface SleevesCrimePhase {
  /** Karma target (≤ 0); `null` turns the karma objective off. */
  readonly karmaGoal: number | null;
}

export interface SleevesGymPhase {
  readonly enabled: boolean;
  readonly location: GymName;
  /** Train while the chosen crime's success chance is below this. */
  readonly minCrimeSuccess: number;
  /** Never train a stat at or above this level. */
  readonly maxStatLevel: number;
}

export interface SleevesTravelPhase {
  readonly enabled: boolean;
}

export interface SleevesPhases {
  /** Ranked phase order after recovery and sync; replaced wholesale on merge. */
  readonly order: readonly SleevePhaseName[];
  /** Sleeves with shock above this recover first. */
  readonly shockThreshold: number;
  readonly sync: SleevesSyncPhase;
  readonly faction: SleevesFactionPhase;
  readonly bladeburner: SleevesBladeburnerPhase;
  readonly crime: SleevesCrimePhase;
  readonly gym: SleevesGymPhase;
  readonly travel: SleevesTravelPhase;
}

export interface SleevesAugs {
  readonly enabled: boolean;
}

export interface SleevesCovenant {
  readonly enabled: boolean;
  readonly buySleeves: boolean;
  /** Owned sleeves below this memory get memory before any new sleeve; ≤ `memoryCap`. */
  readonly memoryFloor: number;
  /** Memory is never upgraded at or above this. */
  readonly memoryCap: number;
}

/** The overridable subset of `sleeves.phases` (every key optional, same bounds). */
export interface SleevesPhasesOverride {
  readonly order?: readonly SleevePhaseName[];
  readonly shockThreshold?: number;
  readonly sync?: Partial<SleevesSyncPhase>;
  readonly faction?: Partial<SleevesFactionPhase>;
  readonly bladeburner?: Partial<SleevesBladeburnerPhase>;
  readonly crime?: Partial<SleevesCrimePhase>;
  readonly gym?: Partial<SleevesGymPhase>;
  readonly travel?: Partial<SleevesTravelPhase>;
}

/**
 * A per-BitNode override (spec § 5.2). Cadence, window, coordination keys and
 * `maxBuysPerCycle` are deliberately not overridable.
 */
export interface SleevesOverride {
  readonly enabled?: boolean;
  readonly reserve?: number;
  readonly maxSpendShare?: number;
  readonly phases?: SleevesPhasesOverride;
  readonly augs?: Partial<SleevesAugs>;
  readonly covenant?: Partial<SleevesCovenant>;
}

export interface Sleeves {
  readonly enabled: boolean;
  /** Seconds between worker evaluations. */
  readonly evalIntervalSec: number;
  /** How long a hand-set sleeve is left alone; 0 disables manual respect. */
  readonly manualWindowSec: number;
  /** Coordination older than this pauses spending. */
  readonly coordinationMaxAgeSec: number;
  /** The only reserve binding sleeve spending. */
  readonly reserve: number;
  /** Share of spare money (money - reserve) sleeves may spend in one evaluation. */
  readonly maxSpendShare: number;
  /** Hard ceiling on purchases in one evaluation. */
  readonly maxBuysPerCycle: number;
  readonly phases: SleevesPhases;
  readonly augs: SleevesAugs;
  readonly covenant: SleevesCovenant;
  /** Keyed "1".."15"; replaced wholesale on merge. */
  readonly bitnodeOverrides: Readonly<Record<string, SleevesOverride>>;
}

export type GangAggressiveness = "conservative" | "balanced" | "aggressive";

export interface Gang {
  readonly enabled: boolean;
  /** Seconds between worker evaluations. */
  readonly evalIntervalSec: number;
  /** The only reserve binding gang equipment spending. */
  readonly reserve: number;
  /** Share of spare money (money - reserve) gang may spend in one evaluation. */
  readonly maxSpendShare: number;
  /** Hard ceiling on equipment purchases in one evaluation. */
  readonly maxBuysPerCycle: number;
  /** Task-selection and territory-warfare posture. */
  readonly aggressiveness: GangAggressiveness;
  /** Maximum gang size; capped by the game at 12. */
  readonly maxMembers: number;
  /** Territory share the strategy tries to reach (0..1). */
  readonly territoryTarget: number;
  /** Buy gang-member equipment and augmentations inside the budget. */
  readonly equipmentEnabled: boolean;
  /** Ascend members whose best multiplier gain meets the threshold. */
  readonly ascendEnabled: boolean;
  /** Minimum best stat multiplier gain (new/old) required to ascend. */
  readonly ascendMinGain: number;
  /** Ascension may spend at most this share of the gang's current respect. */
  readonly ascendMaxRespectShare: number;
}

export type CorpIndustryName =
  | "Water Utilities"
  | "Agriculture"
  | "Fishing"
  | "Mining"
  | "Refinery"
  | "Restaurant"
  | "Tobacco"
  | "Chemical"
  | "Pharmaceutical"
  | "Computer Hardware"
  | "Robotics"
  | "Software"
  | "Healthcare"
  | "Real Estate";

export type CorpCityName =
  | "Aevum"
  | "Chongqing"
  | "Sector-12"
  | "New Tokyo"
  | "Ishima"
  | "Volhaven";

export interface Corporation {
  readonly enabled: boolean;
  /** Seconds between corporation worker evaluations. */
  readonly evalIntervalSec: number;
  /** Create a corporation when the player has none. */
  readonly autoCreate: boolean;
  readonly name: string;
  readonly divisionName: string;
  readonly industry: CorpIndustryName;
  readonly city: CorpCityName;
  /** Pay the $150b self-fund cost (false is only legal in BitNode 3). */
  readonly selfFund: boolean;
  /** Reserve kept in the player's wallet when creating the corporation. */
  readonly playerReserve: number;
  /** Reserve kept in corporation funds when spending. */
  readonly reserve: number;
  /** Share of spare corporation funds spendable per evaluation. */
  readonly maxSpendShare: number;
  /** Hard ceiling on fund-spending purchases per evaluation. */
  readonly maxBuysPerCycle: number;
  /** Accept investment offers up to this round (0..4). */
  readonly fundingRounds: number;
  readonly officeSizeTarget: number;
  readonly maxEmployees: number;
  /** Target stored quantity of each required input material. */
  readonly materialStockTarget: number;
}

export type BladeburnerRecoveryAction =
  | "Field Analysis"
  | "Hyperbolic Regeneration Chamber"
  | "Training"
  | "Diplomacy";

export type BladeburnerCityPolicy = "stay" | "highestPopulation" | "lowestChaos";

export type BladeburnerActionType =
  | "General"
  | "Contracts"
  | "Operations"
  | "Black Operations";

export type BladeburnerSkillName =
  | "Blade's Intuition"
  | "Cloak"
  | "Short-Circuit"
  | "Digital Observer"
  | "Tracer"
  | "Overclock"
  | "Reaper"
  | "Evasive System"
  | "Datamancer"
  | "Cyber's Edge"
  | "Hands of Midas"
  | "Hyperdrive";

export interface Bladeburner {
  readonly enabled: boolean;
  readonly evalIntervalSec: number;
  /** Join the Bladeburner division automatically when eligible. */
  readonly autoJoin: boolean;
  /** Switch to the recovery action below this stamina percentage. */
  readonly staminaLowPercent: number;
  /** Resume ranked actions once stamina reaches this percentage. */
  readonly staminaHighPercent: number;
  readonly recoveryAction: BladeburnerRecoveryAction;
  /** Minimum average estimated success chance for a ranked action. */
  readonly minSuccessChance: number;
  readonly allowContracts: boolean;
  readonly allowOperations: boolean;
  readonly allowBlackOps: boolean;
  /** Enable autolevel on ranked levelable actions. */
  readonly autoLevel: boolean;
  /** Desired team size for Operations/BlackOps, clamped to available team. */
  readonly operationTeamSize: number;
  readonly upgradeSkills: boolean;
  readonly skillPriority: readonly BladeburnerSkillName[];
  /** City selection policy; non-stay policies switch to the best eligible city. */
  readonly cityPolicy: BladeburnerCityPolicy;
  /** Minimum estimated city population required to stay or move there. */
  readonly minCityPopulation: number;
  /** Maximum city chaos allowed for a city to be eligible as the target. */
  readonly maxCityChaos: number;
  /** Minimum Synthoid communities required for a city to be eligible. */
  readonly minCityCommunities: number;
  /** Switch to Diplomacy while current city chaos is above this threshold. */
  readonly chaosReductionThreshold: number;
  /** Resume ranked actions once current city chaos is at or below this target. */
  readonly chaosReductionTarget: number;
  /** Start Hyperbolic Regeneration Chamber recovery below this HP percentage. */
  readonly hpLowPercent: number;
  /** Resume ranked actions once HP reaches this percentage while recovering. */
  readonly hpHighPercent: number;
  /** Minimum HP percentage that must remain after a worst-case failed action. */
  readonly hpSafetyPercent: number;
}

export interface Crime {
  readonly enabled: boolean;
  /** Player kill count target; Homicide is committed until this many kills. */
  readonly targetKills: number;
  /** Maximum age of the orchestrator's status crime signal before Bladeburner ignores it. */
  readonly signalMaxAgeMs: number;
}

export interface Campaign {
  /** Ordered BitNode sequence; default is BitNodes 1-12. */
  readonly sequence: readonly number[];
  /** Open the next node in the ledger when one completes. */
  readonly autoAdvance: boolean;
}

export interface Fresh {
  /** Idle sleep delay in ms for the 4 GB economy-only fresh-save worker. */
  readonly idleDelayMs: number;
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
  readonly backdoor: Backdoor;
  readonly crime: Crime;
  readonly sleeves: Sleeves;
  readonly gang: Gang;
  readonly corporation: Corporation;
  readonly bladeburner: Bladeburner;
  readonly campaign: Campaign;
  readonly fresh: Fresh;
}
