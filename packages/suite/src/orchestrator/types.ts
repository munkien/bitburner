/**
 * Shared types for the orchestrator.
 *
 * The observation is the only description of the game a decision may read.
 * It is built by `observe.ts` from `ns.*` calls, handed to the pure `decide`,
 * and executed by `act.ts`. Nothing in this module touches the game.
 */

import type { HacknetDecision, HacknetObservation, HacknetStatus } from "../hacknet/types.ts";
import type { SleevesStatusRecord } from "../sleeves/launch.ts";
import type { GangStatusRecord } from "../gang/launch.ts";
import type { CorporationStatusRecord } from "../corporation/launch.ts";
import type { BladeburnerStatusRecord } from "../bladeburner/launch.ts";
import type { BitNodeObservation } from "../campaign/types.ts";
import type { SleevesCoordination } from "../sleeves/types.ts";
import type { AccessPlan } from "../stocks/access.ts";
import type {
  StockDecision,
  StockObservation,
  StocksLedger,
  StocksStatus,
} from "../stocks/types.ts";

/** The phases defined by spec § 7. `idle` is the "nothing to do" state. */
export type Phase = "money" | "rep" | "augments" | "redpill" | "worlddaemon" | "idle";

/** Faction work types the game accepts for `workForFaction`. */
export type WorkType = "hacking" | "field" | "security";

export type RunState = "running" | "failed" | "complete" | "stopped";

/** A snapshot of one server, taken through `getServer`. */
export interface ServerObservation {
  readonly hostname: string;
  readonly hasAdminRights: boolean;
  readonly purchasedByPlayer: boolean;
  readonly moneyAvailable: number;
  readonly moneyMax: number;
  readonly hackDifficulty: number;
  readonly minDifficulty: number;
  readonly requiredHackingSkill: number;
  readonly numOpenPortsRequired: number;
  readonly openPortCount: number;
  readonly maxRam: number;
  readonly ramUsed: number;
  readonly cpuCores: number;
}

/** An invited or joined faction, with the reputation the game reports. */
export interface FactionObservation {
  readonly name: string;
  readonly rep: number;
  readonly favor: number;
  readonly augmentations: readonly string[];
  /**
   * True when the player has joined the faction. v3.0.1 requires membership
   * before `workForFaction` or `purchaseAugmentation`; an invitation alone is
   * not enough.
   */
  readonly isMember: boolean;
}

/** An augmentation offered by at least one invited faction. */
export interface AugmentationObservation {
  readonly name: string;
  readonly price: number;
  readonly repRequirement: number;
  readonly prerequisites: readonly string[];
  readonly factions: readonly string[];
}

export interface PlayerObservation {
  readonly money: number;
  readonly hackingLevel: number;
  /** Current work; `undefined` in legacy test fixtures means unknown, not "idle". */
  readonly currentWork?: {
    readonly type: string;
    readonly factionName?: string;
    readonly factionWorkType?: string;
  } | null;
  /**
   * Port-opening programs actually present on home, in canonical order.
   * Derived from `ns.fileExists` in observe.ts; never from `player.programs`
   * (which does not exist in v3.0.1 and would overcount non-openers).
   */
  readonly portOpeners: readonly string[];
  /** True when The Blade's Simulacrum is installed (Bladeburner no longer exclusive). */
  readonly bladesSimulacrum?: boolean;
  /**
   * v3.0.1 `getPlayer().mults.faction_rep`, which scales reputation from
   * faction work and donations. Defaults to 1 when the game does not report it.
   */
  readonly factionRepMultiplier?: number;
  /**
   * True when a Bladeburner action is active and The Blade's Simulacrum is
   * not installed: starting regular work would cancel the action and starting
   * the action cancels work, so the planner defers regular work.
   */
  readonly bladeburnerExclusive?: boolean;
  /**
   * True while the Bladeburner worker's home status reports a running division
   * session (v3.0.1 `inBladeburner()`). Hacknet's goal-aware default uses this
   * to choose Bladeburner Rank/SP hash upgrades over economy upgrades.
   */
  readonly bladeburnerActive?: boolean;
}

export interface HomeObservation {
  readonly hostname: string;
  readonly maxRam: number;
  readonly usedRam: number;
  readonly cores: number;
}

/**
 * Immutable, tick-local view of the game. `decide` receives exactly this and
 * must return the same decision for the same observation, config and ledger.
 */
export interface Observation {
  readonly tick: number;
  readonly now: number;
  readonly player: PlayerObservation;
  readonly home: HomeObservation;
  readonly servers: readonly ServerObservation[];
  readonly factions: readonly FactionObservation[];
  readonly augmentations: readonly AugmentationObservation[];
  /** Augmentations installed in the game (persist across augmentation resets). */
  readonly installedAugmentations: readonly string[];
  /** Installed plus purchased-but-not-yet-installed augmentations. */
  readonly ownedAugmentations: readonly string[];
  /**
   * False when the game refuses singularity calls (no Source-File 4, e.g. a
   * true fresh BitNode 1). The suite then runs the economy only and says so,
   * instead of crashing every tick.
   */
  readonly singularityAvailable: boolean;
  /**
   * An unrelated singularity failure (anything other than the Source-File 4
   * access refusal). It is not "locked": the loop surfaces it as a status
   * warning so a suite defect cannot hide behind a stale lock message.
   */
  readonly singularityError?: string;
  /** Favor required to donate, from v3.0.1 `ns.getFavorToDonate()`. */
  readonly favorToDonate?: number;
  /**
   * The stock-market view of this tick, present only when `stocks.enabled`.
   * `observe.ts` delegates every stock read to `stocks/observe.ts`; a disabled
   * module produces no field and therefore makes zero stock calls.
   */
  readonly stocks?: StockObservation;
  /**
   * The Hacknet view of this tick, present only when `hacknet.enabled`.
   * `observe.ts` delegates every read to `hacknet/observe.ts`.
   */
  readonly hacknet?: HacknetObservation;
  /** Active BitNode, its multipliers and the selected campaign strategy. */
  readonly bitnode?: BitNodeObservation;
}

/** Ledger entry for one augmentation. `installedAt` is null until installed. */
export interface LedgerAugmentation {
  readonly name: string;
  readonly faction: string;
  readonly installedAt: number | null;
  readonly purchasedAt?: number;
}

export interface LedgerBitnode {
  readonly status: "in_progress" | "complete" | "failed";
  readonly startedAt: number;
  readonly completedAt: number | null;
}

export interface LedgerMilestone {
  readonly id: string;
  readonly at: number;
}

/**
 * Durable campaign ledger. Unknown fields written by a newer suite are
 * preserved verbatim on every rewrite (`[key: string]: unknown`).
 */
export interface Ledger {
  readonly version: number;
  readonly bitnodes: Readonly<Record<string, LedgerBitnode>>;
  readonly augmentations: readonly LedgerAugmentation[];
  readonly milestones: readonly LedgerMilestone[];
  readonly lastRunId: string;
  readonly lastInstallAt?: number;
  /** Durable stock state (fallback flags, portfolio baseline, tuning). */
  readonly stocks?: StocksLedger;
  /**
   * Donation refusals remembered per BitNode, encoded as structured entries
   * keyed `<node>:<faction>`. State-dependent refusals are re-evaluated after
   * relevant state changes or the configured cooldown; permanent refusals stay
   * disabled for that BitNode. Legacy `<node>:<faction>` strings are still
   * accepted and retried.
   */
  readonly donationRefusals?: readonly (string | LedgerDonationRefusal)[];
  readonly [key: string]: unknown;
}

export type DonationRefusalKind = "state" | "permanent";
export type DonationRefusalReason =
  | "membership"
  | "favor"
  | "money"
  | "unknown"
  | "permanent"
  | "legacy";

/** Snapshot of the donation preconditions at the moment the game refused it. */
export interface DonationRefusalSnapshot {
  readonly isMember: boolean;
  readonly favor: number;
  readonly favorRequired: number;
  readonly money: number;
  readonly amount: number;
}

/** Durable refusal record with enough state to decide when a retry is due. */
export interface LedgerDonationRefusal extends DonationRefusalSnapshot {
  readonly faction: string;
  readonly node: number;
  readonly kind: DonationRefusalKind;
  readonly reason: DonationRefusalReason;
  readonly at: number;
}

/** Everything that can appear in `/data/status.json`. */
export interface Status {
  readonly updatedAt: number;
  readonly runId: string;
  readonly phase: Phase;
  readonly target: string;
  readonly hackingLevel: number;
  readonly money: number;
  readonly incomePerSec: number;
  readonly nextGoal: string;
  readonly thresholds: Readonly<Record<string, number | string | boolean>>;
  readonly warnings: readonly string[];
  /** Run lifecycle; spec § 5.2 is the data shape, this is the control field. */
  readonly runState: RunState;
  /**
   * Stock summary for the milestone-3 UI feed (spec § 7.9), written every
   * `stocks.statusEveryTicks` ticks. Absent when stocks are disabled.
   */
  readonly stocks?: StocksStatus;
  /** Hacknet summary (spec § 7.7). Absent when the module is disabled. */
  readonly hacknet?: HacknetStatusRecord;
  /**
   * The main → sleeves-worker coordination signal (spec § 4.3), written every
   * tick while `sleeves.enabled`. Absent when the module is disabled.
   */
  readonly coordination?: SleevesCoordination;
  /** The sleeves worker launcher's state and reason (spec § 4.2, § 7.1). */
  readonly sleeves?: SleevesStatusRecord;
  /** The gang worker launcher's state and reason. */
  readonly gang?: GangStatusRecord;
  /** The corporation worker launcher's state and reason. */
  readonly corporation?: CorporationStatusRecord;
  /** The Bladeburner worker launcher's state and reason. */
  readonly bladeburner?: BladeburnerStatusRecord;
  /** Active BitNode profile and selected strategy (A13). */
  readonly bitnode?: BitNodeObservation;
}

/**
 * `HacknetStatus` as written to JSON. `max` is `null` in node mode, where the
 * game reports `maxNumNodes() === Infinity` (JSON cannot carry Infinity).
 */
export type HacknetStatusRecord = Omit<HacknetStatus, "max"> & { readonly max: number | null };

/** The augmentation the progression plan is saving for (spec § 4.2). */
export interface SavingFor {
  readonly name: string;
  readonly price: number;
}

/** A decision is a pure description of what the executor should do next. */
export type Action =
  | { readonly type: "rootServer"; readonly target: string; readonly reason: string }
  | { readonly type: "runBatches"; readonly target: string; readonly reason: string }
  | {
      readonly type: "joinFaction";
      readonly faction: string;
      readonly reason: string;
    }
  | {
      readonly type: "workForFaction";
      readonly faction: string;
      readonly workType: WorkType;
      readonly reason: string;
    }
  | {
      readonly type: "purchaseAugmentation";
      readonly faction: string;
      readonly name: string;
      /** Authoritative price from the observation catalogue; never optional. */
      readonly price: number;
      readonly reason: string;
    }
  | {
      readonly type: "donateToFaction";
      readonly faction: string;
      /** Money to donate, computed from the observed rep gap and multipliers. */
      readonly amount: number;
      readonly targetRep: number;
      readonly reason: string;
    }
  | {
      readonly type: "installAugmentations";
      readonly names: readonly string[];
      readonly reason: string;
    }
  | { readonly type: "hackWorldDaemon"; readonly target: string; readonly reason: string }
  /** Buy home RAM / a cloud server if the caps and the reserve allow it. */
  | { readonly type: "upgradeCapacity"; readonly reason: string }
  | { readonly type: "idle"; readonly reason: string };

export interface Decision {
  readonly phase: Phase;
  readonly target: string | null;
  readonly nextGoal: string;
  /** One line carrying the rule and threshold that justify the decision (C3). */
  readonly reason: string;
  readonly actions: readonly Action[];
  readonly warnings: readonly string[];
  readonly thresholds: Readonly<Record<string, number | string | boolean>>;
  /** True when the phase cannot advance because required state is unknown. */
  readonly parked: boolean;
  /**
   * The pure stock action set for this tick, present only when `stocks.enabled`.
   * It never participates in the phase machine: stocks are an always-on module.
   */
  readonly stocks?: StockDecision;
  /**
   * The next access-ladder step, or null when the 4S TIX API is already held.
   * `act.ts` executes it before any stock entry; a newly bought tier is usable
   * on the following cycle.
   */
  readonly access?: AccessPlan | null;
  /**
   * The augmentation the plan is saving for this tick (a purchase this tick,
   * an unaffordable next augmentation, or The Red Pill farm step); null
   * otherwise. Set only by the phase decision; always-on modules read it.
   */
  readonly savingFor?: SavingFor | null;
  /** The pure Hacknet decision, present only when `hacknet.enabled`. */
  readonly hacknet?: HacknetDecision;
}

export interface ActionResult {
  readonly action: Action["type"];
  readonly ok: boolean;
  readonly detail: string;
  readonly warning?: string;
}

export type OrchestratorEvent =
  | { readonly type: "phaseChanged"; readonly from: Phase; readonly to: Phase; readonly at: number }
  | { readonly type: "augmentationPurchased"; readonly name: string; readonly at: number }
  | {
      readonly type: "augmentationInstalled";
      readonly names: readonly string[];
      readonly at: number;
    }
  | { readonly type: "worldDaemonDestroyed"; readonly target: string; readonly at: number }
  | { readonly type: "bitnodeCompleted"; readonly bitnode: string; readonly at: number }
  | { readonly type: "watchdogRestart"; readonly restarts: number; readonly at: number }
  | { readonly type: "watchdogStopped"; readonly crashes: number; readonly at: number }
  | { readonly type: "exception"; readonly message: string; readonly at: number };

/** Result of one irreducible worker launch (HWGW batches are an economy concern). */
export interface BatchLaunchRequest {
  readonly target: string;
  readonly phase: Phase;
  readonly reason: string;
}

export interface BatchLaunchResult {
  readonly launched: number;
  readonly warnings?: readonly string[];
  /** Relative thread-count error of the launched plan, when one was planned. */
  readonly threadRatioError?: number;
}
