/**
 * One gang evaluation: observe, decide, execute, persist `/data/gang.json`.
 * Never throws; a failed evaluation is recorded in status and retried next
 * cycle.
 */
import type { Config } from "../config/types.ts";
import { executeGang } from "./execute.ts";
import { gangErrorText, observeGang } from "./observe.ts";
import {
  gangFailedStatus,
  gangInactiveStatus,
  gangStatusSummary,
  writeGangStatus,
} from "./status.ts";
import { decideGang, gangDecisionLine } from "./strategy.ts";
import type { GangDecision, GangExecution, GangObservation, GangStatus, GangWorkerPort } from "./types.ts";

export interface GangCycle {
  readonly status: GangStatus;
  readonly observation: GangObservation | null;
  readonly decision: GangDecision | null;
  readonly execution: GangExecution | null;
}

/** Run one evaluation. Never throws. */
export function runGangOnce(
  ns: GangWorkerPort,
  config: Config,
  now: number,
): GangCycle {
  const log = (line: string): void => {
    ns.print(line);
  };
  const cfg = config.gang;
  const persistenceWarning = (status: GangStatus): void => {
    const warning = writeGangStatus(ns, status);
    if (warning !== null) {
      log(`WARN ${warning}`);
    }
  };

  try {
    if (!cfg.enabled) {
      const reason = "gang.enabled is false";
      const status = gangInactiveStatus({
        now,
        state: "disabled",
        reason,
        aggressiveness: cfg.aggressiveness,
        evalIntervalSec: cfg.evalIntervalSec,
        reserve: cfg.reserve,
        configWarnings: [],
        lastError: null,
      });
      log(`gang: disabled (${reason})`);
      persistenceWarning(status);
      return { status, observation: null, decision: null, execution: null };
    }

    const obs = observeGang(ns, now);
    if (obs.kind === "unavailable") {
      const status = gangInactiveStatus({
        now,
        state: "unavailable",
        reason: obs.reason,
        aggressiveness: cfg.aggressiveness,
        evalIntervalSec: cfg.evalIntervalSec,
        reserve: cfg.reserve,
        configWarnings: [],
        lastError: null,
      });
      log(`gang: unavailable — ${obs.reason}`);
      persistenceWarning(status);
      return { status, observation: obs, decision: null, execution: null };
    }
    if (obs.kind === "failed") {
      const status = gangFailedStatus({
        now,
        reason: `evaluation failed: ${obs.reason}`,
        aggressiveness: cfg.aggressiveness,
        evalIntervalSec: cfg.evalIntervalSec,
        reserve: cfg.reserve,
        configWarnings: [],
        lastError: obs.reason,
      });
      log(`WARN gang: evaluation skipped: ${obs.reason}`);
      persistenceWarning(status);
      return { status, observation: obs, decision: null, execution: null };
    }

    const decision = decideGang(obs, cfg);
    const execution = executeGang(decision, ns, cfg, { obs, log });
    const status = gangStatusSummary({
      now,
      evalIntervalSec: cfg.evalIntervalSec,
      aggressiveness: cfg.aggressiveness,
      obs,
      decisionReason: decision.reason,
      execution,
      configWarnings: [],
      lastError: null,
    });
    const line = gangDecisionLine(decision);
    log(line);
    if (config.logging.tprintDecisions) {
      ns.tprint(line);
    }
    persistenceWarning(status);
    return { status, observation: obs, decision, execution };
  } catch (error) {
    const message = gangErrorText(error);
    log(`ERROR gang: evaluation failed: ${message}`);
    const status = gangFailedStatus({
      now,
      reason: `evaluation failed: ${message}`,
      aggressiveness: cfg.aggressiveness,
      evalIntervalSec: cfg.evalIntervalSec,
      reserve: cfg.reserve,
      configWarnings: [],
      lastError: message,
    });
    try {
      persistenceWarning(status);
    } catch {
      // writeGangStatus never throws; belt and braces for the never-crash rule.
    }
    return { status, observation: null, decision: null, execution: null };
  }
}
