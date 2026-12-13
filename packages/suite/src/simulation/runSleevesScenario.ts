/**
 * Headless sleeves scenario driver (A8, decomposition § Interface Contracts;
 * option and result shapes in `scenarios.md` § Acceptance test shapes).
 *
 * Worker mode (S3) drives the *production* worker loop (`runSleevesWorker`,
 * which runs `runSleevesOnce` and persists `/data/sleeves.json`) over the
 * fail-loud fake NS sleeve world. Evaluation `i` runs at t = i × 60 s on the
 * fake clock; a player action or reset at `atSec` is applied before the first
 * evaluation with t ≥ atSec; `worldChanges` apply before their evaluation.
 * With `processModel` the fake advances shock, sync, crime and gym per
 * simulated second between evaluations. Coordination is injected into
 * `/data/status.json` before every evaluation.
 *
 * `viaMain` (S5) drives `runOrchestrator` (what `main.ts` runs, with the
 * production executor and launcher) over the same fake and clock, one tick per
 * evaluation, then the worker evaluation via `runSleevesOnce` at the same
 * instant. Coordination (`savingFor`, `repFactions`, `playerFaction`) is never
 * injected: the requested values are turned into planner fixture state
 * (factions, reputation, augmentation catalogue, config priority), and the
 * real planner plus `buildCoordination` write it into `/data/status.json`.
 * A requested state the planner could not produce is a driver error, and so
 * is any tick where main did not write exactly the requested coordination for
 * that instant, a main crash (even a watchdog-restarted one), a worker
 * evaluation failure (reported as the worker's, never as a main crash), a
 * watchdog or early stop, or a short run: the driver throws with the tick and
 * the reason instead of evaluating on stale coordination (Iron Law 10). A requested
 * `savingFor` at or below the wallet lowers the wallet to price − 1 (H3 saves
 * only while money < price); every such change is in `walletAdjustments`.
 */

import { applyPreset, deepMerge } from "bitburner4-config-schema";
import { CONFIG_PATH } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import { createActionExecutor } from "../orchestrator/act.ts";
import { STATUS_PATH } from "../orchestrator/ledger.ts";
import { runOrchestrator, type OrchestratorRun } from "../orchestrator/loop.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import { SLEEVES_WORKER_SCRIPT } from "../sleeves/launch.ts";
import { runSleevesOnce } from "../sleeves/run.ts";
import { SLEEVES_PATH } from "../sleeves/state.ts";
import type {
  SleevePhase,
  SleevesCoordination,
  SleevesConfigOverlay,
  SleevesRepFaction,
  SleevesState,
  SleevesStatus,
  SleeveWorkerPort,
  TaskKey,
} from "../sleeves/types.ts";
import { runSleevesWorker } from "../sleeves/worker.ts";
import { createFakeNs, type FakeNsHandle } from "../testing/fakeNs.ts";
import {
  loadBn1Fixture,
  withSleeveWorld,
  type Bn1Fixture,
  type FixtureAugmentation,
  type FixtureFaction,
  type FixtureSleeve,
  type FixtureSleeveWorld,
} from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";
export type { SleevePhase, SleevesConfigOverlay, SleevesRepFaction, SleevesStatus, TaskKey };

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

type SavingFor = { readonly name: string; readonly price: number } | null;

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
  readonly savingFor?: SavingFor;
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
    readonly savingFor?: SavingFor;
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
  /**
   * `viaMain` only, tests only: passed to `runOrchestrator`'s `shouldCrash`,
   * so main's own tick throws (a main crash, never a worker failure).
   */
  readonly mainShouldCrash?: (tick: number) => boolean;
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
  /** Player money at the end of each evaluation (same indices as `tasksByEvaluation`). */
  readonly moneyByEvaluation: readonly number[];
  /**
   * `viaMain` only (empty otherwise): wallet changes the driver made so the
   * real planner emits a requested `savingFor` (H3 saves only while
   * money < price).
   */
  readonly walletAdjustments: readonly WalletAdjustment[];
}

const RUN_EVAL_SEC = 60;
const MS_PER_SECOND = 1000;
const RUN_ID = "sleeves-scenario";
/** `viaMain` home size when the test does not pin `homeFreeRam` (GB). */
const DEFAULT_HOME_RAM = N.sleevesScenarioHomeRam;
/**
 * Static RAM of the bundled worker as `getScriptRam` reports it for the fake
 * (spec § 3.1 estimate; the launcher only compares it with free home RAM).
 */
const SLEEVES_WORKER_RAM = N.sleevesWorkerRam;
/**
 * `viaMain`: `augmentations.keepReserve`, so no configured augmentation is ever
 * affordable to main. A requested `savingFor` is then the planner's honest
 * "afford X at P" (the needMoney branch), and main never spends the wallet the
 * sleeves read.
 */
const MAIN_KEEP_RESERVE = N.sleevesScenarioKeepReserve;
/** Price of a rep-goal augmentation; it is never bought (keepReserve above). */
const REP_AUG_PRICE = 1;

/** `ns.sleeve` task setters (and travel) the driver records as writes. */
const WRITE_CALLS: ReadonlySet<string> = new Set([
  "setToShockRecovery",
  "setToSynchronize",
  "setToCommitCrime",
  "setToFactionWork",
  "setToGymWorkout",
  "travel",
  "setToBladeburnerAction",
]);

const PURCHASE_KINDS: Readonly<Record<string, "aug" | "memory" | "sleeve" | "travel">> = {
  purchaseSleeveAug: "aug",
  upgradeMemory: "memory",
  purchaseSleeve: "sleeve",
  travel: "travel",
};

type Writable<T> = { -readonly [K in keyof T]: T[K] };

function fixtureSleeve(sleeve: SleevesScenarioSleeve): FixtureSleeve {
  const out: FixtureSleeve = { shock: sleeve.shock };
  if (sleeve.sync !== undefined) out.sync = sleeve.sync;
  if (sleeve.memory !== undefined) out.memory = sleeve.memory;
  if (sleeve.city !== undefined) out.city = sleeve.city;
  if (sleeve.skills !== undefined) out.skills = { ...sleeve.skills };
  if (sleeve.mults !== undefined) out.mults = { ...sleeve.mults };
  if (sleeve.task !== undefined) out.task = sleeve.task;
  if (sleeve.purchasableAugs !== undefined) {
    out.purchasableAugs = sleeve.purchasableAugs.map((aug) => ({ ...aug }));
  }
  return out;
}

function fixtureWorld(options: SleevesScenarioOptions): FixtureSleeveWorld {
  const world: FixtureSleeveWorld = {
    bitNode: options.bitNode,
    sourceFile10: options.sourceFile10 ?? 0,
    sleeves: options.sleeves.map(fixtureSleeve),
    covenantMember: options.covenantMember ?? false,
    covenantSleevesBought: options.covenantSleevesBought ?? 0,
    inBladeburner: options.inBladeburner ?? false,
    gangFaction: options.gangFaction ?? null,
    karma: options.karma ?? 0,
    factions: (options.factions ?? []).map((f) => ({
      name: f.name,
      member: f.member,
      offers: [...f.offers],
    })),
  };
  if (options.contractCounts !== undefined) {
    world.contractCounts = { ...options.contractCounts };
  }
  return world;
}

function parseJson<T>(fake: FakeNsHandle, path: string): T | undefined {
  if (!fake.fs.exists(path)) {
    return undefined;
  }
  try {
    return JSON.parse(fake.fs.read(path)) as T;
  } catch {
    return undefined;
  }
}

/** The coordination inputs the scenario asks for at one evaluation. */
interface WorldInputs {
  readonly repFactions: readonly SleevesRepFaction[];
  readonly savingFor: SavingFor;
  readonly playerFaction: string | null;
  /** Whether the test pinned `playerFaction` for this evaluation (viaMain validates it). */
  readonly playerFactionPinned: boolean;
}

/**
 * The requested coordination inputs per evaluation, after `worldChanges`
 * (a change keeps every field it does not name).
 */
function inputsByEvaluation(options: SleevesScenarioOptions, count: number): WorldInputs[] {
  const out: WorldInputs[] = [];
  let current: WorldInputs = {
    repFactions: options.repFactions ?? [],
    savingFor: options.savingFor ?? null,
    playerFaction: options.playerFaction ?? null,
    playerFactionPinned: options.playerFaction !== undefined,
  };
  for (let index = 0; index < count; index += 1) {
    let pinned = index === 0 ? current.playerFactionPinned : false;
    for (const change of options.worldChanges ?? []) {
      if (change.atEvaluation !== index) continue;
      const next: Writable<WorldInputs> = { ...current };
      if (change.repFactions !== undefined) next.repFactions = change.repFactions;
      if ("savingFor" in change) next.savingFor = change.savingFor ?? null;
      if ("playerFaction" in change) {
        next.playerFaction = change.playerFaction ?? null;
        pinned = true;
      }
      current = next;
    }
    current = { ...current, playerFactionPinned: pinned };
    out.push(current);
  }
  return out;
}

/**
 * `viaMain` planner world: the factions, catalogue and config priorities that
 * make the real planner (`planProgression` → `decide`) and `buildCoordination`
 * produce the requested `repFactions`, `savingFor` and `playerFaction`, plus
 * the per-evaluation fake mutations that move between them.
 *
 * - A rep entry with an augmentation: its faction sells that augmentation at
 *   `targetRep`; the faction's reputation is set to `currentRep` while the
 *   entry is listed. When it leaves the list the goal is met and the
 *   augmentation counts as owned (installed), so it never becomes a purchase.
 * - A rep entry without an augmentation: `factions.repTargets[faction]`; when
 *   it leaves the list the reputation is raised to the target.
 * - `savingFor`: a dedicated seller faction (rep requirement 0) that is a
 *   member only while the saving is requested. The augmentation leads the
 *   priority and `keepReserve` makes it unaffordable: "afford X at P". H3
 *   sets `savingFor` only while money < price, so at such an evaluation a
 *   wallet at or above the price is lowered to price − 1 (`money` is the
 *   starting wallet).
 * - Faction priority is the order of first appearance, so the planner's queue
 *   order is the list order. A requested state outside this model throws.
 */
interface PlannerWorld {
  readonly factions: FixtureFaction[];
  readonly augmentations: FixtureAugmentation[];
  readonly augmentationPriority: string[];
  readonly factionPriority: string[];
  readonly repTargets: Record<string, number>;
  /** Move the fake to evaluation `index`'s inputs; returns any wallet adjustment. */
  readonly apply: (fake: FakeNsHandle, index: number) => WalletAdjustment | null;
}

/** A viaMain wallet change made so the planner can emit a requested `savingFor`. */
export interface WalletAdjustment {
  readonly evaluation: number;
  readonly from: number;
  readonly to: number;
  readonly reason: string;
}

const sellerFaction = (augmentation: string): string => `Seller of ${augmentation}`;

function plannerWorld(
  options: SleevesScenarioOptions,
  inputs: readonly WorldInputs[],
): PlannerWorld {
  const fail = (index: number, why: string): never => {
    throw new Error(`runSleevesScenario viaMain: evaluation ${index}: ${why}`);
  };
  // Rep goals by faction, in order of first appearance.
  const goals = new Map<string, { augmentation: string | null; targetRep: number }>();
  const firstSeen = new Map<string, number>();
  const savings = new Map<string, number>();
  inputs.forEach((input, index) => {
    for (const entry of input.repFactions) {
      const known = goals.get(entry.faction);
      if (known === undefined) {
        goals.set(entry.faction, { augmentation: entry.augmentation, targetRep: entry.targetRep });
        firstSeen.set(entry.faction, index);
      } else if (known.augmentation !== entry.augmentation || known.targetRep !== entry.targetRep) {
        fail(index, `rep goal of ${entry.faction} changed; one goal per faction is supported`);
      }
      if (entry.currentRep >= entry.targetRep) {
        fail(index, `${entry.faction} is listed with its goal already met`);
      }
    }
    if (input.savingFor !== null) {
      const price = savings.get(input.savingFor.name);
      if (price !== undefined && price !== input.savingFor.price) {
        fail(index, `price of ${input.savingFor.name} changed`);
      }
      savings.set(input.savingFor.name, input.savingFor.price);
    }
  });
  const factionPriority = [...goals.keys()];

  // Every goal is listed from evaluation 0 and, once met, never returns.
  for (const [faction, first] of firstSeen) {
    if (first > 0) {
      fail(first, `${faction} first appears after evaluation 0; goals cannot be added mid-run`);
    }
    let met = false;
    inputs.forEach((input, index) => {
      const isListed = input.repFactions.some((entry) => entry.faction === faction);
      if (met && isListed) fail(index, `${faction} returns after its goal was met`);
      met ||= !isListed;
    });
  }
  inputs.forEach((input, index) => {
    const listed = new Set(input.repFactions.map((entry) => entry.faction));
    const order = input.repFactions.map((entry) => entry.faction);
    const expected = factionPriority.filter((faction) => listed.has(faction));
    if (order.join("\u0000") !== expected.join("\u0000")) {
      fail(
        index,
        `repFactions order ${order.join(",")} is not planner order ${expected.join(",")}`,
      );
    }
    // The planner's head: with nothing to save for, the first unmet augmentation
    // goal is worked by the player (rep phase); with only config targets, the
    // first by priority. Saving puts the plan in its money phase (no work).
    const head = input.repFactions[0];
    if (input.savingFor === null && head !== undefined && head.augmentation === null) {
      if (input.repFactions.some((entry) => entry.augmentation !== null)) {
        fail(index, "an augmentation goal ranks before a config target; list it first");
      }
    }
    const player = input.savingFor === null && head !== undefined ? head.faction : null;
    if (input.playerFactionPinned && input.playerFaction !== player) {
      fail(
        index,
        `playerFaction ${String(input.playerFaction)} cannot come from the planner (it works ${String(player)})`,
      );
    }
  });

  const sleeveFactions = new Map((options.factions ?? []).map((f) => [f.name, f]));
  const initial = new Map((inputs[0]?.repFactions ?? []).map((e) => [e.faction, e.currentRep]));
  const factions: FixtureFaction[] = [];
  const augmentations: FixtureAugmentation[] = [];
  const repTargets: Record<string, number> = {};
  const repAugmentations: string[] = [];
  for (const name of new Set([...sleeveFactions.keys(), ...goals.keys()])) {
    const goal = goals.get(name);
    const sells: string[] = [];
    if (goal?.augmentation != null) {
      sells.push(goal.augmentation);
      repAugmentations.push(goal.augmentation);
      augmentations.push({
        name: goal.augmentation,
        price: REP_AUG_PRICE,
        repReq: goal.targetRep,
        prereqs: [],
      });
    } else if (goal !== undefined) {
      repTargets[name] = goal.targetRep;
    }
    factions.push({
      name,
      rep: initial.get(name) ?? 0,
      favor: 0,
      invited: sleeveFactions.get(name)?.member ?? true,
      augmentations: sells,
    });
  }
  for (const [name, price] of savings) {
    factions.push({
      name: sellerFaction(name),
      rep: 0,
      favor: 0,
      invited: false,
      augmentations: [name],
    });
    augmentations.push({ name, price, repReq: 0, prereqs: [] });
  }

  const installed = new Set<string>();
  const apply = (fake: FakeNsHandle, index: number): WalletAdjustment | null => {
    const input = inputs[index];
    if (input === undefined) return null;
    const listed = new Map(input.repFactions.map((entry) => [entry.faction, entry]));
    for (const [faction, goal] of goals) {
      const entry = listed.get(faction);
      if (entry !== undefined) {
        fake.mutate.setFaction(faction, { rep: entry.currentRep });
      } else if (goal.augmentation === null) {
        // The goal was met since it was last listed.
        fake.mutate.setFaction(faction, { rep: goal.targetRep });
      } else if (!installed.has(goal.augmentation)) {
        installed.add(goal.augmentation);
        fake.mutate.setInstalled([goal.augmentation]);
      }
    }
    for (const name of savings.keys()) {
      const active = input.savingFor?.name === name;
      fake.mutate.setFaction(sellerFaction(name), { invited: active, member: active });
    }
    // The planner saves only while the wallet is below the price (H3,
    // `decide.ts` `unaffordableAugmentation`): a requested saving lowers the
    // wallet to just below it. The adjustment is reported in the result
    // (`walletAdjustments`), and the coordination check after main's tick
    // proves the planner then emitted exactly the requested `savingFor`.
    const wallet = fake.ns.getPlayer().money;
    if (input.savingFor !== null && wallet >= input.savingFor.price) {
      const to = Math.max(0, input.savingFor.price - 1);
      fake.mutate.setMoney(to);
      return {
        evaluation: index,
        from: wallet,
        to,
        reason: `savingFor ${input.savingFor.name} at ${input.savingFor.price}: the planner saves only while money < price`,
      };
    }
    return null;
  };

  return {
    factions,
    augmentations,
    augmentationPriority: [...savings.keys(), ...repAugmentations],
    factionPriority,
    repTargets,
    apply,
  };
}

/** Wrap `fake.ns` so every sleeve write and purchase, and every exec, is recorded. */
function createRecorder(fake: FakeNsHandle) {
  const start = fake.clock.now();
  const atSec = (): number => (fake.clock.now() - start) / MS_PER_SECOND;
  const money = (): number => fake.ns.getPlayer().money;
  const writes: Writable<SleevesScenarioResult["writes"][number]>[] = [];
  const purchases: Writable<SleevesScenarioResult["purchases"][number]>[] = [];
  const moneyTrace: number[] = [];
  const execCalls: Writable<SleevesScenarioResult["execCalls"][number]>[] = [];
  const tasksByEvaluation: TaskKey[][] = [];
  const moneyByEvaluation: number[] = [];
  const statusByEvaluation: SleevesStatus[] = [];
  const counter = { evaluation: 0 };

  const rawSleeve = fake.ns.sleeve as unknown as Record<string, unknown>;
  const sleeve = new Proxy(rawSleeve, {
    get(target, prop, receiver) {
      const member: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop !== "string" || typeof member !== "function") {
        return member;
      }
      const isWrite = WRITE_CALLS.has(prop);
      const kind = PURCHASE_KINDS[prop];
      if (!isWrite && kind === undefined) {
        return member;
      }
      return (...args: unknown[]): unknown => {
        const before = money();
        const evaluation = counter.evaluation;
        let result: unknown;
        try {
          result = (member as (...a: unknown[]) => unknown).apply(target, args);
        } catch (error) {
          if (isWrite) {
            writes.push({
              atSec: atSec(),
              evaluation,
              sleeve: args[0] as number,
              call: prop,
              args,
              result: `throw: ${error instanceof Error ? error.message : String(error)}`,
            });
          }
          throw error;
        }
        if (isWrite) {
          writes.push({
            atSec: atSec(),
            evaluation,
            sleeve: args[0] as number,
            call: prop,
            args,
            result,
          });
        }
        const ok =
          result === true ||
          (typeof result === "object" &&
            result !== null &&
            (result as { success?: unknown }).success === true);
        if (kind !== undefined && ok) {
          const after = money();
          purchases.push({
            atSec: atSec(),
            evaluation,
            kind,
            sleeve: kind === "sleeve" ? null : (args[0] as number),
            what:
              kind === "aug"
                ? String(args[1])
                : kind === "memory"
                  ? `+${String(args[1])} memory`
                  : kind === "travel"
                    ? String(args[1])
                    : "new sleeve",
            cost: before - after,
            balanceAfter: after,
          });
        }
        if (isWrite || kind !== undefined) {
          moneyTrace.push(money());
        }
        return result;
      };
    },
  });
  // One proxy serves both main (`NsPort`) and the worker (`SleeveWorkerPort`).
  const ns = new Proxy(fake.ns as unknown as NsPort & SleeveWorkerPort, {
    get(target, prop, receiver) {
      if (prop === "sleeve") {
        return sleeve;
      }
      if (prop === "exec") {
        return (script: string, host: string, threads?: number, ...args: unknown[]): number => {
          execCalls.push({ script, host, threads: threads ?? 1 });
          return target.exec(script, host, threads, ...args);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  /** Record the end of one worker evaluation. */
  const capture = (): void => {
    tasksByEvaluation.push(fake.inspect().sleeves.sleeves.map((s) => s.task));
    moneyByEvaluation.push(money());
    const file = parseJson<{ status: SleevesStatus }>(fake, SLEEVES_PATH);
    if (file !== undefined) statusByEvaluation.push(file.status);
    moneyTrace.push(money());
  };
  const result = (walletAdjustments: readonly WalletAdjustment[] = []): SleevesScenarioResult => {
    const sleevesFile = parseJson<{ state: unknown; status: SleevesStatus }>(fake, SLEEVES_PATH);
    return {
      writes,
      purchases,
      moneyTrace,
      sleeveCalls: fake.counters.sleeveCalls,
      factionWorkThrows: fake.counters.factionWorkThrows,
      execCalls,
      printLogs: fake.inspect().printLogs,
      sleevesFile:
        sleevesFile === undefined
          ? undefined
          : { state: sleevesFile.state, status: sleevesFile.status },
      statusByEvaluation,
      statusFile: parseJson(fake, STATUS_PATH),
      tasksByEvaluation,
      moneyByEvaluation,
      walletAdjustments,
    };
  };
  return { ns, counter, capture, result };
}

/** Player actions and the prestige reset that fall due by evaluation `index`. */
function createTimeline(options: SleevesScenarioOptions, fake: FakeNsHandle) {
  const pendingActions = [...(options.playerActions ?? [])].sort((a, b) => a.atSec - b.atSec);
  let resetPending = options.resetAtSec !== undefined;
  return (index: number): void => {
    const t = index * RUN_EVAL_SEC;
    for (const change of options.worldChanges ?? []) {
      if (change.atEvaluation === index && change.contractCounts !== undefined) {
        fake.mutate.setSleeveWorld({ contractCounts: { ...change.contractCounts } });
      }
    }
    while (pendingActions.length > 0 && (pendingActions[0]?.atSec ?? Infinity) <= t) {
      const action = pendingActions.shift();
      if (action !== undefined) fake.mutate.setSleeveTask(action.sleeve, action.task);
    }
    if (resetPending && (options.resetAtSec ?? Infinity) <= t) {
      resetPending = false;
      fake.mutate.setResetInfo({ lastAugReset: fake.clock.now(), prestige: true });
    }
  };
}

function scenarioConfig(base: Config, overlay: SleevesConfigOverlay | undefined): Config {
  const preset = applyPreset(base, "balanced") as Config;
  return { ...preset, sleeves: deepMerge(preset.sleeves, overlay ?? {}) };
}

/**
 * Worker mode: drive the production worker loop (`runSleevesWorker` →
 * `runSleevesOnce`) for `options.evaluations` evaluations, 60 s apart on the
 * fake clock. Coordination (`savingFor`, `repFactions`, `playerFaction`) is
 * injected into `/data/status.json`, fresh before every evaluation.
 */
async function runWorkerMode(options: SleevesScenarioOptions): Promise<SleevesScenarioResult> {
  const fixture = withSleeveWorld(loadBn1Fixture("fresh"), fixtureWorld(options));
  const fake = createFakeNs({ fixture });
  fake.mutate.setMoney(options.money);
  const config = scenarioConfig(fixture.config, options.config);
  fake.fs.seed(CONFIG_PATH, JSON.stringify(config));

  const recorder = createRecorder(fake);
  const timeline = createTimeline(options, fake);
  const inputs = inputsByEvaluation(options, Math.max(options.evaluations, 1));

  const prepare = (index: number): void => {
    timeline(index);
    const input = inputs[Math.min(index, inputs.length - 1)];
    const now = fake.clock.now();
    fake.fs.seed(
      STATUS_PATH,
      JSON.stringify({
        updatedAt: now,
        coordination: {
          at: now,
          savingFor: input?.savingFor ?? null,
          repFactions: input?.repFactions ?? [],
          playerFaction: input?.playerFaction ?? null,
        },
      }),
    );
  };

  const ns = new Proxy(recorder.ns as SleeveWorkerPort, {
    get(target, prop, receiver) {
      if (prop === "sleep") {
        // The worker sleeping between evaluations is game time passing.
        return async (ms: number): Promise<void> => {
          recorder.capture();
          recorder.counter.evaluation += 1;
          await fake.clock.advance(ms);
          if (options.processModel === true) {
            fake.advanceSleeves(Math.round(ms / MS_PER_SECOND));
          }
          prepare(recorder.counter.evaluation);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  if (options.evaluations > 0) {
    prepare(0);
    await runSleevesWorker(ns, { maxCycles: options.evaluations, now: () => fake.clock.now() });
    recorder.capture();
  }
  return recorder.result();
}

/** The coordination the planner must write for one viaMain evaluation. */
export interface ExpectedCoordination {
  readonly savingFor: SavingFor;
  readonly repFactions: readonly SleevesRepFaction[];
  readonly playerFaction: string | null;
}

/** The planner's coordination for requested inputs (see `plannerWorld`). */
function expectedCoordination(input: WorldInputs): ExpectedCoordination {
  const head = input.repFactions[0];
  return {
    savingFor: input.savingFor,
    repFactions: input.repFactions,
    playerFaction: input.savingFor === null && head !== undefined ? head.faction : null,
  };
}

const describeCoordination = (value: unknown): string => JSON.stringify(value) ?? "undefined";

/**
 * Why the coordination main wrote at a tick is not the requested one, or
 * `null` when it matches. `expected === null` means no coordination may be
 * written (`sleeves.enabled` false). The worker must never run on anything
 * else: a stale `at` (not this tick's `updatedAt` and clock) or different
 * inputs would make it evaluate a state the scenario did not ask for.
 */
export function coordinationMismatch(
  status: { readonly updatedAt: number; readonly coordination?: SleevesCoordination | undefined },
  expected: ExpectedCoordination | null,
  now: number,
): string | null {
  const actual = status.coordination;
  if (expected === null) {
    return actual === undefined
      ? null
      : `coordination written while sleeves are disabled: ${describeCoordination(actual)}`;
  }
  if (actual === undefined) {
    return "main wrote no coordination";
  }
  if (actual.at !== status.updatedAt || actual.at !== now) {
    return `coordination is stale: at=${actual.at}, status.updatedAt=${status.updatedAt}, now=${now}`;
  }
  const fields: readonly (keyof ExpectedCoordination)[] = [
    "savingFor",
    "repFactions",
    "playerFaction",
  ];
  for (const field of fields) {
    const want = describeCoordination(normalise(field, expected[field]));
    const got = describeCoordination(normalise(field, actual[field]));
    if (want !== got) {
      return `coordination.${field} is ${got}, requested ${want}`;
    }
  }
  // Reputation is progress the game moves on its own: faction work (the
  // player's or a sleeve's) accrues it between the driver setting it and
  // main observing it. It may only have grown, and the goal must still be unmet.
  for (const [index, want] of expected.repFactions.entries()) {
    const got = actual.repFactions[index];
    if (got === undefined) continue; // the identity check above already failed
    if (!(got.currentRep >= want.currentRep && got.currentRep < want.targetRep)) {
      return (
        `coordination.repFactions[${index}] (${want.faction}) currentRep ${got.currentRep} ` +
        `is outside [requested ${want.currentRep}, target ${want.targetRep})`
      );
    }
  }
  return null;
}

/**
 * Key-order independent JSON shape of one coordination field. A rep goal is
 * compared by identity (faction, target, augmentation); its `currentRep` is
 * checked as a range in `coordinationMismatch`.
 */
function normalise(field: keyof ExpectedCoordination, value: unknown): unknown {
  if (field === "savingFor") {
    const saving = value as SavingFor;
    return saving === null ? null : { name: saving.name, price: saving.price };
  }
  if (field === "repFactions") {
    return (value as readonly SleevesRepFaction[]).map((entry) => ({
      faction: entry.faction,
      targetRep: entry.targetRep,
      augmentation: entry.augmentation,
    }));
  }
  return value;
}

/**
 * The three sides of a viaMain run that can throw, each wrapped once at its
 * boundary:
 * - `main_tick`: main's own tick inside `runOrchestrator` (its crash hook,
 *   `runTick`, the coordination check);
 * - `worker_evaluation`: the `runSleevesOnce` call in the post-tick sleep;
 * - `driver_after_tick`: the rest of the post-tick sleep (trace capture, game
 *   time, the process model, the next instant's timeline and planner world).
 *   Also the driver's preparation of instant 0, before main's first tick.
 */
export type ViaMainPhase = "main_tick" | "worker_evaluation" | "driver_after_tick";

/** Where and why a viaMain run failed, tagged with the phase that threw. */
export interface ViaMainPhaseFailure {
  readonly phase: ViaMainPhase;
  /** The main tick the phase belongs to (for the driver: the instant it prepared). */
  readonly tick: number;
  /** `worker_evaluation`: the failing evaluation; otherwise the last completed one, or `null`. */
  readonly evaluation: number | null;
  readonly message: string;
}

/** The reason text of a phase failure; only `main_tick` says "main crashed". */
export function viaMainPhaseReason(failure: ViaMainPhaseFailure): string {
  switch (failure.phase) {
    case "main_tick":
      return `main crashed: ${failure.message}`;
    case "worker_evaluation":
      return `worker evaluation ${failure.evaluation ?? failure.tick} failed (main did not crash): ${failure.message}`;
    case "driver_after_tick": {
      const after =
        failure.evaluation === null
          ? `before any worker evaluation`
          : `after evaluation ${failure.evaluation}`;
      return `scenario driver failed ${after} (main did not crash): ${failure.message}`;
    }
  }
}

/**
 * An error crossing a viaMain phase boundary, carrying its phase tag. Its
 * message is the full `runSleevesScenario viaMain: tick N: <reason>` text.
 */
export class ViaMainPhaseError extends Error {
  readonly failure: ViaMainPhaseFailure;

  constructor(failure: ViaMainPhaseFailure, options?: { readonly cause?: unknown }) {
    super(
      `runSleevesScenario viaMain: tick ${failure.tick}: ${viaMainPhaseReason(failure)}`,
      options,
    );
    this.name = "ViaMainPhaseError";
    this.failure = failure;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Why a finished viaMain `runOrchestrator` run is not the requested one, or
 * `null`. A phase-tagged failure comes first and is reported with its own
 * phase's wording: the loop records a worker or driver throw as an
 * `exception` event too (both run inside its post-tick sleep), but main did
 * not crash. An exception event without a tag (only possible outside
 * `runViaMain`, which tags every exception) is main's. Otherwise a watchdog
 * stop, an early stop, or fewer ticks or worker evaluations than requested.
 */
export function mainRunFailure(
  run: Pick<OrchestratorRun, "ticks" | "stoppedBecause" | "events">,
  requested: { readonly ticks: number; readonly evaluations: number },
  workerEvaluations: number,
  failure?: ViaMainPhaseFailure,
): string | null {
  if (failure !== undefined) {
    return viaMainPhaseReason(failure);
  }
  const crash = run.events.find((event) => event.type === "exception");
  if (crash !== undefined && crash.type === "exception") {
    return `main crashed: ${crash.message}`;
  }
  if (run.stoppedBecause !== "maxTicks") {
    return `main stopped early (${run.stoppedBecause}) after ${run.ticks} of ${requested.ticks} ticks`;
  }
  if (run.ticks !== requested.ticks) {
    return `main ran ${run.ticks} of ${requested.ticks} ticks`;
  }
  if (workerEvaluations !== requested.evaluations) {
    return `the worker ran ${workerEvaluations} of ${requested.evaluations} evaluations`;
  }
  return null;
}

/**
 * `viaMain`: one `runOrchestrator` tick per evaluation (launch, real planner,
 * `status.coordination`), then the worker evaluation via `runSleevesOnce` at
 * the same instant, reading the coordination main just wrote. `mainTicks`
 * extends the run with main-only ticks.
 *
 * Fail loud (Iron Law 10): after every evaluation tick the coordination main
 * wrote must be this tick's and equal the requested one, or the run stops
 * before the worker evaluates; any exception (even one the watchdog would
 * restart from), a watchdog stop, an early stop or a short run throws with
 * the tick and the reason instead of returning a partial trace.
 *
 * Attribution is by phase, set at each boundary: `phase` names the side that
 * is running, and every throw inside the post-tick sleep is wrapped once in a
 * `ViaMainPhaseError` for its own phase. An `exception` event from the loop
 * is therefore main's only when it arrives while the main-tick phase runs.
 */
async function runViaMain(options: SleevesScenarioOptions): Promise<SleevesScenarioResult> {
  const evaluations = options.evaluations;
  const ticks = Math.max(evaluations, options.mainTicks ?? 0);
  const inputs = inputsByEvaluation(options, Math.max(evaluations, 1));
  const planner = plannerWorld(options, inputs);
  const base = loadBn1Fixture("sf4");
  const sleeveAccess = options.bitNode === 10 || (options.sourceFile10 ?? 0) > 0;
  const quiet: Bn1Fixture = {
    // A quiet world for main: no servers to root or buy, a home of exactly
    // `homeFreeRam` GB, and the planner factions and catalogue above.
    ...base,
    servers: [],
    home: { ...base.home, neighbors: [], maxRam: options.homeFreeRam ?? DEFAULT_HOME_RAM },
    player: { ...base.player, money: options.money },
    factions: planner.factions,
    augmentations: planner.augmentations,
  };
  // Without SF10 and outside BN10 the save has no sleeve world at all.
  const fixture =
    sleeveAccess || options.sleeves.length > 0
      ? withSleeveWorld(quiet, fixtureWorld(options))
      : quiet;
  const fake = createFakeNs({
    fixture,
    scriptRam: { [SLEEVES_WORKER_SCRIPT]: SLEEVES_WORKER_RAM },
  });
  // The game has the bundled worker on home after a push.
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled sleeves worker");
  for (const faction of options.factions ?? []) {
    if (faction.member) fake.mutate.setFaction(faction.name, { invited: true, member: true });
  }

  const scenario = scenarioConfig(fixture.config, options.config);
  const config: Config = {
    ...scenario,
    // Only sleeves are under test: no contracts worker, no stock or hacknet spending.
    contracts: { ...scenario.contracts, enabled: false },
    stocks: { ...scenario.stocks, enabled: false },
    hacknet: { ...scenario.hacknet, enabled: false },
    augmentations: {
      ...scenario.augmentations,
      priority: planner.augmentationPriority,
      keepReserve: MAIN_KEEP_RESERVE,
    },
    factions: {
      ...scenario.factions,
      priority: planner.factionPriority,
      repTargets: planner.repTargets,
    },
  };
  fake.fs.seed(CONFIG_PATH, JSON.stringify(config));

  const recorder = createRecorder(fake);
  const timeline = createTimeline(options, fake);
  const walletAdjustments: WalletAdjustment[] = [];
  const prepare = (index: number): void => {
    timeline(index);
    if (index < evaluations) {
      const adjustment = planner.apply(fake, index);
      if (adjustment !== null) walletAdjustments.push(adjustment);
    }
  };
  const fail = (at: number, why: string): Error =>
    new Error(`runSleevesScenario viaMain: tick ${at}: ${why}`);
  const sleevesEnabled = config.sleeves.enabled;

  let state: SleevesState | undefined;
  let printedWarnings: string | undefined;
  let tick = 0;
  let workerEvaluations = 0;
  // The side running right now; the loop's `exception` events are classified by it.
  let phase: ViaMainPhase = "driver_after_tick";
  // The first failure of the run, tagged with its phase; nothing runs after it.
  let failure: ViaMainPhaseError | undefined;
  let mismatch: Error | undefined;
  const lastEvaluation = (): number | null =>
    workerEvaluations === 0 ? null : workerEvaluations - 1;

  /**
   * Run one boundary's body under its phase tag: a throw is wrapped once in
   * a `ViaMainPhaseError` for that phase (an already-tagged error passes
   * through), recorded as the run's failure, and rethrown.
   */
  const inPhase = <T>(tagged: Exclude<ViaMainPhase, "main_tick">, body: () => T): T => {
    phase = tagged;
    try {
      return body();
    } catch (error) {
      const wrapped =
        error instanceof ViaMainPhaseError
          ? error
          : new ViaMainPhaseError(
              {
                phase: tagged,
                tick,
                evaluation: tagged === "worker_evaluation" ? tick : lastEvaluation(),
                message: errorMessage(error),
              },
              { cause: error },
            );
      failure ??= wrapped;
      throw wrapped;
    }
  };

  // Instant 0 is prepared before main's first tick: a throw here is the driver's.
  inPhase("driver_after_tick", () => prepare(0));
  phase = "main_tick";
  const run = await runOrchestrator({
    ns: recorder.ns,
    config,
    runId: RUN_ID,
    now: () => fake.clock.now(),
    maxTicks: ticks,
    tickDelayMs: RUN_EVAL_SEC * MS_PER_SECOND,
    executor: createActionExecutor(recorder.ns, { config }),
    ...(options.mainShouldCrash === undefined ? {} : { shouldCrash: options.mainShouldCrash }),
    onEvent: (event) => {
      if (event.type !== "exception" || failure !== undefined) return;
      // A throw from the worker or the driver is already tagged by `inPhase`
      // before the loop's catch emits this; one arriving while the main-tick
      // phase runs is main's own crash.
      failure = new ViaMainPhaseError({
        phase,
        tick,
        evaluation: phase === "worker_evaluation" ? tick : lastEvaluation(),
        message: event.message,
      });
    },
    // After every completed tick, before the worker runs: main must have
    // written exactly the requested coordination for this instant.
    stopWhen: ({ status }) => {
      if (tick >= evaluations) return false;
      const input = inputs[tick];
      const expected = !sleevesEnabled || input === undefined ? null : expectedCoordination(input);
      const why = coordinationMismatch(status, expected, fake.clock.now());
      if (why === null) return false;
      mismatch = fail(tick, why);
      return true;
    },
    // Called after every tick: the worker evaluates against the status main
    // just wrote, then game time passes until the next tick. The loop also
    // calls it for the watchdog's restart pause after a crash: that is never
    // game time to evaluate in, so it throws the tagged failure out of
    // `runOrchestrator`, worded for whichever phase failed.
    sleep: async (ms: number): Promise<void> => {
      if (failure !== undefined) throw failure;
      if (tick < evaluations) {
        const cycle = inPhase("worker_evaluation", () =>
          runSleevesOnce(recorder.ns, config, fake.clock.now(), {
            ...(state === undefined ? {} : { state }),
            ...(printedWarnings === undefined ? {} : { printedWarnings }),
          }),
        );
        state = cycle.state;
        printedWarnings = cycle.printedWarnings;
        workerEvaluations += 1;
        inPhase("driver_after_tick", () => {
          recorder.capture();
          recorder.counter.evaluation += 1;
        });
      }
      phase = "driver_after_tick";
      tick += 1;
      try {
        await fake.clock.advance(ms);
      } catch (error) {
        inPhase("driver_after_tick", () => {
          throw error;
        });
      }
      inPhase("driver_after_tick", () => {
        if (options.processModel === true && sleeveAccess) {
          fake.advanceSleeves(Math.round(ms / MS_PER_SECOND));
        }
        prepare(tick);
      });
      // Back in the loop: the next throw before the next sleep is main's.
      phase = "main_tick";
    },
  });
  if (failure !== undefined) {
    throw failure;
  }
  if (mismatch !== undefined) {
    throw mismatch;
  }
  const reason = mainRunFailure(run, { ticks, evaluations }, workerEvaluations);
  if (reason !== null) {
    throw fail(run.ticks, reason);
  }
  return recorder.result(walletAdjustments);
}

/**
 * Run one sleeves scenario: the worker loop alone (default) or main and the
 * worker together (`viaMain`). See the file header for both contracts.
 */
export async function runSleevesScenario(
  options: SleevesScenarioOptions,
): Promise<SleevesScenarioResult> {
  return options.viaMain === true ? runViaMain(options) : runWorkerMode(options);
}
