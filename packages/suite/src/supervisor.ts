/**
 * In-game supervisor.
 *
 * The bridge can push files but cannot execute them, so something inside the
 * game has to perform the restart. This script is that something: it is tiny,
 * changes rarely, and survives the restart of the suite it manages.
 *
 * Legacy standalone path: `bootstrap/supervisor.ts` handles bridge restart
 * requests when `main.ts` selects the full stack. Run `supervisor.ts` only for
 * a full bootstrap restart or compatibility:
 *   run supervisor.ts
 */
import type { NsPort } from "./orchestrator/ns.ts";

export const RESTART_REQUEST_PATH = "/data/restart.request.json";
export const RESTART_ACK_PATH = "/data/restart.ack.json";
export const ENTRYPOINT = "main.ts";
/**
 * Separate long-running scripts launched by main.ts. They survive a main.ts
 * kill on their own, so a restart must kill them too; otherwise the new main
 * sees the old workers in ps() and never launches the new code.
 */
export const WORKER_SCRIPTS = [
  "orchestrator/worker.ts",
  "fresh/worker.ts",
  "stocks/worker.ts",
  "hacknet/worker.ts",
  "contracts/worker.ts",
  "backdoor/worker.ts",
  "sleeves/worker.ts",
  "gang/worker.ts",
  "corporation/worker.ts",
  "bladeburner/worker.ts",
] as const;

export interface SupervisorNs extends Pick<
  NsPort,
  "read" | "write" | "fileExists" | "sleep" | "tprint"
> {
  exec(script: string, host: string, threads: number, ...args: unknown[]): number;
  kill(script: string, host: string, ...args: unknown[]): boolean;
  isRunning(script: string, host: string, ...args: unknown[]): boolean;
}

export interface RestartRequest {
  readonly runId: string;
  readonly hash: string;
  readonly files: readonly string[];
}

interface RestartAck {
  readonly runId: string;
  readonly hash: string;
  readonly restartedAt: number;
}

function parseRequest(raw: string): RestartRequest | null {
  try {
    const value = JSON.parse(raw) as Partial<RestartRequest>;
    if (typeof value.runId !== "string" || typeof value.hash !== "string") {
      return null;
    }
    return {
      runId: value.runId,
      hash: value.hash,
      files: Array.isArray(value.files) ? value.files : [],
    };
  } catch {
    return null;
  }
}

function readAck(ns: Pick<SupervisorNs, "fileExists" | "read">): RestartAck | null {
  if (!ns.fileExists(RESTART_ACK_PATH, "home")) {
    return null;
  }
  try {
    const value = JSON.parse(ns.read(RESTART_ACK_PATH)) as Partial<RestartAck>;
    return typeof value.hash === "string" && typeof value.runId === "string"
      ? { runId: value.runId, hash: value.hash, restartedAt: Number(value.restartedAt ?? 0) }
      : null;
  } catch {
    return null;
  }
}

/** Return the restart request only when its hash has not been acknowledged. */
export function readPendingRestart(
  ns: Pick<SupervisorNs, "fileExists" | "read">,
): RestartRequest | null {
  if (!ns.fileExists(RESTART_REQUEST_PATH, "home")) {
    return null;
  }
  const request = parseRequest(ns.read(RESTART_REQUEST_PATH));
  if (request === null) {
    return null;
  }
  const ack = readAck(ns);
  return ack !== null && ack.hash === request.hash ? null : request;
}

/** Kill every long-running module/orchestrator worker; main is not touched. */
export function killWorkerScripts(ns: Pick<SupervisorNs, "kill">): number {
  let killed = 0;
  for (const script of WORKER_SCRIPTS) {
    try {
      if (ns.kill(script, "home")) {
        killed += 1;
      }
    } catch {
      // A worker that is not running (or a transient kill error) must not block the restart.
    }
  }
  return killed;
}

/** Write the restart acknowledgement for a handled request. */
export function writeRestartAck(
  ns: Pick<SupervisorNs, "write">,
  request: Pick<RestartRequest, "runId" | "hash">,
  now: number,
): void {
  ns.write(
    RESTART_ACK_PATH,
    JSON.stringify({ runId: request.runId, hash: request.hash, restartedAt: now }, null, 2),
    "w",
  );
}

/** One supervisor cycle. Returns true when a restart was performed. */
export function supervisorTick(ns: SupervisorNs, now: number): boolean {
  const request = readPendingRestart(ns);
  if (request === null) {
    return false;
  }

  let killed = false;
  try {
    killed = ns.kill(ENTRYPOINT, "home");
  } catch {
    killed = false;
  }
  const killedWorkers = killWorkerScripts(ns);
  if (ns.isRunning("orchestrator/worker.ts", "home")) {
    ns.tprint("[supervisor] restart deferred: old orchestrator/worker.ts is still running");
    return false;
  }
  const pid = ns.exec(ENTRYPOINT, "home", 1);
  if (pid === 0) {
    ns.tprint(`[supervisor] restart failed: could not exec ${ENTRYPOINT} (RAM?)`);
    return false;
  }
  writeRestartAck(ns, request, now);
  ns.tprint(
    `[supervisor] restarted ${ENTRYPOINT} (run ${request.runId}, ${killed ? "killed old" : "nothing was running"}, killed ${killedWorkers} worker(s), ${request.files.length} file(s) pushed)`,
  );
  return true;
}

export async function main(ns: SupervisorNs): Promise<void> {
  const tickMs = 1_000;
  ns.tprint("[supervisor] watching /data/restart.request.json");
  // Deliberate: a supervisor runs until killed. Every cycle re-reads the request.
  for (;;) {
    const now = Date.now();
    try {
      supervisorTick(ns, now);
    } catch (error) {
      ns.tprint(`[supervisor] cycle error: ${String(error)}`);
    }
    await ns.sleep(tickMs);
  }
}
