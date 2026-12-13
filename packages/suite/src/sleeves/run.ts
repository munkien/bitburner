/**
 * One sleeves evaluation (spec § 4.1 `run.ts`): resolve the config for the
 * current BitNode, observe, read coordination, decide, execute, save and log.
 *
 * `now` comes from the caller (the worker passes `Date.now()`, tests the fake
 * clock). The whole evaluation is wrapped: an unexpected exception is logged
 * as `sleeves: evaluation failed: <msg>`, lands in `status.lastError`, and the
 * state is carried unchanged to the next evaluation (spec § 7.6).
 */
import type { Config } from "../config/types.ts";
import { STATUS_PATH } from "../orchestrator/ledger.ts";
import { resolveSleevesConfig } from "./config.ts";
import { readCoordination } from "./coordination.ts";
import { executeSleeves, type SleeveExecution } from "./execute.ts";
import { errorText, observeSleeves } from "./observe.ts";
import { loadSleevesState, saveSleevesState } from "./state.ts";
import { sleevesDecisionLine, sleevesInactiveStatus, sleevesStatusSummary } from "./status.ts";
import { decideSleeves } from "./strategy.ts";
import type {
  ResolvedSleevesConfig,
  SleeveDecision,
  SleeveObservation,
  SleevesState,
  SleevesStatus,
  SleeveWorkerPort,
} from "./types.ts";

export interface SleevesCycle {
  /** State to carry into the next evaluation (also persisted). */
  readonly state: SleevesState;
  readonly status: SleevesStatus;
  readonly observation: SleeveObservation | null;
  readonly decision: SleeveDecision | null;
  readonly execution: SleeveExecution | null;
  /** The resolved config of this evaluation (`null` if resolution never ran). */
  readonly config: ResolvedSleevesConfig | null;
  /** Identity of the config-warning set already printed (print once per distinct set). */
  readonly printedWarnings: string;
}

export interface SleevesOnceOptions {
  /** In-memory state from the previous evaluation; read from `/data/sleeves.json` when absent. */
  readonly state?: SleevesState;
  /** `printedWarnings` of the previous evaluation. */
  readonly printedWarnings?: string;
}

function readStatusText(ns: SleeveWorkerPort): string | null {
  try {
    return ns.fileExists(STATUS_PATH, "home") ? ns.read(STATUS_PATH) : null;
  } catch {
    return null;
  }
}

/** Run one evaluation. Never throws. */
export function runSleevesOnce(
  ns: SleeveWorkerPort,
  config: Config,
  now: number,
  options: SleevesOnceOptions = {},
): SleevesCycle {
  const log = (line: string): void => {
    ns.print(line);
  };
  let state: SleevesState;
  const stateWarnings: string[] = [];
  if (options.state === undefined) {
    const loaded = loadSleevesState(ns);
    state = loaded.state;
    for (const warning of loaded.warnings) {
      log(`WARN ${warning}`);
      stateWarnings.push(warning);
    }
  } else {
    state = options.state;
  }
  let printedWarnings = options.printedWarnings ?? "";
  let bitNode = 0;
  let resolved: ResolvedSleevesConfig | null = null;
  let warnings: string[] = [];
  let observation: SleeveObservation | null = null;

  const finish = (status: SleevesStatus, next: SleevesState): void => {
    const failure = saveSleevesState(ns, next, status);
    if (failure !== null) {
      log(`WARN ${failure}`);
    }
  };

  try {
    try {
      bitNode = ns.getResetInfo().currentNode;
    } catch {
      // observeSleeves reports the failure as unavailable below.
    }
    const resolution = resolveSleevesConfig(config.sleeves, bitNode);
    resolved = resolution.config;
    warnings = resolution.warnings;
    const key = JSON.stringify(warnings);
    if (key !== printedWarnings) {
      for (const warning of warnings) {
        log(`WARN sleeves: config warning: ${warning}`);
      }
      printedWarnings = key;
    }
    const allWarnings = [...warnings, ...stateWarnings];
    const inactive = (kind: "unavailable" | "disabled", reason: string): SleevesCycle => {
      const status = sleevesInactiveStatus({
        now,
        state: kind,
        reason,
        bitNode,
        evalIntervalSec: resolution.config.evalIntervalSec,
        reserve: resolution.config.reserve,
        configWarnings: allWarnings,
        lastError: null,
      });
      finish(status, state);
      return {
        state,
        status,
        observation,
        decision: null,
        execution: null,
        config: resolution.config,
        printedWarnings,
      };
    };

    // The resolved value alone decides (a node override may turn sleeves on
    // over a disabled base); S4's launcher resolves the same override.
    if (!resolution.config.enabled) {
      const reason = config.sleeves.enabled
        ? `sleeves.bitnodeOverrides.${bitNode}.enabled is false`
        : "sleeves.enabled is false";
      log(`sleeves: disabled (${reason})`);
      return inactive("disabled", reason);
    }

    const observed = observeSleeves(ns, now);
    if ("failed" in observed) {
      // Transient (spec § 7.1 permits exit only on lost access): skip this
      // evaluation, record it, keep the state and keep the worker running.
      log(`WARN sleeves: evaluation skipped: ${observed.failed}`);
      const status = sleevesInactiveStatus({
        now,
        state: "running",
        reason: `evaluation skipped: ${observed.failed}`,
        bitNode,
        evalIntervalSec: resolution.config.evalIntervalSec,
        reserve: resolution.config.reserve,
        configWarnings: allWarnings,
        lastError: observed.failed,
      });
      finish(status, state);
      return {
        state,
        status,
        observation,
        decision: null,
        execution: null,
        config: resolution.config,
        printedWarnings,
      };
    }
    const obs = observed;
    observation = obs;
    if ("unavailable" in obs) {
      log(`sleeves: unavailable — ${obs.unavailable}`);
      return inactive("unavailable", obs.unavailable);
    }

    const maxAge = resolution.config.coordinationMaxAgeSec;
    const read = readCoordination(readStatusText(ns), now, maxAge);
    // Gang faction unknown (a gang read threw): fail safe — no faction phase
    // this evaluation, rather than trusting `gangFaction: null` (Iron Law 9).
    let decideCoordination = read.coordination;
    if (obs.gangReadError !== undefined) {
      log(`WARN sleeves: faction phase skipped: gang faction unknown (${obs.gangReadError})`);
      if (decideCoordination !== null) {
        decideCoordination = { ...decideCoordination, repFactions: [] };
      }
    }
    const decision = decideSleeves(
      obs,
      resolution.config,
      { now, money: obs.money, coordination: decideCoordination, coordinationWhy: read.why },
      state,
    );
    for (const event of decision.events) {
      log(`sleeves: ${event}`);
    }
    const execution = executeSleeves(decision, ns, resolution.config, {
      obs,
      now,
      coordination: read.coordination,
      rereadCoordination: () => readCoordination(readStatusText(ns), now, maxAge),
      log,
    });
    const status = sleevesStatusSummary({
      now,
      evalIntervalSec: resolution.config.evalIntervalSec,
      obs,
      decision: { ...decision, configWarnings: warnings },
      execution,
      coordination: read.coordination,
      configWarnings: allWarnings,
      lastError: null,
    });
    const line = sleevesDecisionLine(
      status,
      execution.writes.filter((w) => w.outcome === "ok").length,
    );
    log(line);
    if (config.logging.tprintDecisions) {
      ns.tprint(line);
    }
    finish(status, execution.state);
    return {
      state: execution.state,
      status,
      observation,
      decision: { ...decision, configWarnings: warnings },
      execution,
      config: resolution.config,
      printedWarnings,
    };
  } catch (error) {
    const message = errorText(error);
    log(`ERROR sleeves: evaluation failed: ${message}`);
    const status = sleevesInactiveStatus({
      now,
      state: "running",
      reason: `evaluation failed: ${message}`,
      bitNode,
      evalIntervalSec: resolved?.evalIntervalSec ?? config.sleeves.evalIntervalSec,
      reserve: resolved?.reserve ?? config.sleeves.reserve,
      configWarnings: warnings,
      lastError: message,
    });
    try {
      finish(status, state);
    } catch {
      // saveSleevesState never throws; belt and braces for the never-crash rule.
    }
    return {
      state,
      status,
      observation,
      decision: null,
      execution: null,
      config: resolved,
      printedWarnings,
    };
  }
}
