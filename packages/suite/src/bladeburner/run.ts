/** One Bladeburner evaluation: observe, decide, execute, persist status. Never throws. */
import type { Config } from "../config/types.ts";
import { HOMICIDE_CRIME, readCrimeSignal } from "../crime/signal.ts";
import { executeBladeburner } from "./execute.ts";
import { bladeburnerErrorText, observeBladeburner } from "./observe.ts";
import { bladeburnerDecisionLine, decideBladeburner } from "./strategy.ts";
import {
  bladeburnerInactiveStatus,
  bladeburnerStatusSummary,
  writeBladeburnerStatus,
} from "./status.ts";
import type {
  BladeburnerCurrentAction,
  BladeburnerDecision,
  BladeburnerExecution,
  BladeburnerObservation,
  BladeburnerStatus,
  BladeburnerWorkerPort,
} from "./types.ts";

export interface BladeburnerCycle {
  readonly status: BladeburnerStatus;
  readonly observation: BladeburnerObservation | null;
  readonly decision: BladeburnerDecision | null;
  readonly execution: BladeburnerExecution | null;
}

export function runBladeburnerOnce(
  ns: BladeburnerWorkerPort,
  config: Config,
  now: number,
): BladeburnerCycle {
  const log = (line: string): void => {
    ns.print(line);
  };
  const cfg = config.bladeburner;
  const persist = (status: BladeburnerStatus): void => {
    const warning = writeBladeburnerStatus(ns, status);
    if (warning !== null) log(`WARN ${warning}`);
  };
  try {
    if (!cfg.enabled) {
      const reason = "bladeburner.enabled is false";
      const status = bladeburnerInactiveStatus({
        now,
        state: "disabled",
        reason,
        evalIntervalSec: cfg.evalIntervalSec,
        lastError: null,
      });
      log(`bladeburner: disabled (${reason})`);
      persist(status);
      return { status, observation: null, decision: null, execution: null };
    }
    const obs = observeBladeburner(ns, now);
    if (obs.kind === "failed") {
      const status: BladeburnerStatus = {
        ...bladeburnerInactiveStatus({
          now,
          state: "unavailable",
          reason: `evaluation failed: ${obs.reason}`,
          evalIntervalSec: cfg.evalIntervalSec,
          lastError: obs.reason,
        }),
        state: "running",
      };
      log(`WARN bladeburner: evaluation skipped: ${obs.reason}`);
      persist(status);
      return { status, observation: obs, decision: null, execution: null };
    }
    const crime = readCrimeSignal(ns, now, config.crime.signalMaxAgeMs);
    const deferForCrime =
      obs.kind === "available" && crime.required && !obs.bladesSimulacrum
        ? `crime: ${HOMICIDE_CRIME} in progress (kills ${crime.signal?.kills ?? 0}/${crime.signal?.targetKills ?? config.crime.targetKills}); deferring Bladeburner actions`
        : undefined;
    const decision = decideBladeburner(
      obs,
      cfg,
      deferForCrime === undefined ? {} : { deferForCrime },
    );
    const execution = executeBladeburner(decision, ns, { log });
    const chosen = decision.actions.find((a) => a.type === "startAction");
    const chosenAction: BladeburnerCurrentAction | null =
      chosen !== undefined && chosen.type === "startAction"
        ? { type: chosen.actionType, name: chosen.name }
        : obs.kind === "available"
          ? obs.currentAction
          : null;
    const status = bladeburnerStatusSummary({
      now,
      evalIntervalSec: cfg.evalIntervalSec,
      obs,
      decisionReason: decision.reason,
      chosenAction,
      lastError: null,
    });
    const line = bladeburnerDecisionLine(decision);
    log(line);
    if (config.logging.tprintDecisions) {
      ns.tprint(line);
    }
    persist(status);
    return { status, observation: obs, decision, execution };
  } catch (error) {
    const message = bladeburnerErrorText(error);
    log(`ERROR bladeburner: evaluation failed: ${message}`);
    const status: BladeburnerStatus = {
      ...bladeburnerInactiveStatus({
        now,
        state: "unavailable",
        reason: `evaluation failed: ${message}`,
        evalIntervalSec: cfg.evalIntervalSec,
        lastError: message,
      }),
      state: "running",
    };
    try {
      persist(status);
    } catch {
      // writeBladeburnerStatus never throws.
    }
    return { status, observation: null, decision: null, execution: null };
  }
}
