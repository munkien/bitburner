/**
 * Slim in-game entrypoint and restart supervisor.
 *
 * `main.ts` launches `orchestrator/worker.ts`, which holds the decision stack
 * (singularity and the module launchers). Stocks and Hacknet run in their own
 * workers, so this bundle carries no `ns.stock` or `ns.hacknet` reference. The
 * game charges static RAM for every namespace referenced in a bundle, so none
 * of those APIs may be imported here.
 *
 * It also consumes `/data/restart.request.json` from the bridge: on a new hash
 * it kills the old long-running workers, starts a fresh orchestrator worker
 * and writes `/data/restart.ack.json`. The standalone `supervisor.ts` remains
 * available for the legacy full-main restart path.
 *
 * Run on `home` after pushing the tree: `run main.ts`
 */
import type { ProcessInfo } from "./orchestrator/ns.ts";
import {
  killWorkerScripts,
  readPendingRestart,
  writeRestartAck,
  type RestartRequest,
} from "./supervisor.ts";

export const ORCHESTRATOR_WORKER_SCRIPT = "orchestrator/worker.ts";
const HOME = "home";
/** How often the bootstrap checks that the orchestrator worker is alive. */
export const ORCHESTRATOR_MONITOR_MS = 1_000;

export interface BootstrapNs {
  ps(host?: string): readonly ProcessInfo[];
  exec(
    script: string,
    host: string,
    threads?: number | { readonly threads?: number },
    ...args: unknown[]
  ): number;
  kill(script: string, host: string, ...args: unknown[]): boolean;
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  fileExists(path: string, host?: string): boolean;
  sleep(ms: number): Promise<void>;
  tprint(...args: unknown[]): void;
}

export type OrchestratorLaunchOutcome =
  | { readonly state: "running" }
  | { readonly state: "launched"; readonly pid: number }
  | { readonly state: "failed"; readonly pid: number }
  | { readonly state: "stopped"; readonly reason: string };

const STATUS_PATH = "/data/status.json";

/** Read a durable orchestrator terminal state; null means it is safe to start. */
function stoppedStatusReason(ns: Pick<BootstrapNs, "fileExists" | "read">): string | null {
  try {
    if (!ns.fileExists(STATUS_PATH, "home")) {
      return null;
    }
    const status = JSON.parse(ns.read(STATUS_PATH)) as {
      runState?: unknown;
      nextGoal?: unknown;
    };
    if (
      status.runState === "failed" ||
      status.runState === "stopped" ||
      status.runState === "complete" ||
      status.nextGoal === "stopped"
    ) {
      return `orchestrator stopped: runState=${String(status.runState)} nextGoal=${String(status.nextGoal)}`;
    }
  } catch {
    // An unreadable status file must not prevent a fresh worker from starting.
  }
  return null;
}

export interface BootstrapTickOptions {
  /** Allow one fresh start even if a previous run left a terminal status. */
  readonly allowStoppedStart?: boolean;
}

export interface BootstrapTickResult {
  readonly outcome: OrchestratorLaunchOutcome;
  readonly restarted: boolean;
  readonly request?: RestartRequest;
  readonly killedWorkers?: number;
}

/** True when the long-running orchestrator worker is already on home. */
export function orchestratorWorkerRunning(ns: Pick<BootstrapNs, "ps">): boolean {
  return ns
    .ps(HOME)
    .some((proc) => proc.filename.replace(/^\//, "") === ORCHESTRATOR_WORKER_SCRIPT);
}

/** Start the orchestrator worker once if it is not already running. */
export function ensureOrchestratorWorker(
  ns: Pick<BootstrapNs, "ps" | "exec">,
): OrchestratorLaunchOutcome {
  if (orchestratorWorkerRunning(ns)) {
    return { state: "running" };
  }
  let pid = 0;
  try {
    pid = ns.exec(ORCHESTRATOR_WORKER_SCRIPT, HOME, 1);
  } catch {
    pid = 0;
  }
  return pid > 0 ? { state: "launched", pid } : { state: "failed", pid };
}

/** One bootstrap cycle: handle a pending bridge restart, then ensure the worker. */
export function bootstrapTick(
  ns: BootstrapNs,
  now: number,
  options: BootstrapTickOptions = {},
): BootstrapTickResult {
  let request: RestartRequest | null = null;
  try {
    request = readPendingRestart(ns);
  } catch (error) {
    ns.tprint(
      `[suite] restart request read failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    request = null;
  }
  if (request !== null) {
    const killedWorkers = killWorkerScripts(ns);
    if (orchestratorWorkerRunning(ns)) {
      ns.tprint(
        `[suite] restart deferred: old ${ORCHESTRATOR_WORKER_SCRIPT} is still running; will retry`,
      );
      return { outcome: { state: "running" }, restarted: false, request, killedWorkers };
    }
    const outcome = ensureOrchestratorWorker(ns);
    if (outcome.state !== "launched") {
      ns.tprint(
        `[suite] restart failed: could not start ${ORCHESTRATOR_WORKER_SCRIPT} (state ${outcome.state}; check home RAM)`,
      );
      return { outcome, restarted: false, request, killedWorkers };
    }
    writeRestartAck(ns, request, now);
    ns.tprint(
      `[suite] restarted ${ORCHESTRATOR_WORKER_SCRIPT} (run ${request.runId}, killed ${killedWorkers} worker(s), ${request.files.length} file(s) pushed)`,
    );
    return { outcome, restarted: true, request, killedWorkers };
  }

  if (!orchestratorWorkerRunning(ns) && options.allowStoppedStart !== true) {
    const reason = stoppedStatusReason(ns);
    if (reason !== null) {
      return { outcome: { state: "stopped", reason }, restarted: false };
    }
  }

  const outcome = ensureOrchestratorWorker(ns);
  if (outcome.state === "launched") {
    ns.tprint(`[suite] started ${ORCHESTRATOR_WORKER_SCRIPT} pid=${outcome.pid}`);
  } else if (outcome.state === "failed") {
    ns.tprint(
      `[suite] could not start ${ORCHESTRATOR_WORKER_SCRIPT} (exec returned ${outcome.pid}; check home RAM and pushed files)`,
    );
  }
  return { outcome, restarted: false };
}

export async function main(ns: BootstrapNs): Promise<void> {
  ns.tprint(`[suite] bootstrap supervising ${ORCHESTRATOR_WORKER_SCRIPT}`);
  let allowStoppedStart = true;
  let lastState = "";
  for (;;) {
    try {
      const result = bootstrapTick(ns, Date.now(), { allowStoppedStart });
      if (result.outcome.state === "launched" || result.outcome.state === "running") {
        allowStoppedStart = false;
      }
      if (result.outcome.state === "stopped" && lastState !== "stopped") {
        ns.tprint(`[suite] ${result.outcome.reason}; not relaunching until a new restart request`);
      }
      lastState = result.outcome.state;
    } catch (error) {
      ns.tprint(
        `[suite] bootstrap cycle error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    await ns.sleep(ORCHESTRATOR_MONITOR_MS);
  }
}
