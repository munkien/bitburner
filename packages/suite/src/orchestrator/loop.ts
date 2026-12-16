import type { Config } from "../config/types.ts";
import type { NsPort } from "./ns.ts";
import { observe } from "./observe.ts";
import { decide } from "./decide.ts";
import type { ActionExecutor, BatchLauncher, DestroyWorldDaemon } from "./act.ts";
import { createActionExecutor } from "./act.ts";
import {
  DEFAULT_BITNODE,
  LEDGER_PATH,
  STATUS_PATH,
  hasMilestone,
  loadLedger,
  persistLedger,
  withRunId,
} from "./ledger.ts";
import { createWatchdog, type WatchdogSnapshot } from "./watchdog.ts";
import { hacknetDecisionLine, hacknetStatusSummary } from "../hacknet/status.ts";
import type { HacknetExecution } from "../hacknet/execute.ts";
import { buildCoordination } from "../sleeves/coordination.ts";
import type {
  SleevesLaunchResult,
  SleevesLaunchState,
  SleevesStatusRecord,
} from "../sleeves/launch.ts";
import type { SleevesCoordination } from "../sleeves/types.ts";
import { stockStatusSummary } from "../stocks/status.ts";
import { stocksLedgerOrEmpty } from "../stocks/types.ts";
import type { AccessTier, StockDecision, StocksStatus } from "../stocks/types.ts";
import type { Recorder, RecorderEntry, RunSummaryInput } from "./recorder.ts";
import type {
  Action,
  Decision,
  HacknetStatusRecord,
  Ledger,
  Observation,
  OrchestratorEvent,
  Phase,
  RunState,
  Status,
} from "./types.ts";

export interface PreviousTick {
  readonly money: number;
  readonly at: number;
  readonly phase: Phase;
  /** The last `status.sleeves.state`, so a state line is printed on change only. */
  readonly sleevesState?: SleevesLaunchState;
}

export interface TickContext {
  readonly ns: NsPort;
  readonly config: Config;
  readonly ledger: Ledger;
  readonly runId: string;
  readonly tick: number;
  readonly now: number;
  readonly executor: ActionExecutor;
  readonly previous?: PreviousTick;
  /**
   * Loop-local timestamp of the last stock action set (never the pre-act
   * observation's balance). The orchestrator threads it between ticks so the
   * module runs at most once per `actEveryStockUpdates × msPerStockUpdate`.
   * Omitted (or undefined) means "act on this tick".
   */
  readonly lastStockActionAt?: number;
  /**
   * Loop-local copy of the latest `StockDecision.reason`. Threaded between
   * ticks so the status feed keeps the last explanation even on ticks where the
   * stocks module does not evaluate (`statusEveryTicks` cadence, stock-update
   * gating). Omitted before the first evaluation.
   */
  readonly stockReason?: string;
  /**
   * Milliseconds the loop sleeps before the next tick. Hacknet's overflow guard
   * keeps one interval of hash production below capacity (spec § 7.4 step 1).
   * Omitted means 0 (the next evaluation follows at once).
   */
  readonly tickDelayMs?: number;
}

export interface TickResult {
  readonly observation: Observation;
  readonly decision: Decision;
  readonly status: Status;
  readonly ledger: Ledger;
  readonly results: Awaited<ReturnType<ActionExecutor["execute"]>>["results"];
  readonly events: readonly OrchestratorEvent[];
  /**
   * Timestamp of the stock action set this tick, absent when the module did not
   * act (disabled or between stock updates). Feed it back as
   * `lastStockActionAt` on the next call.
   */
  readonly stockActionAt?: number;
  /**
   * The latest stock decision reason after this tick, absent when no evaluation
   * has produced one. Feed it back as `stockReason` to keep the status feed
   * populated between stock updates.
   */
  readonly stockReason?: string;
  /** What the Hacknet module executed this tick; absent when it is disabled. */
  readonly hacknet?: HacknetExecution;
}

/**
 * The Hacknet slice of `/data/status.json` (spec § 7.7). Node mode reports
 * `maxNumNodes() === Infinity`; it is written as `null` (unlimited) on
 * purpose, because JSON has no Infinity.
 */
export function hacknetStatusRecord(
  observation: Observation,
  decision: Decision,
  execution: HacknetExecution | undefined,
): HacknetStatusRecord | undefined {
  if (observation.hacknet === undefined) {
    return undefined;
  }
  const summary = hacknetStatusSummary(observation.hacknet, decision.hacknet, execution);
  return { ...summary, max: Number.isFinite(summary.max) ? summary.max : null };
}

/**
 * The one line emitted per stock evaluation (spec § 3.2). `actions` is the
 * planned action count and `reason` may be empty; the empty string is rendered
 * explicitly so `access`/`actions`/`reason` stay parseable by position.
 */
export function stocksDecisionLine(access: AccessTier, decision: StockDecision): string {
  return `stocks: decision access=${access} actions=${decision.actions.length} reason=${decision.reason ?? ""}`;
}

/**
 * Whether this tick falls on a stock update. The game advances the market every
 * `msPerStockUpdate`; acting more often would place several action sets inside
 * one update (anti-scenario 8). Reads/observations are allowed every tick: they
 * feed the status block without touching the market.
 */
function stocksActionDue(
  observation: Observation,
  config: Config,
  now: number,
  lastStockActionAt: number | undefined,
): boolean {
  const stocks = observation.stocks;
  if (stocks === undefined) {
    return false;
  }
  if (lastStockActionAt === undefined) {
    return true;
  }
  const msPerStockUpdate = stocks.msPerStockUpdate;
  if (
    msPerStockUpdate === undefined ||
    !Number.isFinite(msPerStockUpdate) ||
    msPerStockUpdate <= 0
  ) {
    // Unknown cadence: the safe choice is to evaluate every tick rather than
    // wait forever. The observation always carries the constant in production.
    return true;
  }
  const every = Math.max(1, Math.floor(config.stocks.actEveryStockUpdates));
  return now - lastStockActionAt >= every * msPerStockUpdate;
}

function baseThresholds(config: Config): Readonly<Record<string, number | string | boolean>> {
  return {
    reserve: config.spending.reserve,
    keepReserve: config.augmentations.keepReserve,
    augmentationCap: config.spending.augmentations.cap,
    minInstallCount: config.augmentations.minInstallCount,
    factionRepMode: config.factions.reputationPolicy.mode,
    maxCrashes: config.watchdog.maxCrashes,
    crashWindowMs: config.watchdog.crashWindowMs,
  };
}

export function buildStatus(
  runId: string,
  now: number,
  observation: Observation,
  decision: Decision,
  warnings: readonly string[],
  runState: RunState,
  incomePerSec: number,
  stocks?: StocksStatus,
  hacknet?: HacknetStatusRecord,
  sleeves?: {
    readonly coordination?: SleevesCoordination;
    readonly record?: SleevesStatusRecord;
  },
): Status {
  return {
    updatedAt: now,
    runId,
    phase: decision.phase,
    target: decision.target ?? "",
    hackingLevel: observation.player.hackingLevel,
    money: observation.player.money,
    incomePerSec,
    nextGoal: decision.nextGoal,
    thresholds: decision.thresholds,
    warnings: [...warnings],
    runState,
    ...(stocks === undefined ? {} : { stocks }),
    ...(hacknet === undefined ? {} : { hacknet }),
    ...(sleeves?.coordination === undefined ? {} : { coordination: sleeves.coordination }),
    ...(sleeves?.record === undefined ? {} : { sleeves: sleeves.record }),
    ...(observation.bitnode === undefined ? {} : { bitnode: observation.bitnode }),
  };
}

/**
 * The sleeves slices of `/data/status.json` (spec § 4.2, § 4.3): the launcher
 * record as `{ state, reason }`, and the coordination block while the module
 * is enabled. Whether it is enabled follows the launcher, which judges the
 * current `/data/config.json` and the per-BitNode override; on a reset tick (no
 * launch check) it follows the previous tick's launcher state, or main's base
 * config before the first check. `buildCoordination` is pure; a failure there is surfaced as a
 * warning and leaves coordination absent, which the worker reads as "paused".
 */
export function sleevesStatusSlices(
  observation: Observation,
  config: Config,
  ledger: Ledger,
  decision: Decision,
  launch: SleevesLaunchResult | undefined,
  previousState?: SleevesLaunchState,
): {
  readonly coordination?: SleevesCoordination;
  readonly record?: SleevesStatusRecord;
  readonly warning?: string;
} {
  const record = launch === undefined ? undefined : { state: launch.state, reason: launch.reason };
  const enabled =
    launch !== undefined
      ? launch.state !== "disabled"
      : previousState !== undefined
        ? previousState !== "disabled"
        : config.sleeves.enabled;
  if (!enabled) {
    return record === undefined ? {} : { record };
  }
  try {
    const coordination = buildCoordination(observation, config, ledger, decision);
    return { coordination, ...(record === undefined ? {} : { record }) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ...(record === undefined ? {} : { record }),
      warning: `sleeves: coordination unavailable: ${message}`,
    };
  }
}

/**
 * The one `sleeves: <state> — <reason>` line for `disabled`/`unavailable`,
 * printed only when the state changes (spec § 7.1 case 2). `not-launched` and
 * `launched` are printed by the launcher itself; `running` is quiet.
 */
export function sleevesStateLine(
  launch: SleevesLaunchResult | undefined,
  previousState: SleevesLaunchState | undefined,
): string | undefined {
  if (launch === undefined || launch.state === previousState) {
    return undefined;
  }
  if (launch.state !== "unavailable" && launch.state !== "disabled") {
    return undefined;
  }
  return `sleeves: ${launch.state} — ${launch.reason}`;
}

/** Write `/data/status.json`. Returns false rather than throwing. */
export function writeStatus(ns: Pick<NsPort, "write">, status: Status): boolean {
  try {
    ns.write(STATUS_PATH, `${JSON.stringify(status, null, 2)}\n`, "w");
    return true;
  } catch {
    return false;
  }
}

function incomeSince(observation: Observation, previous: PreviousTick | undefined): number {
  if (previous === undefined || observation.now <= previous.at) {
    return 0;
  }
  const seconds = (observation.now - previous.at) / 1000;
  return (observation.player.money - previous.money) / seconds;
}

/**
 * One observe → decide → act → persist cycle. Status is written before this
 * function returns, so a kill after the tick leaves an accurate status file.
 */
export async function runTick(context: TickContext): Promise<TickResult> {
  const stockLedger = stocksLedgerOrEmpty(context.ledger.stocks);
  const observation = observe(context.ns, {
    now: context.now,
    tick: context.tick,
    stocks: {
      enabled: context.config.stocks.enabled,
      shortsDisabled: stockLedger.shortsDisabled !== undefined,
      orderBookDisabled: stockLedger.orderBookDisabled !== undefined,
      reconcileOrders: (stockLedger.openOrders?.length ?? 0) > 0,
    },
    hacknet: context.config,
  });
  const stockActed = stocksActionDue(
    observation,
    context.config,
    context.now,
    context.lastStockActionAt,
  );
  const decision = decide(observation, context.config, context.ledger, {
    stocksActionDue: stockActed,
    secondsUntilNextEvaluation: (context.tickDelayMs ?? 0) / 1000,
  });
  // Exactly one decision line per stock evaluation, never per 1 s tick: the
  // decision exists only on ticks where the action set is due. `print` reaches
  // the same log `tail main.ts` shows.
  let stockReason = context.stockReason;
  if (decision.stocks !== undefined) {
    stockReason = decision.stocks.reason;
    context.ns.print(stocksDecisionLine(observation.stocks?.access ?? "none", decision.stocks));
  }
  // One Hacknet decision line per evaluation (every tick while enabled), on the
  // `print` channel `tail main.ts` shows; the executor adds one line per buy.
  if (decision.hacknet !== undefined) {
    context.ns.print(hacknetDecisionLine(decision.hacknet));
  }
  const execution = await context.executor.execute(decision, {
    observation,
    ledger: context.ledger,
    now: context.now,
  });
  const warnings = [...decision.warnings, ...execution.warnings];
  if (!observation.singularityAvailable) {
    const warning =
      "singularity unavailable (Source-File 4): economy only; no augmentation routing, no Red Pill";
    if (!warnings.includes(warning)) {
      warnings.push(warning);
    }
  }
  // An unrelated singularity failure is not a locked save. Surface it verbatim
  // through status.json so it cannot hide behind the Source-File 4 message.
  if (observation.singularityError !== undefined) {
    const warning = `singularity error: ${observation.singularityError}`;
    if (!warnings.includes(warning)) {
      warnings.push(warning);
    }
  }
  // The stocks feed is written on its configured cadence. It reflects the
  // ledger after this tick's execution and the positions/actions observed in it.
  // The reason is the loop-local latest one, so a cadence tick between
  // evaluations still explains the last decision.
  const stocksCadence = Math.max(1, Math.floor(context.config.stocks.statusEveryTicks));
  const stockStatus =
    observation.stocks !== undefined && context.tick % stocksCadence === 0
      ? stockStatusSummary(
          observation.stocks,
          stocksLedgerOrEmpty(execution.ledger.stocks),
          execution.stocks?.executed ?? [],
          execution.stockAccess ?? observation.stocks.access,
          stockReason,
        )
      : undefined;
  const sleevesSlices = sleevesStatusSlices(
    observation,
    context.config,
    context.ledger,
    decision,
    execution.sleevesLaunch,
    context.previous?.sleevesState,
  );
  if (sleevesSlices.warning !== undefined && !warnings.includes(sleevesSlices.warning)) {
    warnings.push(sleevesSlices.warning);
  }
  const sleevesLine = sleevesStateLine(execution.sleevesLaunch, context.previous?.sleevesState);
  if (sleevesLine !== undefined) {
    context.ns.print(sleevesLine);
  }
  const baseStatus = buildStatus(
    context.runId,
    context.now,
    observation,
    decision,
    warnings,
    "running",
    incomeSince(observation, context.previous),
    stockStatus,
    hacknetStatusRecord(observation, decision, execution.hacknet),
    sleevesSlices,
  );
  const status: Status = {
    ...baseStatus,
    ...(execution.gangLaunch === undefined
      ? {}
      : { gang: { state: execution.gangLaunch.state, reason: execution.gangLaunch.reason } }),
    ...(execution.corporationLaunch === undefined
      ? {}
      : {
          corporation: {
            state: execution.corporationLaunch.state,
            reason: execution.corporationLaunch.reason,
          },
        }),
    ...(execution.bladeburnerLaunch === undefined
      ? {}
      : {
          bladeburner: {
            state: execution.bladeburnerLaunch.state,
            reason: execution.bladeburnerLaunch.reason,
          },
        }),
  };
  const written = writeStatus(context.ns, status);
  const finalStatus = written
    ? status
    : { ...status, warnings: [...status.warnings, "status: /data/status.json write failed"] };

  if (context.config.logging.tprintDecisions) {
    context.ns.print(
      `[orchestrator] phase=${decision.phase} goal=${decision.nextGoal} reason=${decision.reason}`,
    );
    for (const action of decision.actions) {
      context.ns.print(`[action] ${action.type} reason=${action.reason}`);
    }
  }

  const events: OrchestratorEvent[] = [...execution.events];
  if (context.previous !== undefined && context.previous.phase !== decision.phase) {
    events.push({
      type: "phaseChanged",
      from: context.previous.phase,
      to: decision.phase,
      at: context.now,
    });
  }

  return {
    observation,
    decision,
    status: finalStatus,
    ledger: execution.ledger,
    results: execution.results,
    events,
    ...(stockActed && observation.stocks !== undefined ? { stockActionAt: context.now } : {}),
    ...(stockReason === undefined ? {} : { stockReason }),
    ...(execution.hacknet === undefined ? {} : { hacknet: execution.hacknet }),
  };
}

/** Alias matching the interface table's `tick(ctx)` name. */
export const tick = runTick;

export interface RunOrchestratorOptions {
  readonly ns: NsPort;
  readonly config: Config;
  /** Resume from a ledger in hand (a restart); the run id is replaced. */
  readonly initialLedger?: Ledger;
  readonly runId?: string;
  readonly now?: () => number;
  readonly maxTicks?: number;
  readonly tickDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly executor?: ActionExecutor;
  readonly batchLauncher?: BatchLauncher;
  readonly destroyWorldDaemon?: DestroyWorldDaemon;
  /** Test hook: simulate a crash before the given tick. */
  readonly shouldCrash?: (tick: number) => boolean;
  readonly stopWhen?: (state: { readonly ledger: Ledger; readonly status: Status }) => boolean;
  readonly onEvent?: (event: OrchestratorEvent) => void;
  /** Optional append-only run record. Absent means no run files are written. */
  readonly recorder?: Recorder;
}

export interface OrchestratorRun {
  readonly ledger: Ledger;
  readonly status: Status;
  readonly ticks: number;
  readonly events: readonly OrchestratorEvent[];
  readonly watchdog: WatchdogSnapshot;
  readonly stoppedBecause: "maxTicks" | "stopWhen" | "watchdogBudget" | "error";
  /** True when the ledger loaded at start was corrupt and had to be recreated. */
  readonly ledgerCorrupt: boolean;
  /** The last decision, so a caller can report an explicit parked reason. */
  readonly finalDecision?: Decision;
}

/** Make a new run id without relying on crypto or module-level state. */
export function createRunId(now: number): string {
  return `run-${Math.floor(now).toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Coarse decision/action labels for the run record. The record wants a stable
 * vocabulary (`batch`/`exec`), not the prose reason used for tprint output.
 */
const DECISION_LABELS: Readonly<
  Record<Action["type"], { readonly decision: string; readonly action: string }>
> = {
  rootServer: { decision: "root", action: "nuke" },
  runBatches: { decision: "batch", action: "exec" },
  joinFaction: { decision: "join", action: "join" },
  workForFaction: { decision: "work", action: "work" },
  purchaseAugmentation: { decision: "purchase", action: "buy" },
  donateToFaction: { decision: "donate", action: "donate" },
  installAugmentations: { decision: "install", action: "install" },
  hackWorldDaemon: { decision: "destroy", action: "hack" },
  upgradeCapacity: { decision: "upgrade", action: "buy" },
  idle: { decision: "idle", action: "none" },
};

function describeDecision(decision: Decision): {
  readonly decision: string;
  readonly action: string;
} {
  const first = decision.actions[0];
  if (first === undefined) {
    return { decision: decision.parked ? "parked" : "idle", action: "none" };
  }
  return DECISION_LABELS[first.type];
}

function firstOutcome(decision: Decision, results: readonly { readonly ok: boolean }[]): string {
  if (decision.actions.length === 0) {
    return "none";
  }
  return results[0]?.ok === true ? "ok" : "refused";
}

function eventOutcome(event: OrchestratorEvent): string {
  switch (event.type) {
    case "phaseChanged":
      return `${event.from}->${event.to}`;
    case "augmentationPurchased":
      return event.name;
    case "augmentationInstalled":
      return event.names.join(",");
    case "worldDaemonDestroyed":
      return event.target;
    case "bitnodeCompleted":
      return event.bitnode;
    case "watchdogRestart":
      return `restarts=${event.restarts}`;
    case "watchdogStopped":
      return `crashes=${event.crashes}`;
    case "exception":
      return event.message;
  }
}

/** Recording is advisory: a throwing recorder must never abort a tick. */
function recordSafely(recorder: Recorder | undefined, entry: RecorderEntry): void {
  if (recorder === undefined) {
    return;
  }
  try {
    recorder.record(entry);
  } catch {
    // Recording never gates a decision; the run continues without it.
  }
}

/** Summary writes are advisory for the same reason as `recordSafely`. */
function writeSummarySafely(recorder: Recorder | undefined, summary: RunSummaryInput): void {
  if (recorder === undefined) {
    return;
  }
  try {
    recorder.writeSummary(summary);
  } catch {
    // Recording never gates a decision; the run continues without it.
  }
}

function initialStatus(
  config: Config,
  runId: string,
  now: number,
  warnings: readonly string[],
): Status {
  return {
    updatedAt: now,
    runId,
    phase: "money",
    target: "",
    hackingLevel: 0,
    money: 0,
    incomePerSec: 0,
    nextGoal: "observe",
    thresholds: baseThresholds(config),
    warnings: [...warnings],
    runState: "running",
  };
}

/**
 * The orchestrator shell. It owns no game state: every tick observes, decides,
 * acts and rewrites status. The only values kept between ticks are the
 * watchdog accounting and the previous tick's money/phase (for status and the
 * phase-change event); neither is read by `decide`.
 */
export async function runOrchestrator(options: RunOrchestratorOptions): Promise<OrchestratorRun> {
  const now = options.now ?? (() => Date.now());
  const startedAt = now();
  const runId = options.runId ?? createRunId(startedAt);
  const events: OrchestratorEvent[] = [];

  let ledger: Ledger;
  let loadWarnings: readonly string[];
  let ledgerCorrupt = false;
  if (options.initialLedger !== undefined) {
    ledger = withRunId(options.initialLedger, runId);
    if (!persistLedger(options.ns, ledger)) {
      throw new Error(`orchestrator: cannot persist the resumed ledger at ${LEDGER_PATH}`);
    }
    loadWarnings = [];
  } else {
    const loaded = loadLedger(options.ns, { now: startedAt, runId });
    ledger = withRunId(loaded.ledger, runId);
    loadWarnings = loaded.warnings;
    ledgerCorrupt = loaded.corrupt;
    // A resumed ledger keeps every augmentation and BitNode fact; only the run
    // id changes. Persist that small mutation so a later restart sees it.
    if (loaded.ledger.lastRunId !== runId && !persistLedger(options.ns, ledger)) {
      loadWarnings = [...loadWarnings, "ledger: resume write failed; continuing in memory"];
    }
  }

  const executor =
    options.executor ??
    createActionExecutor(options.ns, {
      config: options.config,
      ...(options.batchLauncher === undefined ? {} : { batchLauncher: options.batchLauncher }),
      ...(options.destroyWorldDaemon === undefined
        ? {}
        : { destroyWorldDaemon: options.destroyWorldDaemon }),
    });
  const watchdog = createWatchdog(options.config.watchdog);
  const sleep = options.sleep ?? ((ms: number) => options.ns.sleep(ms));
  const tickDelayMs = options.tickDelayMs ?? 0;

  let status = initialStatus(options.config, runId, startedAt, loadWarnings);
  writeStatus(options.ns, status);
  const recorder = options.recorder;
  let previous: PreviousTick | undefined;
  let lastStockActionAt: number | undefined;
  let lastStockReason: string | undefined;
  let tick = 0;
  let peakIncomePerSec = 0;
  let snapshot = {
    money: status.money,
    hacking: status.hackingLevel,
    homeRam: 0,
    phase: status.phase,
    target: status.target,
  };
  let stoppedBecause: OrchestratorRun["stoppedBecause"] = "maxTicks";
  let finalDecision: Decision | undefined;
  let currentBitnode =
    Object.entries(ledger.bitnodes).find(([, entry]) => entry.status === "in_progress")?.[0] ??
    DEFAULT_BITNODE;

  const buildSummary = (endedAt: number, completedTicks: number): RunSummaryInput => ({
    startedAt,
    endedAt,
    bitnode: currentBitnode,
    phaseReached: status.phase,
    augmentationsInstalled: ledger.augmentations
      .filter((augmentation) => augmentation.installedAt !== null)
      .map((augmentation) => augmentation.name),
    daedalusInvited: hasMilestone(ledger, "daedalus_invited"),
    peakIncomePerSec,
    crashes: watchdog.snapshot().totalCrashes,
    ticks: completedTicks,
  });

  const recordEvent = (event: OrchestratorEvent): void => {
    if (recorder === undefined) {
      return;
    }
    const phase = event.type === "phaseChanged" ? event.to : snapshot.phase;
    const target = event.type === "worldDaemonDestroyed" ? event.target : snapshot.target;
    recordSafely(recorder, {
      tick,
      phase,
      decision: event.type,
      action: event.type,
      outcome: eventOutcome(event),
      money: snapshot.money,
      hacking: snapshot.hacking,
      homeRam: snapshot.homeRam,
      event: event.type,
      ...(target.length > 0 ? { target } : {}),
      ...(event.type === "exception" ? { error: event.message } : {}),
      ...(event.type === "augmentationInstalled" ? { names: event.names } : {}),
    });
  };

  const emit = (event: OrchestratorEvent): void => {
    events.push(event);
    options.onEvent?.(event);
    recordEvent(event);
  };

  writeSummarySafely(recorder, buildSummary(startedAt, tick));

  while (options.maxTicks === undefined || tick < options.maxTicks) {
    try {
      if (options.shouldCrash?.(tick) === true) {
        throw new Error(`orchestrator: simulated crash at tick ${tick}`);
      }
      watchdog.heartbeat(now());
      const currentNow = now();
      const result = await runTick({
        ns: options.ns,
        config: options.config,
        ledger,
        runId,
        tick,
        now: currentNow,
        executor,
        tickDelayMs,
        ...(previous === undefined ? {} : { previous }),
        ...(lastStockActionAt === undefined ? {} : { lastStockActionAt }),
        ...(lastStockReason === undefined ? {} : { stockReason: lastStockReason }),
      });
      ledger = result.ledger;
      currentBitnode = String(result.observation.bitnode?.node ?? Number(DEFAULT_BITNODE));
      finalDecision = result.decision;
      lastStockActionAt = result.stockActionAt ?? lastStockActionAt;
      // A new evaluation may clear the reason (undefined) as well as replace it.
      if (result.decision.stocks !== undefined) {
        lastStockReason = result.decision.stocks.reason;
      }
      status = { ...result.status, runState: "running" };
      peakIncomePerSec = Math.max(peakIncomePerSec, status.incomePerSec);
      snapshot = {
        money: result.observation.player.money,
        hacking: result.observation.player.hackingLevel,
        homeRam: result.observation.home.maxRam,
        phase: result.decision.phase,
        target: result.decision.target ?? "",
      };
      const labels = describeDecision(result.decision);
      recordSafely(recorder, {
        tick,
        phase: result.decision.phase,
        decision: labels.decision,
        action: labels.action,
        outcome: firstOutcome(result.decision, result.results),
        money: snapshot.money,
        hacking: snapshot.hacking,
        homeRam: snapshot.homeRam,
        ...(snapshot.target.length > 0 ? { target: snapshot.target } : {}),
        rule: labels.decision,
        threshold: result.decision.thresholds,
      });
      for (const event of result.events) {
        emit(event);
        if (event.type === "phaseChanged" || event.type === "augmentationInstalled") {
          writeSummarySafely(recorder, buildSummary(now(), tick + 1));
        }
      }
      const sleevesState = result.status.sleeves?.state ?? previous?.sleevesState;
      previous = {
        money: result.observation.player.money,
        at: result.observation.now,
        phase: result.decision.phase,
        ...(sleevesState === undefined ? {} : { sleevesState }),
      };
      tick += 1;
      if (options.stopWhen?.({ ledger, status }) === true) {
        stoppedBecause = "stopWhen";
        break;
      }
      if (tickDelayMs > 0) {
        await sleep(tickDelayMs);
      }
    } catch (error) {
      const at = now();
      const message = error instanceof Error ? error.message : String(error);
      // Make the crash visible in the terminal, not just in status.json. Without
      // this the operator only sees the restart pauses and no cause.
      options.ns.tprint(`[suite] crash ${watchdog.snapshot().totalCrashes + 1}: ${message}`);
      if (error instanceof Error && typeof error.stack === "string") {
        const frame = error.stack.split("\n")[1]?.trim();
        if (frame !== undefined && frame.length > 0) {
          options.ns.tprint(`[suite]   at ${frame}`);
        }
      }
      emit({ type: "exception", message, at });
      const crash = watchdog.recordCrash(at);
      if (crash.action === "restart") {
        status = {
          ...status,
          updatedAt: at,
          runState: "running",
          warnings: [...status.warnings, `watchdog: ${crash.reason}`],
        };
        writeStatus(options.ns, status);
        emit({ type: "watchdogRestart", restarts: crash.restarts, at });
        await sleep(crash.delayMs);
        tick += 1;
        continue;
      }
      status = {
        ...status,
        updatedAt: at,
        runState: "failed",
        nextGoal: "stopped",
        warnings: [...status.warnings, `watchdog: ${crash.reason}`],
      };
      writeStatus(options.ns, status);
      emit({ type: "watchdogStopped", crashes: crash.recentCrashes, at });
      options.ns.tprint(
        `[suite] stopping after ${crash.recentCrashes} crash(es) in ${options.config.watchdog.crashWindowMs} ms: ${crash.reason}`,
      );
      stoppedBecause = "watchdogBudget";
      break;
    }
  }

  writeSummarySafely(recorder, buildSummary(now(), tick));

  return {
    ledger,
    status,
    ticks: tick,
    events,
    watchdog: watchdog.snapshot(),
    stoppedBecause,
    ledgerCorrupt,
    ...(finalDecision === undefined ? {} : { finalDecision }),
  };
}
