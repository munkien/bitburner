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
 * simulated second between evaluations.
 *
 * `viaMain` (driving `runOrchestrator` for launch and real coordination) is
 * job S5's and rejects until then.
 */

import { applyPreset, deepMerge } from "bitburner4-config-schema";
import { CONFIG_PATH } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import { STATUS_PATH } from "../orchestrator/ledger.ts";
import { SLEEVES_PATH } from "../sleeves/state.ts";
import type {
  SleevePhase,
  SleevesConfigOverlay,
  SleevesRepFaction,
  SleevesStatus,
  SleeveWorkerPort,
  TaskKey,
} from "../sleeves/types.ts";
import { runSleevesWorker } from "../sleeves/worker.ts";
import { createFakeNs, type FakeNsHandle } from "../testing/fakeNs.ts";
import {
  loadBn1Fixture,
  withSleeveWorld,
  type FixtureSleeve,
  type FixtureSleeveWorld,
} from "../testing/fixtures.ts";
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

const RUN_EVAL_SEC = 60;
const MS_PER_SECOND = 1000;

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

/**
 * Drive the production worker loop (`runSleevesWorker` → `runSleevesOnce`)
 * over the fail-loud fake for `options.evaluations` evaluations, 60 s apart on
 * the fake clock. Coordination (`savingFor`, `repFactions`, `playerFaction`) is
 * injected into `/data/status.json`, fresh before every evaluation.
 */
export async function runSleevesScenario(
  options: SleevesScenarioOptions,
): Promise<SleevesScenarioResult> {
  if (options.viaMain === true) {
    throw new Error("runSleevesScenario: viaMain is not implemented until S5");
  }
  const fixture = withSleeveWorld(loadBn1Fixture("fresh"), fixtureWorld(options));
  const fake = createFakeNs({ fixture });
  fake.mutate.setMoney(options.money);
  const preset = applyPreset(fixture.config, "balanced") as Config;
  const config: Config = {
    ...preset,
    sleeves: deepMerge(preset.sleeves, options.config ?? {}),
  };
  fake.fs.seed(CONFIG_PATH, JSON.stringify(config));

  const start = fake.clock.now();
  const atSec = (): number => (fake.clock.now() - start) / MS_PER_SECOND;
  const money = (): number => fake.ns.getPlayer().money;
  let evaluation = 0;
  const writes: Writable<SleevesScenarioResult["writes"][number]>[] = [];
  const purchases: Writable<SleevesScenarioResult["purchases"][number]>[] = [];
  const moneyTrace: number[] = [];
  const tasksByEvaluation: TaskKey[][] = [];
  const statusByEvaluation: SleevesStatus[] = [];

  // World inputs the driver changes over time.
  let repFactions: readonly SleevesRepFaction[] = options.repFactions ?? [];
  let savingFor = options.savingFor ?? null;
  let playerFaction = options.playerFaction ?? null;
  const pendingActions = [...(options.playerActions ?? [])].sort((a, b) => a.atSec - b.atSec);
  let resetPending = options.resetAtSec !== undefined;

  const prepare = (index: number): void => {
    const t = index * RUN_EVAL_SEC;
    for (const change of options.worldChanges ?? []) {
      if (change.atEvaluation !== index) continue;
      if (change.contractCounts !== undefined) {
        fake.mutate.setSleeveWorld({ contractCounts: { ...change.contractCounts } });
      }
      if (change.repFactions !== undefined) repFactions = change.repFactions;
      if ("savingFor" in change) savingFor = change.savingFor ?? null;
      if ("playerFaction" in change) playerFaction = change.playerFaction ?? null;
    }
    while (pendingActions.length > 0 && (pendingActions[0]?.atSec ?? Infinity) <= t) {
      const action = pendingActions.shift();
      if (action !== undefined) fake.mutate.setSleeveTask(action.sleeve, action.task);
    }
    if (resetPending && (options.resetAtSec ?? Infinity) <= t) {
      resetPending = false;
      fake.mutate.setResetInfo({ lastAugReset: fake.clock.now(), prestige: true });
    }
    const now = fake.clock.now();
    fake.fs.seed(
      STATUS_PATH,
      JSON.stringify({
        updatedAt: now,
        coordination: { at: now, savingFor, repFactions, playerFaction },
      }),
    );
  };
  const capture = (): void => {
    tasksByEvaluation.push(fake.inspect().sleeves.sleeves.map((s) => s.task));
    const file = parseJson<{ status: SleevesStatus }>(fake, SLEEVES_PATH);
    if (file !== undefined) statusByEvaluation.push(file.status);
    moneyTrace.push(money());
  };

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
  const ns = new Proxy(fake.ns as unknown as SleeveWorkerPort, {
    get(target, prop, receiver) {
      if (prop === "sleeve") {
        return sleeve;
      }
      if (prop === "sleep") {
        // The worker sleeping between evaluations is game time passing.
        return async (ms: number): Promise<void> => {
          capture();
          evaluation += 1;
          await fake.clock.advance(ms);
          if (options.processModel === true) {
            fake.advanceSleeves(Math.round(ms / MS_PER_SECOND));
          }
          prepare(evaluation);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  if (options.evaluations > 0) {
    prepare(0);
    await runSleevesWorker(ns, { maxCycles: options.evaluations, now: () => fake.clock.now() });
    capture();
  }

  const sleevesFile = parseJson<{ state: unknown; status: SleevesStatus }>(fake, SLEEVES_PATH);
  return {
    writes,
    purchases,
    moneyTrace,
    sleeveCalls: fake.counters.sleeveCalls,
    factionWorkThrows: fake.counters.factionWorkThrows,
    execCalls: [],
    printLogs: fake.inspect().printLogs,
    sleevesFile:
      sleevesFile === undefined
        ? undefined
        : { state: sleevesFile.state, status: sleevesFile.status },
    statusByEvaluation,
    statusFile: parseJson(fake, STATUS_PATH),
    tasksByEvaluation,
  };
}
