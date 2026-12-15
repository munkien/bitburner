/** One corporation evaluation: observe, decide, execute, persist status. Never throws. */
import type { Config } from "../config/types.ts";
import { executeCorporation } from "./execute.ts";
import { corpErrorText, observeCorporation } from "./observe.ts";
import { decideCorporation, corporationDecisionLine } from "./strategy.ts";
import {
  corporationFailedStatus,
  corporationInactiveStatus,
  corporationStatusSummary,
  writeCorporationStatus,
} from "./status.ts";
import type {
  CorporationDecision,
  CorporationExecution,
  CorporationObservation,
  CorporationStatus,
  CorporationWorkerPort,
} from "./types.ts";

export interface CorporationCycle {
  readonly status: CorporationStatus;
  readonly observation: CorporationObservation | null;
  readonly decision: CorporationDecision | null;
  readonly execution: CorporationExecution | null;
}

export function runCorporationOnce(
  ns: CorporationWorkerPort,
  config: Config,
  now: number,
): CorporationCycle {
  const log = (line: string): void => {
    ns.print(line);
  };
  const cfg = config.corporation;
  const persist = (status: CorporationStatus): void => {
    const warning = writeCorporationStatus(ns, status);
    if (warning !== null) log(`WARN ${warning}`);
  };
  try {
    if (!cfg.enabled) {
      const reason = "corporation.enabled is false";
      const status = corporationInactiveStatus({
        now,
        state: "disabled",
        reason,
        evalIntervalSec: cfg.evalIntervalSec,
        reserve: cfg.reserve,
        configWarnings: [],
        lastError: null,
      });
      log(`corporation: disabled (${reason})`);
      persist(status);
      return { status, observation: null, decision: null, execution: null };
    }
    const obs = observeCorporation(ns, now, cfg.city);
    if (obs.kind === "failed") {
      const status = corporationFailedStatus({
        now,
        reason: `evaluation failed: ${obs.reason}`,
        evalIntervalSec: cfg.evalIntervalSec,
        reserve: cfg.reserve,
        configWarnings: [],
        lastError: obs.reason,
      });
      log(`WARN corporation: evaluation skipped: ${obs.reason}`);
      persist(status);
      return { status, observation: obs, decision: null, execution: null };
    }
    const decision = decideCorporation(obs, cfg);
    const execution = executeCorporation(decision, ns, cfg, { obs, log });
    const status = corporationStatusSummary({
      now,
      evalIntervalSec: cfg.evalIntervalSec,
      obs,
      decisionReason: decision.reason,
      execution,
      configWarnings: [],
      lastError: null,
    });
    const line = corporationDecisionLine(decision);
    log(line);
    if (config.logging.tprintDecisions) {
      ns.tprint(line);
    }
    persist(status);
    return { status, observation: obs, decision, execution };
  } catch (error) {
    const message = corpErrorText(error);
    log(`ERROR corporation: evaluation failed: ${message}`);
    const status = corporationFailedStatus({
      now,
      reason: `evaluation failed: ${message}`,
      evalIntervalSec: cfg.evalIntervalSec,
      reserve: cfg.reserve,
      configWarnings: [],
      lastError: message,
    });
    try {
      persist(status);
    } catch {
      // writeCorporationStatus never throws.
    }
    return { status, observation: null, decision: null, execution: null };
  }
}
