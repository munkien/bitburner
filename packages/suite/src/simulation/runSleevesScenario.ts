/**
 * Placeholder for the sleeves scenario driver. The interface contract is in
 * `.tenet/runs/2026-11-28-sleeves/decomposition.md` § Interface Contracts, and
 * the option and result shapes are in `scenarios.md` § Acceptance test shapes.
 *
 * It exists so `tests/acceptance/sleeves.test.ts` loads and fails red. Every
 * call rejects until job S3 (worker mode) and job S5 (`viaMain`) replace this
 * module with the real driver over `runSleevesOnce` / `runOrchestrator`.
 *
 * TODO(S1): move `SleevesStatus`, `SleevesConfigOverlay` and the TaskKey type
 * into `packages/suite/src/sleeves/types.ts`, and import them from there.
 */

/** Canonical task identity (spec § 6.3), e.g. `"CRIME:Shoplift"`. TODO(S1): move to sleeves/types.ts. */
export type TaskKey = string;

/** Deep partial of the `sleeves` config section (spec § 5.1). TODO(S1): replace with DeepPartial<Config["sleeves"]>. */
export interface SleevesConfigOverlay {
  readonly enabled?: boolean;
  readonly evalIntervalSec?: number;
  readonly manualWindowSec?: number;
  readonly coordinationMaxAgeSec?: number;
  readonly reserve?: number;
  readonly maxSpendShare?: number;
  readonly maxBuysPerCycle?: number;
  readonly phases?: {
    readonly order?: readonly ("faction" | "bladeburner" | "crime")[];
    readonly shockThreshold?: number;
    readonly sync?: { readonly enabled?: boolean; readonly target?: number };
    readonly faction?: {
      readonly enabled?: boolean;
      readonly maxSleeves?: number;
      readonly maxSleevesOnPlayerFaction?: number;
    };
    readonly bladeburner?: {
      readonly enabled?: boolean;
      readonly maxSleeves?: number;
      readonly maxInfiltrators?: number;
      readonly contractsLowThreshold?: number;
      readonly contractsRecoveredThreshold?: number;
    };
    readonly crime?: { readonly karmaGoal?: number | null };
    readonly gym?: {
      readonly enabled?: boolean;
      readonly location?: string;
      readonly minCrimeSuccess?: number;
      readonly maxStatLevel?: number;
    };
    readonly travel?: { readonly enabled?: boolean };
  };
  readonly augs?: { readonly enabled?: boolean };
  readonly covenant?: {
    readonly enabled?: boolean;
    readonly buySleeves?: boolean;
    readonly memoryFloor?: number;
    readonly memoryCap?: number;
  };
  readonly bitnodeOverrides?: Readonly<Record<string, unknown>>;
}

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

/** `/data/sleeves.json` `status` block (spec § 7.10). TODO(S1): move to sleeves/types.ts. */
export interface SleevesStatus {
  readonly at: number;
  readonly state: "running" | "unavailable" | "disabled";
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
    readonly task: TaskKey;
    readonly desired: TaskKey | null;
    readonly shock: number | null;
    readonly sync: number | null;
    readonly manualUntil: number | null;
    readonly manualRemainingSec: number | null;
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

export type SkillName =
  "hacking" | "strength" | "defense" | "dexterity" | "agility" | "charisma" | "intelligence";

export interface SleevesScenarioSleeve {
  readonly shock: number;
  readonly sync?: number;
  readonly memory?: number;
  readonly city?: string;
  readonly skills?: Partial<Record<SkillName, number>>;
  readonly mults?: Partial<Record<"crime_success" | "crime_money" | "faction_rep", number>>;
  /** Initial TaskKey on the fake. */
  readonly task?: TaskKey;
  readonly purchasableAugs?: readonly { readonly name: string; readonly cost: number }[];
}

export interface SleevesRepFaction {
  readonly faction: string;
  readonly targetRep: number;
  readonly currentRep: number;
  readonly augmentation: string | null;
}

export interface SleevesScenarioOptions {
  /** 1..15 */
  readonly bitNode: number;
  /** Default 0. */
  readonly sourceFile10?: number;
  readonly covenantMember?: boolean;
  /** 0..5; drives `getSleeveCost`. */
  readonly covenantSleevesBought?: number;
  readonly money: number;
  readonly sleeves: readonly SleevesScenarioSleeve[];
  readonly factions?: readonly {
    readonly name: string;
    readonly member: boolean;
    readonly offers: readonly ("hacking" | "field" | "security")[];
  }[];
  /** Spending pause. Via the real planner when `viaMain`; injected into status.json otherwise. */
  readonly savingFor?: { readonly name: string; readonly price: number } | null;
  /** Same sourcing rule as `savingFor`. */
  readonly repFactions?: readonly SleevesRepFaction[];
  readonly playerFaction?: string | null;
  readonly inBladeburner?: boolean;
  readonly contractCounts?: Readonly<Record<"Tracking" | "Bounty Hunter" | "Retirement", number>>;
  readonly gangFaction?: string | null;
  readonly karma?: number;
  readonly config?: SleevesConfigOverlay;
  /** Worker evaluations, 60 s apart on the fake clock. */
  readonly evaluations: number;
  /** `mutate.setSleeveTask` at that time. */
  readonly playerActions?: readonly {
    readonly atSec: number;
    readonly sleeve: number;
    readonly task: TaskKey;
  }[];
  /** Mid-run fixture changes keyed by evaluation index (for example a contract count or repFactions change). */
  readonly worldChanges?: readonly {
    readonly atEvaluation: number;
    readonly contractCounts?: Readonly<Record<"Tracking" | "Bounty Hunter" | "Retirement", number>>;
    readonly repFactions?: readonly SleevesRepFaction[];
    readonly savingFor?: { readonly name: string; readonly price: number } | null;
    readonly playerFaction?: string | null;
  }[];
  /** `mutate.setResetInfo` with prestige at this time. */
  readonly resetAtSec?: number;
  /** The fake advances shock, sync, crime and gym per simulated second. */
  readonly processModel?: boolean;
  /** With `viaMain`. */
  readonly homeFreeRam?: number;
  /** Also drive `runOrchestrator` ticks (launch + coordination). */
  readonly viaMain?: boolean;
  /** `viaMain` only: run main ticks without the worker (for no-access checks). */
  readonly mainTicks?: number;
}

export interface SleevesScenarioResult {
  readonly writes: readonly {
    readonly atSec: number;
    readonly evaluation: number;
    readonly sleeve: number;
    readonly call: string;
    readonly args: readonly unknown[];
    readonly result: unknown;
  }[];
  readonly purchases: readonly {
    readonly atSec: number;
    readonly evaluation: number;
    readonly kind: "aug" | "memory" | "sleeve" | "travel";
    readonly sleeve: number | null;
    readonly what: string;
    readonly cost: number;
    readonly balanceAfter: number;
  }[];
  /** After every write/purchase and at each evaluation end. */
  readonly moneyTrace: readonly number[];
  /** All ns.sleeve.* calls on the fake. */
  readonly sleeveCalls: number;
  readonly factionWorkThrows: number;
  readonly execCalls: readonly {
    readonly script: string;
    readonly host: string;
    readonly threads: number;
  }[];
  /** Print channel only. */
  readonly printLogs: readonly string[];
  /** Parsed /data/sleeves.json after the last evaluation. */
  readonly sleevesFile: { readonly state: unknown; readonly status: SleevesStatus } | undefined;
  /** Parsed /data/sleeves.json status after each evaluation. */
  readonly statusByEvaluation: readonly SleevesStatus[];
  /** Parsed /data/status.json. */
  readonly statusFile:
    | {
        readonly sleeves?: { readonly state: string; readonly reason: string };
        readonly coordination?: {
          readonly savingFor: { readonly name: string; readonly price: number } | null;
          readonly repFactions: readonly SleevesRepFaction[];
          readonly playerFaction: string | null;
        };
      }
    | undefined;
  /** Live TaskKey per sleeve after each evaluation. */
  readonly tasksByEvaluation: readonly (readonly TaskKey[])[];
}

export function runSleevesScenario(
  options: SleevesScenarioOptions,
): Promise<SleevesScenarioResult> {
  return Promise.reject(
    new Error(
      `runSleevesScenario: not implemented until S3/S5 (${options.sleeves.length} sleeve(s), ${options.evaluations} evaluation(s) requested)`,
    ),
  );
}
