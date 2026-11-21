import type { Config } from "../config/types.ts";
import type { NsPort } from "./ns.ts";
import { observe } from "./observe.ts";
import { decide } from "./decide.ts";
import type { ActionExecutor, BatchLauncher, DestroyWorldDaemon } from "./act.ts";
import { createActionExecutor } from "./act.ts";
import { LEDGER_PATH, STATUS_PATH, loadLedger, persistLedger, withRunId } from "./ledger.ts";
import { createWatchdog, type WatchdogSnapshot } from "./watchdog.ts";
import type {
  Decision,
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
}

export interface TickResult {
  readonly observation: Observation;
  readonly decision: Decision;
  readonly status: Status;
  readonly ledger: Ledger;
  readonly results: Awaited<ReturnType<ActionExecutor["execute"]>>["results"];
  readonly events: readonly OrchestratorEvent[];
}

function baseThresholds(config: Config): Readonly<Record<string, number | string | boolean>> {
  return {
    reserve: config.spending.reserve,
    keepReserve: config.augmentations.keepReserve,
    augmentationCap: config.spending.augmentations.cap,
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
  };
}

/** Write `/data/status.json`. Returns false rather than throwing. */
export function writeStatus(ns: Pick<NsPort, "write">, status: Status): boolean {
  try {
    ns.write(STATUS_PATH, `${JSON.stringify(status, null, 2)}\n`);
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
  const observation = observe(context.ns, { now: context.now, tick: context.tick });
  const decision = decide(observation, context.config, context.ledger);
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
  const status = buildStatus(
    context.runId,
    context.now,
    observation,
    decision,
    warnings,
    "running",
    incomeSince(observation, context.previous),
  );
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
}

export interface OrchestratorRun {
  readonly ledger: Ledger;
  readonly status: Status;
  readonly ticks: number;
  readonly events: readonly OrchestratorEvent[];
  readonly watchdog: WatchdogSnapshot;
  readonly stoppedBecause: "maxTicks" | "stopWhen" | "watchdogBudget" | "error";
}

/** Make a new run id without relying on crypto or module-level state. */
export function createRunId(now: number): string {
  return `run-${Math.floor(now).toString(36)}-${Math.random().toString(36).slice(2)}`;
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
  const emit = (event: OrchestratorEvent): void => {
    events.push(event);
    options.onEvent?.(event);
  };

  let ledger: Ledger;
  let loadWarnings: readonly string[];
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
  let previous: PreviousTick | undefined;
  let tick = 0;
  let stoppedBecause: OrchestratorRun["stoppedBecause"] = "maxTicks";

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
        ...(previous === undefined ? {} : { previous }),
      });
      ledger = result.ledger;
      status = { ...result.status, runState: "running" };
      for (const event of result.events) {
        emit(event);
      }
      previous = {
        money: result.observation.player.money,
        at: result.observation.now,
        phase: result.decision.phase,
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

  return {
    ledger,
    status,
    ticks: tick,
    events,
    watchdog: watchdog.snapshot(),
    stoppedBecause,
  };
}
