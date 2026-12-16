/**
 * Hacknet (A4) types and the transcribed v3.0.1 formula constants.
 *
 * `HacknetPort` is the only `ns.hacknet` surface the suite may use. It mirrors
 * the exact v3.0.1 names in
 * `docs/research/hacknet-and-contracts-api-v3.md`
 * § 3. Both the real game namespace and the deterministic fake satisfy it.
 *
 * `GAME_CONSTANTS` below is a transcription of the game's own rule table, not
 * a tunable. It is used for projection only; the first buy of each kind always
 * uses the live cost read from the namespace.
 *
 * Sources (pinned bitburner-src v3.0.1):
 * - `src/Hacknet/data/Constants.ts` — HacknetNodeConstants / HacknetServerConstants
 * - `src/Hacknet/formulas/HacknetNodes.ts` — node production and cost formulas
 * - `src/Hacknet/formulas/HacknetServers.ts` — server hash production and costs
 * - `src/Hacknet/HashUpgrade.ts` — hash-upgrade flat/levelled cost formula
 * - `src/Hacknet/data/HashUpgradesMetadata.tsx` — hash-upgrade cost/value table
 * - `src/Hacknet/Enums.ts` — HashUpgradeEnum names
 * - `src/Hacknet/HacknetServer.ts` — hashCapacity = 32 * 2^cache
 *
 * @c1-allow-thresholds — this file IS the cited game constants table; module
 * logic must read these names rather than repeat literals.
 */
import type { HashSpendEntry, HashUpgradeName } from "../config/types.ts";

export type { HashSpendEntry, HashUpgradeName };

/**
 * The script-visible v3.0.1 `HashUpgradeEnum` members, in source order
 * (`src/Hacknet/Enums.ts`). The config schema pins the same list as an enum.
 */
export const HASH_UPGRADE_NAMES = [
  "Sell for Money",
  "Sell for Corporation Funds",
  "Reduce Minimum Security",
  "Increase Maximum Money",
  "Improve Studying",
  "Improve Gym Training",
  "Exchange for Corporation Research",
  "Exchange for Bladeburner Rank",
  "Exchange for Bladeburner SP",
  "Generate Coding Contract",
  "Company Favor",
] as const satisfies readonly HashUpgradeName[];

/** The three upgrades whose effect requires a `target`. */
export const TARGETED_HASH_UPGRADES = [
  "Reduce Minimum Security",
  "Increase Maximum Money",
  "Company Favor",
] as const satisfies readonly HashUpgradeName[];

export interface HashUpgradeConstant {
  /** Present only for flat-cost upgrades; overrides `costPerLevel`. */
  readonly cost?: number;
  readonly costPerLevel: number;
  readonly value: number;
}

/**
 * v3.0.1 game formulas, transcribed with sources. See the file header for the
 * per-table citations.
 */
export const GAME_CONSTANTS = {
  /** `Hacknet/data/Constants.ts` → HacknetNodeConstants. */
  node: {
    moneyGainPerLevel: 1.5,
    baseCost: 1000,
    levelBaseCost: 500,
    ramBaseCost: 30e3,
    coreBaseCost: 500e3,
    purchaseNextMult: 1.85,
    upgradeLevelMult: 1.04,
    upgradeRamMult: 1.28,
    upgradeCoreMult: 1.48,
    maxLevel: 200,
    maxRam: 64,
    maxCores: 16,
  },
  /** `Hacknet/data/Constants.ts` → HacknetServerConstants. */
  server: {
    hashesPerLevel: 0.001,
    baseCost: 50e3,
    ramBaseCost: 200e3,
    coreBaseCost: 1e6,
    cacheBaseCost: 10e6,
    purchaseMult: 3.2,
    upgradeLevelMult: 1.1,
    upgradeRamMult: 1.4,
    upgradeCoreMult: 1.55,
    upgradeCacheMult: 1.85,
    /** `calculateLevelUpgradeCost`: 10 * BaseCost * sum(...). */
    levelBaseFactor: 10,
    maxServers: 20,
    maxLevel: 300,
    maxRam: 8192,
    maxCores: 128,
    maxCache: 15,
  },
  /** `Hacknet/formulas/HacknetNodes.ts` → calculateMoneyGainRate. */
  nodeProduction: {
    ramGainBase: 1.035,
    coreOffset: 5,
    coreDivisor: 6,
  },
  /** `Hacknet/formulas/HacknetServers.ts` → calculateHashGainRate. */
  serverProduction: {
    ramGainBase: 1.07,
    coreDivisor: 5,
  },
  /** `Hacknet/HashUpgrade.ts` → HashUpgrade.getCost collapsed sum factor. */
  hashCost: {
    collapsedSumFactor: 0.5,
  },
  /** `Hacknet/HacknetServer.ts` → updateHashCapacity: 32 * 2^cache. */
  hashCapacity: {
    base: 32,
    cacheFactor: 2,
  },
  /** `Hacknet/data/HashUpgradesMetadata.tsx` → Sell for Money value/rate. */
  hashMoney: {
    value: 1_000_000,
    /** Hashes charged per Sell for Money purchase (flat cost). */
    sellCost: 4,
    /** $ per hash at the Sell-for-Money rate: 1_000_000 / 4. */
    valuePerHash: 250_000,
  },
  /** Non-game unit conversion used by the payback rule (seconds in an hour). */
  secondsPerHour: 3600,
  /** `Hacknet/HacknetNode.ts` / `HacknetServer.ts` → upgradeRam: each RAM level doubles RAM. */
  ramUpgradeFactor: 2,
  /**
   * `HashUpgradesMetadata.tsx` cost/value table. `cost` is only present for
   * Sell for Money (4 hashes per purchase); every other entry is levelled.
   */
  hashUpgrades: {
    "Sell for Money": { cost: 4, costPerLevel: 4, value: 1_000_000 },
    "Sell for Corporation Funds": { costPerLevel: 100, value: 1_000_000_000 },
    "Reduce Minimum Security": { costPerLevel: 50, value: 0.98 },
    "Increase Maximum Money": { costPerLevel: 50, value: 1.02 },
    "Improve Studying": { costPerLevel: 50, value: 20 },
    "Improve Gym Training": { costPerLevel: 50, value: 20 },
    "Exchange for Corporation Research": { costPerLevel: 200, value: 1000 },
    "Exchange for Bladeburner Rank": { costPerLevel: 250, value: 100 },
    "Exchange for Bladeburner SP": { costPerLevel: 250, value: 10 },
    "Generate Coding Contract": { costPerLevel: 25, value: 1 },
    "Company Favor": { costPerLevel: 200, value: 5 },
  } as const satisfies Record<HashUpgradeName, HashUpgradeConstant>,
} as const;

/** One owned node/server, as `getNodeStats` reports it (v3.0.1 `NodeStats`). */
export interface HacknetNodeStats {
  readonly name: string;
  readonly level: number;
  /** Node mode: RAM; server mode: max RAM. */
  readonly ram: number;
  readonly cores: number;
  /** Node mode: money/s; server mode: hashes/s. */
  readonly production: number;
  readonly timeOnline: number;
  readonly totalProduction: number;
  /** Server mode only. */
  readonly cache?: number;
  /** Server mode only: the node's own hash capacity. */
  readonly hashCapacity?: number;
  /** Server mode only: RAM currently used by scripts. */
  readonly ramUsed?: number;
}

/** The four live upgrade costs for one node. */
export interface HacknetNodeCosts {
  readonly level: number;
  readonly ram: number;
  readonly core: number;
  /** Server mode only; absent in node mode. */
  readonly cache?: number;
}

/** One owned node plus its live upgrade costs, as observed this tick. */
export interface HacknetNodeObservation extends HacknetNodeStats {
  readonly index: number;
  readonly costs: HacknetNodeCosts;
}

/** The tick-local Hacknet view produced by `observeHacknet`. */
export interface HacknetObservation {
  readonly mode: "nodes" | "servers";
  readonly count: number;
  /** `Infinity` in node mode; 20 in server mode (`maxNumNodes`). */
  readonly max: number;
  readonly nodes: readonly HacknetNodeObservation[];
  readonly purchaseCost: number;
  readonly hashes: number;
  readonly hashCapacity: number;
  /** Only names that have a non-zero level, so node mode stays empty. */
  readonly hashUpgradeLevels: Readonly<Partial<Record<HashUpgradeName, number>>>;
  /**
   * Live `hashCost(upgrade, 1)` for "Sell for Money" and every upgrade the
   * config's `hashSpend` list names (including conditional entries, so a
   * branch switch never lacks a cost read). Empty in node mode (spec § 14.3).
   */
  readonly hashCosts?: Readonly<Partial<Record<HashUpgradeName, number>>>;
  /** `getPlayer().mults.hacknet_node_money`, or 1 when unavailable. */
  readonly moneyMultiplier: number;
  /** Present only when the namespace could not be read (Iron Law 8). */
  readonly unavailable?: string;
}

export type HacknetUpgradeKind = "level" | "ram" | "core" | "cache" | "node";

/** One buy candidate before selection. */
export interface HacknetCandidate {
  readonly kind: HacknetUpgradeKind;
  /** Node index; for a new node, the index it will receive (the current count). */
  readonly node: number;
  readonly cost: number;
  readonly gainPerSec: number;
  readonly paybackHours: number;
  /** True when the cost came from the formula projection, not a live read. */
  readonly projected: boolean;
  /** Set on a new-node estimate made from the observed multiplier. */
  readonly estimated?: boolean;
}

/** A selected buy, ready for execution. */
export interface HacknetAction {
  readonly kind: HacknetUpgradeKind;
  readonly node: number;
  readonly cost: number;
  readonly paybackHours: number;
  readonly projected: boolean;
  /** Money/s the buy is expected to add (hashes valued at the Sell-for-Money rate). */
  readonly gainPerSec?: number;
  /** Set when the gain is an estimate (new node with zero owned nodes, spec § 7.1). */
  readonly estimated?: boolean;
}

/** A hash purchase decision (`overflow` runs even while buys are paused). */
export interface HacknetHashSpend {
  readonly source: "overflow" | "list";
  readonly upgrade: HashUpgradeName;
  readonly target?: string;
  readonly count: number;
}

/** One resolved hash-list entry (conditions applied, dynamic target resolved). */
export interface HacknetHashListEntry {
  readonly upgrade: HashUpgradeName;
  /** Resolved target for a targeted upgrade; omitted for untargeted ones. */
  readonly target?: string;
  /** Stop buying this entry once its level reaches this cap. */
  readonly maxLevel?: number;
}

export interface HacknetDecision {
  readonly actions: readonly HacknetAction[];
  readonly hashSpends: readonly HacknetHashSpend[];
  /**
   * The resolved ordered hash-spend list (conditions applied, dynamic target
   * resolved) that execution may use to continue with lower-priority entries
   * after a refused spend. Absent in node mode or when every entry was filtered
   * out. Still capped by `hacknet.maxBuysPerCycle` during execution.
   */
  readonly hashList?: readonly HacknetHashListEntry[];
  /** The one-line C3 rule/threshold summary for this evaluation. */
  readonly reason: string;
  /** Why the buy loop stopped (cap, reserve, no eligible candidate, pause). */
  readonly stopReason: string;
  /** Hash conditions the overflow guard cannot cure; each prints as `hacknet: hashes: …`. */
  readonly hashWarnings?: readonly string[];
  /**
   * The cycle budget the buys were selected under: start money, the Hacknet
   * reserve and the cap `maxSpendShare × (money − reserve)`. Absent when buys
   * were not evaluated (unavailable, paused, at or below the reserve).
   */
  readonly budget?: {
    readonly money: number;
    readonly reserve: number;
    readonly cap: number;
  };
}

/** The forward-feed summary written into `/data/status.json` (spec § 7.7). */
export interface HacknetStatus {
  readonly mode: "nodes" | "servers";
  readonly count: number;
  readonly max: number;
  readonly productionPerSec: number;
  readonly hashes: number;
  readonly hashCapacity: number;
  readonly lastReason: string;
  readonly boughtThisTick: number;
}

/** `HacknetStatus` as written to JSON: node mode's Infinity becomes `null`. */
export type HacknetStatusRecord = Omit<HacknetStatus, "max"> & { readonly max: number | null };

/**
 * The exact v3.0.1 `ns.hacknet` subset this suite may call (spec § 3, research
 * note § Hacknet). Unknown names are deliberately absent: the real namespace
 * has more members, and reaching one would add RAM the suite does not budget.
 */
export interface HacknetPort {
  numNodes(): number;
  maxNumNodes(): number;
  getPurchaseNodeCost(): number;
  purchaseNode(): number;
  getNodeStats(i: number): HacknetNodeStats;
  getLevelUpgradeCost(i: number, n?: number): number;
  getRamUpgradeCost(i: number, n?: number): number;
  getCoreUpgradeCost(i: number, n?: number): number;
  getCacheUpgradeCost(i: number, n?: number): number;
  upgradeLevel(i: number, n?: number): boolean;
  upgradeRam(i: number, n?: number): boolean;
  upgradeCore(i: number, n?: number): boolean;
  upgradeCache(i: number, n?: number): boolean;
  numHashes(): number;
  hashCapacity(): number;
  hashCost(upgrade: HashUpgradeName, count?: number): number;
  spendHashes(upgrade: HashUpgradeName, target?: string, count?: number): boolean;
  getHashUpgradeLevel(upgrade: HashUpgradeName): number;
}
