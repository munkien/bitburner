/**
 * Sleeves (A8) types and the transcribed v3.0.1 game-rule constants.
 *
 * `SleevePort` is the only `ns.sleeve` surface the suite may use; it is the
 * exact v3.0.1 subset in spec § 3.1. `SleeveWorkerPort` is the whole surface
 * of `sleeves/worker.ts`. Both the real game `NS` and the deterministic fake
 * satisfy them structurally. `main.ts` may import this file for types only.
 *
 * `GAME_CONSTANTS` is a transcription of the game's own rule tables, not a
 * tunable. Every entry names its source line in the pinned v3.0.1 tree
 * (`/home/munkien/.local/share/bitburner-src-3.0.1/src`). The research note
 * `.tenet/runs/2026-11-28-sleeves/research/sleeve-api-v3.0.1.md` carries the
 * derivations.
 *
 * @c1-allow-thresholds — this file IS the cited game constants table; module
 * logic must read these names rather than repeat literals.
 */
import type { GymName, SleevePhaseName, Sleeves } from "../config/types.ts";
import type { ResetInfoView } from "../orchestrator/ns.ts";

export type { GymName, ResetInfoView, SleevePhaseName };

// ---------------------------------------------------------------------------
// v3.0.1 enum strings (sent verbatim to the game)
// ---------------------------------------------------------------------------

/** `Crime/Enums.ts:1-14`, in `Crime/Crimes.ts` table order. */
export type CrimeName =
  | "Shoplift"
  | "Rob Store"
  | "Mug"
  | "Larceny"
  | "Deal Drugs"
  | "Bond Forgery"
  | "Traffick Arms"
  | "Homicide"
  | "Grand Theft Auto"
  | "Kidnap"
  | "Assassination"
  | "Heist";

/** `Locations/Enums.ts:70-77`. */
export type CityName = "Aevum" | "Chongqing" | "Sector-12" | "New Tokyo" | "Ishima" | "Volhaven";

/** `Work/Enums.ts:17-22` `GymType` values. */
export type GymStat = "str" | "def" | "dex" | "agi";

/** `Faction/Enums.ts` `FactionWorkType` values. */
export type FactionWorkType = "hacking" | "field" | "security";

/** `Bladeburner/Enums.ts:23-27`. */
export type BladeburnerContractName = "Tracking" | "Bounty Hunter" | "Retirement";

/** The two sleeve Bladeburner actions this run uses (spec § 7.4.4). */
export type SleeveBladeburnerAction = "Field Analysis" | "Infiltrate Synthoids";

// ---------------------------------------------------------------------------
// Game shapes (`ScriptEditor/NetscriptDefinitions.d.ts`)
// ---------------------------------------------------------------------------

/** d.ts `Skills` (`:35-43`). */
export interface SleeveSkills {
  readonly hacking: number;
  readonly strength: number;
  readonly defense: number;
  readonly dexterity: number;
  readonly agility: number;
  readonly charisma: number;
  readonly intelligence: number;
}

/** The d.ts `Multipliers` fields the sleeves module reads (`:140-180`). */
export interface SleeveMults {
  readonly crime_success: number;
  readonly crime_money: number;
  readonly faction_rep: number;
  readonly [name: string]: number;
}

/** d.ts `SleevePerson` (`:73-82`) as returned by `getSleeve`. */
export interface SleevePerson {
  readonly hp: { readonly current: number; readonly max: number };
  readonly skills: SleeveSkills;
  readonly exp: Omit<SleeveSkills, "intelligence"> & { readonly intelligence?: number };
  readonly mults: SleeveMults;
  readonly city: string;
  readonly shock: number;
  readonly sync: number;
  readonly memory: number;
  readonly storedCycles: number;
}

/**
 * d.ts `SleeveTask` (`:1103-1174`). Progress fields (`cyclesWorked`,
 * `tasksCompleted`, ...) change every second; task identity ignores them.
 */
export type SleeveTask =
  | {
      readonly type: "BLADEBURNER";
      readonly actionType: "General" | "Contracts";
      readonly actionName: string;
      readonly cyclesWorked: number;
      readonly cyclesNeeded: number;
      readonly tasksCompleted: number;
    }
  | { readonly type: "CLASS"; readonly classType: string; readonly location: string }
  | { readonly type: "COMPANY"; readonly companyName: string }
  | {
      readonly type: "CRIME";
      readonly crimeType: string;
      readonly cyclesWorked: number;
      readonly cyclesNeeded: number;
      readonly tasksCompleted: number;
    }
  | { readonly type: "FACTION"; readonly factionWorkType: string; readonly factionName: string }
  | { readonly type: "INFILTRATE"; readonly cyclesWorked: number; readonly cyclesNeeded: number }
  | { readonly type: "RECOVERY" }
  | { readonly type: "SUPPORT" }
  | { readonly type: "SYNCHRO" };

/** d.ts `AugmentPair`: `cost` is the aug's `baseCost` (`NetscriptFunctions/Sleeve.ts:225-241`). */
export interface AugmentPair {
  readonly name: string;
  readonly cost: number;
}

/** d.ts `Result`, returned by the two Covenant purchases. */
export interface PurchaseResult {
  readonly success: boolean;
  readonly message?: string;
}

// ---------------------------------------------------------------------------
// Ports (spec § 3.1)
// ---------------------------------------------------------------------------

/**
 * The 16 `ns.sleeve` functions the suite may call (4 GB each). Only
 * `sleeves/observe.ts` reads and only `sleeves/execute.ts` writes.
 * `purchaseSleeve`/`upgradeMemory` throw outside BitNode 10.
 */
export interface SleevePort {
  getNumSleeves(): number;
  getSleeve(sleeveNumber: number): SleevePerson;
  getTask(sleeveNumber: number): SleeveTask | null;
  setToShockRecovery(sleeveNumber: number): boolean;
  setToSynchronize(sleeveNumber: number): boolean;
  setToCommitCrime(sleeveNumber: number, crimeType: string): boolean;
  setToFactionWork(sleeveNumber: number, factionName: string, factionWorkType: string): boolean;
  setToGymWorkout(sleeveNumber: number, gymName: string, stat: string): boolean;
  travel(sleeveNumber: number, cityName: string): boolean;
  setToBladeburnerAction(sleeveNumber: number, action: string, contract?: string): boolean;
  getSleevePurchasableAugs(sleeveNumber: number): AugmentPair[];
  purchaseSleeveAug(sleeveNumber: number, augName: string): boolean;
  getSleeveCost(): number;
  purchaseSleeve(): PurchaseResult;
  getMemoryUpgradeCost(sleeveNumber: number, amount: number): number;
  upgradeMemory(sleeveNumber: number, amount: number): PurchaseResult;
}

/** `ns.bladeburner` members the worker reads (0 GB + 4 GB). */
export interface SleeveBladeburnerPort {
  inBladeburner(): boolean;
  getActionCountRemaining(type: string, name: string): number;
}

/** `ns.gang` members the worker reads (0 GB + 2 GB). */
export interface SleeveGangPort {
  inGang(): boolean;
  getGangInformation(): { readonly faction: string };
}

/** The `getPlayer()` fields the worker reads. */
export interface SleevePlayerView {
  readonly money: number;
  readonly factions: readonly string[];
  readonly karma: number;
}

/** The whole game surface of `sleeves/worker.ts` (spec § 3.1). */
export interface SleeveWorkerPort {
  readonly sleeve: SleevePort;
  readonly bladeburner: SleeveBladeburnerPort;
  readonly gang: SleeveGangPort;
  getResetInfo(): ResetInfoView;
  getPlayer(): SleevePlayerView;
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  fileExists(path: string, host?: string): boolean;
  sleep(ms: number): Promise<unknown>;
  print(...args: unknown[]): void;
  tprint(...args: unknown[]): void;
}

// ---------------------------------------------------------------------------
// Suite-side shapes
// ---------------------------------------------------------------------------

/** Canonical task identity (spec § 6.3), e.g. `"CRIME:Shoplift"`; built by `taskKey`. */
export type TaskKey = string;

export type SleevePhase =
  | "recovery"
  | "synchronize"
  | "faction"
  | "bladeburner"
  | "crime"
  | "gym"
  | "travel"
  | "manual"
  | "skipped";

/** Deep partial of the `sleeves` config section (spec § 5.1), for overlays and scenarios. */
export type SleevesConfigOverlay = DeepPartial<Sleeves>;

/** Every key optional at every depth; arrays (`phases.order`) stay whole. */
export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { readonly [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** The `sleeves` block resolved for the current BitNode (spec § 7.8). */
export type ResolvedSleevesConfig = Omit<Sleeves, "bitnodeOverrides">;

/** One faction the progression planner builds reputation with (spec § 4.3). */
export interface SleevesRepFaction {
  readonly faction: string;
  readonly targetRep: number;
  readonly currentRep: number;
  /** The augmentation the goal is for; `null` for a config rep target. */
  readonly augmentation: string | null;
}

/** `/data/status.json` `coordination`, written by `main.ts` every tick (spec § 4.3). */
export interface SleevesCoordination {
  /** `Status.updatedAt` of the tick that wrote it. */
  readonly at: number;
  /** Copy of `decision.savingFor`; drives only the spending pause. */
  readonly savingFor: { readonly name: string; readonly price: number } | null;
  /** Member factions with an unmet rep goal, planner order. */
  readonly repFactions: readonly SleevesRepFaction[];
  /** Faction of this tick's `workForFaction` action, else `null`. */
  readonly playerFaction: string | null;
}

/** One sleeve as observed this evaluation. */
export type SleeveSnapshot =
  | {
      readonly index: number;
      /** `taskKey(getTask(i))`. */
      readonly task: TaskKey;
      readonly person: SleevePerson;
      /** `getSleevePurchasableAugs(i)`; `null` when not read or the read failed. */
      readonly purchasableAugs: readonly AugmentPair[] | null;
      /** `getMemoryUpgradeCost(i, 1)`; `null` when not read or the read failed. */
      readonly memoryUpgradeCost: number | null;
    }
  | { readonly index: number; readonly readError: string };

/** Everything `decideSleeves` needs from the game, read once per evaluation. */
export interface SleeveObservationAvailable {
  readonly at: number;
  readonly bitNode: number;
  readonly resetMarker: { readonly lastAugReset: number; readonly lastNodeReset: number };
  readonly money: number;
  readonly karma: number;
  readonly playerFactions: readonly string[];
  readonly covenantMember: boolean;
  readonly sleeves: readonly SleeveSnapshot[];
  /** `getSleeveCost()`; `null` when not read (outside BN10) or the read failed. */
  readonly sleeveCost: number | null;
  readonly bladeburner: {
    readonly inBladeburner: boolean;
    /** Remaining count per contract; `null` when unknown (not in Bladeburner or the read threw). */
    readonly contractCounts: Readonly<Record<BladeburnerContractName, number>> | null;
  };
  /** `getGangInformation().faction` when `inGang()`, else `null`. */
  readonly gangFaction: string | null;
  /**
   * Set when `inGang()` or `getGangInformation()` threw: the gang faction is
   * unknown, so `gangFaction: null` must not be trusted and no faction work is
   * assigned or written this evaluation (fail safe, Iron Laws 9/10).
   */
  readonly gangReadError?: string;
}

/** A global read failed (`getNumSleeves`, `getResetInfo`, `getPlayer`): no decision is made. */
export interface SleeveObservationUnavailable {
  readonly at: number;
  readonly unavailable: string;
}

export type SleeveObservation = SleeveObservationAvailable | SleeveObservationUnavailable;

/** The manual window for a hand-set sleeve (spec § 7.3). */
export interface SleeveManualWindow {
  readonly since: number;
  readonly until: number;
  readonly task: TaskKey;
}

/** Per-sleeve durable record (spec § 6.1). Index = sleeve number. */
export interface SleeveRecord {
  /** The last task the suite set successfully; `null` = never set. */
  readonly lastSet: TaskKey | null;
  readonly lastSetAt: number | null;
  readonly manual: SleeveManualWindow | null;
  /** Work types the game rejected (`false`) per faction; cleared on reset. */
  readonly rejectedWork: Readonly<Record<string, readonly FactionWorkType[]>>;
}

/** `/data/sleeves.json` `state` (spec § 6.1). */
export interface SleevesState {
  readonly resetMarker: { readonly lastAugReset: number; readonly lastNodeReset: number } | null;
  readonly sleeves: readonly SleeveRecord[];
  /** Hysteresis memory for the contracts-low rule (spec § 7.4.4). */
  readonly bladeburnerInfiltrating: boolean;
}

/** One task write (spec § 7.4.6); at most one per sleeve per evaluation. */
export type SleeveWrite =
  | { readonly call: "setToShockRecovery" | "setToSynchronize" }
  | { readonly call: "setToCommitCrime"; readonly crime: CrimeName }
  | {
      readonly call: "setToFactionWork";
      readonly faction: string;
      readonly workType: FactionWorkType;
    }
  | { readonly call: "setToGymWorkout"; readonly gym: GymName; readonly stat: GymStat }
  | { readonly call: "travel"; readonly city: CityName }
  | { readonly call: "setToBladeburnerAction"; readonly action: SleeveBladeburnerAction };

/** A planned spend, in spend order; the executor re-checks each one live (spec § 7.5). */
export type SleevePurchase =
  | {
      readonly kind: "travel";
      readonly sleeve: number;
      readonly city: CityName;
      readonly cost: number;
    }
  | { readonly kind: "aug"; readonly sleeve: number; readonly aug: string; readonly cost: number }
  | {
      readonly kind: "memory";
      readonly sleeve: number;
      readonly cost: number;
      readonly tier: "floor" | "cap";
    }
  | { readonly kind: "sleeve"; readonly cost: number };

/** The decision for one sleeve. */
export interface SleeveAssignment {
  readonly sleeve: number;
  readonly phase: SleevePhase;
  /** `null` when manual or skipped. */
  readonly desired: TaskKey | null;
  /** `null` when the live task already equals `desired` (or no write is allowed). */
  readonly write: SleeveWrite | null;
  /** Rule + threshold, e.g. `shock 100 > 0`. */
  readonly reason: string;
}

/** Context `decideSleeves` receives instead of reading a clock or the game. */
export interface SleevesDecisionContext {
  readonly now: number;
  readonly money: number;
  readonly coordination: SleevesCoordination | null;
  /** Why `coordination` is null (from `readCoordination`), for the pause reason. */
  readonly coordinationWhy?: string | null;
}

/** Output of the pure `decideSleeves` (decomposition § Interface Contracts S2 → S3/S4). */
export interface SleeveDecision {
  readonly assignments: readonly SleeveAssignment[];
  /** Sleeve indices in write order: vacate-before-take, faction writes last. */
  readonly writeOrder: readonly number[];
  readonly purchases: readonly SleevePurchase[];
  readonly budget: {
    readonly reserve: number;
    readonly cap: number;
    readonly plannedSpend: number;
  };
  readonly paused: { readonly reason: string } | null;
  /** `lastSet` is updated only after execution confirms success. */
  readonly nextState: SleevesState;
  readonly configWarnings: readonly string[];
  readonly reason: string;
  /**
   * One line per state transition or refusal this evaluation (manual window
   * opened/restarted/expired, records dropped or cleared, faction skips,
   * gym skips, spend holds), each naming its rule and threshold (spec § 7.9).
   * Lines carry no `sleeves:` prefix; the runtime adds it.
   */
  readonly events: readonly string[];
}

/** `/data/sleeves.json` `status` block (spec § 7.10); never read back by the decision. */
export interface SleevesStatus {
  readonly at: number;
  readonly state: "running" | "unavailable" | "disabled";
  /** Non-empty for unavailable/disabled; last decision reason otherwise. */
  readonly reason: string;
  readonly bitNode: number;
  readonly numSleeves: number;
  readonly nextEvalAt: number;
  readonly paused: boolean;
  readonly pauseReason: string | null;
  readonly budget: { readonly reserve: number; readonly cap: number; readonly spent: number };
  readonly sleeves: readonly {
    readonly index: number;
    readonly phase: SleevePhase;
    /** Live TaskKey. */
    readonly task: TaskKey;
    /** `null` when manual/skipped. */
    readonly desired: TaskKey | null;
    readonly shock: number | null;
    readonly sync: number | null;
    /** ms epoch, set iff `phase === "manual"`. */
    readonly manualUntil: number | null;
    readonly manualRemainingSec: number | null;
    /** Rule + threshold. */
    readonly reason: string;
  }[];
  readonly purchases: readonly {
    readonly kind: "aug" | "memory" | "sleeve" | "travel";
    readonly sleeve: number | null;
    readonly what: string;
    readonly cost: number;
    readonly ok: boolean;
  }[];
  readonly configWarnings: readonly string[];
  readonly coordination: {
    readonly fresh: boolean;
    readonly ageSec: number | null;
    readonly savingFor: string | null;
    readonly repFactions: readonly string[];
    readonly playerFaction: string | null;
  };
  readonly lastError: string | null;
}

/** `/data/sleeves.json` as a whole (spec § 6.1). */
export interface SleevesFile {
  readonly version: 1;
  readonly state: SleevesState;
  readonly status: SleevesStatus;
}

// ---------------------------------------------------------------------------
// Game constants (v3.0.1)
// ---------------------------------------------------------------------------

/** Success weights and per-success experience of one crime (`Crime/Crimes.ts`). */
export interface CrimeConstant {
  readonly name: CrimeName;
  /** Duration in ms (`cyclesNeeded = time / MilliPerCycle`). */
  readonly timeMs: number;
  readonly money: number;
  readonly difficulty: number;
  readonly karma: number;
  readonly kills: number;
  readonly weights: Omit<SleeveSkills, "intelligence">;
  readonly exp: Omit<SleeveSkills, "intelligence">;
}

const NO_STATS = {
  hacking: 0,
  strength: 0,
  defense: 0,
  dexterity: 0,
  agility: 0,
  charisma: 0,
} as const;

/** The gyms (`Locations/data/LocationsMetadata.ts`). */
export interface GymConstant {
  readonly city: CityName;
  readonly costMult: number;
  readonly expMult: number;
}

export const GAME_CONSTANTS = {
  /**
   * The 12 crimes in `Crime/Crimes.ts:6-260` table order (constructor
   * `(…, type, time ms, money, difficulty, karma, params)`).
   */
  crimes: [
    {
      // Crimes.ts:6-21
      name: "Shoplift",
      timeMs: 2e3,
      money: 15e3,
      difficulty: 1 / 20,
      karma: 0.1,
      kills: 0,
      weights: { ...NO_STATS, dexterity: 1, agility: 1 },
      exp: { ...NO_STATS, dexterity: 2, agility: 2 },
    },
    {
      // Crimes.ts:23-42
      name: "Rob Store",
      timeMs: 60e3,
      money: 400e3,
      difficulty: 1 / 5,
      karma: 0.5,
      kills: 0,
      weights: { ...NO_STATS, hacking: 0.5, dexterity: 2, agility: 1 },
      exp: { ...NO_STATS, hacking: 30, dexterity: 45, agility: 45 },
    },
    {
      // Crimes.ts:44-63
      name: "Mug",
      timeMs: 4e3,
      money: 36e3,
      difficulty: 1 / 5,
      karma: 0.25,
      kills: 0,
      weights: { ...NO_STATS, strength: 1.5, defense: 0.5, dexterity: 1.5, agility: 0.5 },
      exp: { ...NO_STATS, strength: 3, defense: 3, dexterity: 3, agility: 3 },
    },
    {
      // Crimes.ts:65-84
      name: "Larceny",
      timeMs: 90e3,
      money: 800e3,
      difficulty: 1 / 3,
      karma: 1.5,
      kills: 0,
      weights: { ...NO_STATS, hacking: 0.5, dexterity: 1, agility: 1 },
      exp: { ...NO_STATS, hacking: 45, dexterity: 60, agility: 60 },
    },
    {
      // Crimes.ts:86-94
      name: "Deal Drugs",
      timeMs: 10e3,
      money: 120e3,
      difficulty: 1,
      karma: 0.5,
      kills: 0,
      weights: { ...NO_STATS, charisma: 3, dexterity: 2, agility: 1 },
      exp: { ...NO_STATS, dexterity: 5, agility: 5, charisma: 10 },
    },
    {
      // Crimes.ts:96-114
      name: "Bond Forgery",
      timeMs: 300e3,
      money: 4.5e6,
      difficulty: 1 / 2,
      karma: 0.1,
      kills: 0,
      weights: { ...NO_STATS, hacking: 0.05, dexterity: 1.25 },
      exp: { ...NO_STATS, hacking: 100, dexterity: 150, charisma: 15 },
    },
    {
      // Crimes.ts:116-137
      name: "Traffick Arms",
      timeMs: 40e3,
      money: 600e3,
      difficulty: 2,
      karma: 1,
      kills: 0,
      weights: { ...NO_STATS, charisma: 1, strength: 1, defense: 1, dexterity: 1, agility: 1 },
      exp: { ...NO_STATS, strength: 20, defense: 20, dexterity: 20, agility: 20, charisma: 40 },
    },
    {
      // Crimes.ts:139-160
      name: "Homicide",
      timeMs: 3e3,
      money: 45e3,
      difficulty: 1,
      karma: 3,
      kills: 1,
      weights: { ...NO_STATS, strength: 2, defense: 2, dexterity: 0.5, agility: 0.5 },
      exp: { ...NO_STATS, strength: 2, defense: 2, dexterity: 2, agility: 2 },
    },
    {
      // Crimes.ts:162-185
      name: "Grand Theft Auto",
      timeMs: 80e3,
      money: 1.6e6,
      difficulty: 8,
      karma: 5,
      kills: 0,
      weights: { ...NO_STATS, hacking: 1, strength: 1, dexterity: 4, agility: 2, charisma: 2 },
      exp: { ...NO_STATS, strength: 20, defense: 20, dexterity: 20, agility: 80, charisma: 40 },
    },
    {
      // Crimes.ts:187-209
      name: "Kidnap",
      timeMs: 120e3,
      money: 3.6e6,
      difficulty: 5,
      karma: 6,
      kills: 0,
      weights: { ...NO_STATS, charisma: 1, strength: 1, dexterity: 1, agility: 1 },
      exp: { ...NO_STATS, strength: 80, defense: 80, dexterity: 80, agility: 80, charisma: 80 },
    },
    {
      // Crimes.ts:211-233
      name: "Assassination",
      timeMs: 300e3,
      money: 12e6,
      difficulty: 8,
      karma: 10,
      kills: 1,
      weights: { ...NO_STATS, strength: 1, dexterity: 2, agility: 1 },
      exp: { ...NO_STATS, strength: 300, defense: 300, dexterity: 300, agility: 300 },
    },
    {
      // Crimes.ts:235-260
      name: "Heist",
      timeMs: 600e3,
      money: 120e6,
      difficulty: 18,
      karma: 15,
      kills: 0,
      weights: {
        hacking: 1,
        strength: 1,
        defense: 1,
        dexterity: 1,
        agility: 1,
        charisma: 1,
      },
      exp: {
        hacking: 450,
        strength: 450,
        defense: 450,
        dexterity: 450,
        agility: 450,
        charisma: 450,
      },
    },
  ] as const satisfies readonly CrimeConstant[],
  /** `Constants.ts:16` `MaxSkillLevel`. */
  MAX_SKILL_LEVEL: 975,
  /** `Constants.ts:50` `IntelligenceCrimeWeight`. */
  INT_CRIME_WEIGHT: 0.025,
  /** `PersonObjects/formulas/intelligence.ts:1-3`: `1 + w·int^0.8/600`. */
  INT_BONUS_EXPONENT: 0.8,
  INT_BONUS_DIVISOR: 600,
  /**
   * `BitNodeMultipliers.CrimeSuccessRate` (default 1, `BitNodeMultipliers.ts:58`);
   * only BN14 overrides it (`BitNode/BitNode.tsx:1056`).
   */
  BN_CRIME_SUCCESS_RATE: { 14: 0.4 } as Readonly<Record<number, number>>,
  DEFAULT_CRIME_SUCCESS_RATE: 1,
  /** BitNodes whose `CrimeMoney` is 0 (`BitNode/BitNode.tsx:775`, BN8). */
  BN_CRIME_MONEY_ZERO: [8] as readonly number[],
  /**
   * `BitNodeMultipliers.CrimeMoney` per BitNode (default 1,
   * `BitNodeMultipliers.ts:55`), from `BitNode/BitNode.tsx` cases 2-14
   * (`:585, :613, :641, :670, :705, :739, :775, :818, :861, :901, :1011, :1055`).
   * BN12's value is level-dependent (`:954`) and is not modelled. Common to
   * every crime, so ranking ignores it; the fake uses it for income.
   */
  BN_CRIME_MONEY: {
    2: 3,
    3: 0.25,
    4: 0.2,
    5: 0.5,
    6: 0.75,
    7: 0.75,
    8: 0,
    9: 0.5,
    10: 0.5,
    11: 3,
    13: 0.4,
    14: 0.75,
  } as Readonly<Record<number, number>>,
  /** `BitNodeMultipliers.CrimeExpGain` (BN4 `:647`, BN13 `:1018`; BN12 level-dependent). */
  BN_CRIME_EXP: { 4: 0.5, 13: 0.5 } as Readonly<Record<number, number>>,
  /** A failed crime pays no money and 25% of the exp (`SleeveCrimeWork.ts:44-49`). */
  FAILED_CRIME_EXP_SHARE: 0.25,
  /** The five gyms (`Locations/Enums.ts:6,13,32,36,54`; `LocationsMetadata.ts`). */
  GYMS: {
    "Crush Fitness Gym": { city: "Aevum", costMult: 3, expMult: 2 }, // :36-41
    "Snap Fitness Gym": { city: "Aevum", costMult: 10, expMult: 5 }, // :105-108
    "Iron Gym": { city: "Sector-12", costMult: 1, expMult: 1 }, // :294-297
    "Powerhouse Gym": { city: "Sector-12", costMult: 20, expMult: 10 }, // :324-327
    "Millenium Fitness Gym": { city: "Volhaven", costMult: 7, expMult: 4 }, // :376-379
  } as const satisfies Readonly<Record<GymName, GymConstant>>,
  /** `Work/ClassWork.tsx:53-71`: $120/s and 1 exp/s of the trained stat at multipliers 1. */
  GYM_BASE_COST_PER_SEC: 120,
  GYM_BASE_EXP_PER_SEC: 1,
  /** `GymType` → the skill it trains (`Work/ClassWork.tsx:53-71`). */
  GYM_STATS: {
    str: "strength",
    def: "defense",
    dex: "dexterity",
    agi: "agility",
  } as const satisfies Readonly<Record<GymStat, keyof SleeveSkills>>,
  /** `Constants.ts:28` `TravelCost`. */
  TRAVEL_COST: 200e3,
  /** `Locations/Enums.ts:70-77`. */
  CITIES: [
    "Aevum",
    "Chongqing",
    "Sector-12",
    "New Tokyo",
    "Ishima",
    "Volhaven",
  ] as const satisfies readonly CityName[],
  /** Sleeves start and return here after every prestige (`Sleeve.ts(person):248`). */
  START_CITY: "Sector-12" as CityName,
  /** The sleeve BitNode: full access there, and the only node the Covenant buys work in (`NetscriptFunctions/Sleeve.ts:24-28, :51-58`). */
  SLEEVE_BITNODE: 10,
  /** `Faction/Enums.ts:4`. */
  COVENANT_FACTION: "The Covenant",
  /** `Sleeve.ts(person):198-213`: memory is 1..100. */
  MAX_MEMORY: 100,
  /** Memory +n costs `MEMORY_BASE_COST × Σ_{k<n} MEMORY_COST_GROWTH^(memory-1+k)` (`Sleeve.ts(person):198-213`). */
  MEMORY_BASE_COST: 1e12,
  MEMORY_COST_GROWTH: 1.02,
  /** `getSleeveCost` = `SLEEVE_COST_GROWTH^n × SLEEVE_BASE_COST`, Infinity at `n ≥ 5` (`SleeveCovenantPurchases.tsx:13-27`). */
  SLEEVE_BASE_COST: 10e12,
  SLEEVE_COST_GROWTH: 10,
  MAX_SLEEVES_FROM_COVENANT: 5,
  /** `Gang/data/Constants.ts:27` (status text only). */
  GANG_KARMA_REQUIREMENT: -54000,
  /** `Bladeburner/Enums.ts:23-27`, read with action type `"Contracts"`. */
  BLADEBURNER_CONTRACTS: [
    "Tracking",
    "Bounty Hunter",
    "Retirement",
  ] as const satisfies readonly BladeburnerContractName[],
  BLADEBURNER_CONTRACT_ACTION_TYPE: "Contracts",
  BLADEBURNER_FIELD_ANALYSIS: "Field Analysis",
  BLADEBURNER_INFILTRATE: "Infiltrate Synthoids",
  /**
   * Faction rep formulas (`PersonObjects/formulas/reputation.ts:16-52`):
   * security and field divide their stat sums by these and scale by 0.9.
   */
  FACTION_REP_DIVISORS: { security: 4.5, field: 5.5 },
  FACTION_REP_COMBAT_FACTOR: 0.9,
  /**
   * The work types each faction offers (`Faction/FactionInfo.tsx:118-809`,
   * `offerHackingWork`/`offerFieldWork`/`offerSecurityWork`, absent = false).
   * `Sleeve.workForFaction` returns false for any other type
   * (`Sleeve.ts(person):418-442`). A faction missing here is treated as
   * offering all three, and the game's refusals land in `rejectedWork`.
   */
  FACTION_WORK_OFFERS: {
    Illuminati: ["hacking", "field"], // :118-136
    Daedalus: ["hacking", "field"], // :138-149
    "The Covenant": ["hacking", "field"], // :151-176
    ECorp: ["hacking", "field", "security"], // :182-197
    MegaCorp: ["hacking", "field", "security"], // :199-223
    "Bachman & Associates": ["hacking", "field", "security"], // :225-249
    "Blade Industries": ["hacking", "field", "security"], // :251-265
    NWO: ["hacking", "field", "security"], // :267-282
    "Clarke Incorporated": ["hacking", "field", "security"], // :284-301
    "OmniTek Incorporated": ["hacking", "field", "security"], // :303-320
    "Four Sigma": ["hacking", "field", "security"], // :322-341
    "KuaiGong International": ["hacking", "field", "security"], // :343-360
    "Fulcrum Secret Technologies": ["hacking", "security"], // :363-385
    BitRunners: ["hacking"], // :388-405
    "The Black Hand": ["hacking", "field"], // :407-424
    NiteSec: ["hacking"], // :426-472
    Aevum: ["hacking", "field", "security"], // :495-504
    Chongqing: ["hacking", "field", "security"], // :505-514
    Ishima: ["hacking", "field", "security"], // :515-526
    "New Tokyo": ["hacking", "field", "security"], // :527-536
    "Sector-12": ["hacking", "field", "security"], // :537-546
    Volhaven: ["hacking", "field", "security"], // :547-558
    "Speakers for the Dead": ["hacking", "field", "security"], // :561-576
    "The Dark Army": ["hacking", "field"], // :578-599
    "The Syndicate": ["hacking", "field", "security"], // :601-621
    Silhouette: ["hacking", "field"], // :623-643
    Tetrads: ["field", "security"], // :645-660
    "Slum Snakes": ["field", "security"], // :662-670
    Netburners: ["hacking"], // :672-678
    "Tian Di Hui": ["hacking", "security"], // :680-696
    CyberSec: ["hacking"], // :475-493
    Bladeburners: [], // :698-714
    "Church of the Machine God": [], // :726-775
    "Shadows of Anarchy": [], // :790-810
  } as Readonly<Record<string, readonly FactionWorkType[]>>,
  /** `int / 3` in the hacking-work rep formula. */
  FACTION_HACKING_INT_DIVISOR: 3,
  /** `Constants.ts:19` `MilliPerCycle` (5 cycles per second). */
  MILLI_PER_CYCLE: 200,
  CYCLES_PER_SECOND: 5,
  /** Shock is 0..100; new sleeves and prestige start at 100 (`Sleeve.ts(person):68, :251`). */
  MAX_SHOCK: 100,
  /** Shock falls by this × intBonus(int, 0.75) per cycle while any task runs (`Sleeve.ts(person):263-275`). */
  SHOCK_DECAY_PER_CYCLE: 0.0001,
  /** Recovery adds this × intBonus(int, 0.75) per cycle (`SleeveRecoveryWork.ts:13-16`). */
  SHOCK_RECOVERY_PER_CYCLE: 0.0002,
  SHOCK_INT_WEIGHT: 0.75,
  /** Sync starts at 1 and tops out at 100 (`Sleeve.ts(person):78`, `SleeveSynchroWork.ts:18`). */
  START_SYNC: 1,
  MAX_SYNC: 100,
  /** Synchronize adds this × intBonus(playerInt, 0.5) per cycle (`SleeveSynchroWork.ts:13-19`). */
  SYNC_PER_CYCLE: 0.0002,
  SYNC_INT_WEIGHT: 0.5,
  /** One Infiltrate Synthoids completion per 60 s (`SleeveInfiltrateWork.ts:7`). */
  INFILTRATE_MS: 60e3,
  /**
   * Each completion adds `n^-0.5 × INFILTRATE_COUNT_GAIN` to every contract
   * count, `n` = infiltrating sleeves (`Bladeburner/Bladeburner.ts:1253-1265`).
   */
  INFILTRATE_COUNT_GAIN: 0.5,
  /** `Person.ts:17, :97`: hp.max = floor(PERSON_BASE_HP + defense / HP_DEFENSE_DIVISOR). */
  PERSON_BASE_HP: 10,
  HP_DEFENSE_DIVISOR: 10,
} as const;

/**
 * Validation bounds of the `sleeves` config keys that are not game rules
 * (spec § 5.1). Each entry mirrors the `minimum`/`maximum` at the named
 * `packages/config-schema/schema.json` path; `tests/unit/sleeves-config-
 * bounds-parity.test.ts` pins every one against the schema so the in-game
 * resolver and `validateConfig` cannot drift apart. Bounds that ARE game
 * rules (shock, sync, memory) live in `GAME_CONSTANTS`.
 */
export const SLEEVES_CONFIG_BOUNDS = {
  /** `#/properties/sleeves/properties/evalIntervalSec` minimum. */
  MIN_EVAL_INTERVAL_SEC: 10,
  /**
   * `#/properties/sleeves/properties/evalIntervalSec` maximum, also
   * `#/properties/sleeves/properties/coordinationMaxAgeSec` maximum.
   */
  MAX_INTERVAL_SEC: 3600,
  /** `#/properties/sleeves/properties/manualWindowSec` maximum. */
  MAX_WINDOW_SEC: 86_400,
  /** `#/properties/sleeves/properties/coordinationMaxAgeSec` minimum. */
  MIN_COORDINATION_SEC: 5,
  /** `#/properties/sleeves/properties/maxBuysPerCycle` maximum. */
  MAX_BUYS_PER_CYCLE: 100,
  /**
   * `#/definitions/sleevesFactionPhase/properties/maxSleeves` maximum, also
   * `sleevesBladeburnerPhase` `maxSleeves` and `maxInfiltrators`. Origin: the
   * most sleeves a save can hold, 3 from SF10/BN10
   * (`PersonObjects/Sleeve/SleeveCovenantPurchases.tsx:62-63`) plus
   * `GAME_CONSTANTS.MAX_SLEEVES_FROM_COVENANT` (5) from The Covenant.
   */
  MAX_SLEEVES: 8,
  /** `#/definitions/sleevesFactionPhase/properties/maxSleevesOnPlayerFaction` maximum (one sleeve per faction). */
  MAX_SLEEVES_ON_PLAYER_FACTION: 1,
  /** `#/definitions/sleevesGymPhase/properties/maxStatLevel` maximum. */
  MAX_STAT_LEVEL: 10_000,
} as const;
