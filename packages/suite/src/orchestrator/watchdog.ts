import type { Config } from "bitburner4-config-schema";

export interface WatchdogSnapshot {
  readonly state: "running" | "stopped";
  readonly restarts: number;
  readonly recentCrashes: number;
  readonly totalCrashes: number;
  readonly crashWindowMs: number;
  readonly maxCrashes: number;
}

export interface CrashDecision {
  readonly action: "restart" | "stop";
  readonly delayMs: number;
  readonly restarts: number;
  readonly recentCrashes: number;
  readonly reason: string;
}

export interface Watchdog {
  /** Drop crashes older than the configured window and report the current state. */
  heartbeat(now: number): WatchdogSnapshot;
  /** Account for one crash. Restarts up to the budget, then stops permanently. */
  recordCrash(now: number): CrashDecision;
  snapshot(): WatchdogSnapshot;
}

/**
 * Crash budget per `config.watchdog`. A crash inside `crashWindowMs` consumes
 * budget; a crash outside it no longer counts. With `maxCrashes = n` the first
 * n crashes restart and crash n+1 stops the run.
 */
export function createWatchdog(config: Config["watchdog"]): Watchdog {
  let recent: number[] = [];
  let totalCrashes = 0;
  let restarts = 0;
  let state: "running" | "stopped" = "running";

  const prune = (now: number): void => {
    recent = recent.filter((at) => now - at <= config.crashWindowMs);
  };

  const snapshot = (): WatchdogSnapshot => ({
    state,
    restarts,
    recentCrashes: recent.length,
    totalCrashes,
    crashWindowMs: config.crashWindowMs,
    maxCrashes: config.maxCrashes,
  });

  return {
    heartbeat(now) {
      prune(now);
      return snapshot();
    },
    recordCrash(now) {
      totalCrashes += 1;
      if (state === "stopped") {
        return {
          action: "stop",
          delayMs: 0,
          restarts,
          recentCrashes: recent.length,
          reason: `crash budget already exhausted after ${totalCrashes} crash(es)`,
        };
      }
      prune(now);
      recent.push(now);
      if (recent.length > config.maxCrashes) {
        state = "stopped";
        return {
          action: "stop",
          delayMs: 0,
          restarts,
          recentCrashes: recent.length,
          reason: `crash budget exhausted: ${recent.length} crashes within ${config.crashWindowMs}ms exceed maxCrashes=${config.maxCrashes}`,
        };
      }
      restarts += 1;
      return {
        action: "restart",
        delayMs: config.restartDelayMs,
        restarts,
        recentCrashes: recent.length,
        reason: `crash ${recent.length}/${config.maxCrashes} within ${config.crashWindowMs}ms; restart ${restarts} in ${config.restartDelayMs}ms`,
      };
    },
    snapshot,
  };
}
