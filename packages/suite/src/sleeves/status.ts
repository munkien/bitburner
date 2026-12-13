/**
 * Pure status shaping for the sleeves worker (spec § 7.9–7.10), mirroring
 * `hacknet/status.ts`: the `SleevesStatus` block of `/data/sleeves.json` and
 * the one decision line per evaluation on the print channel.
 */
import type { SleeveExecution } from "./execute.ts";
import type {
  SleeveDecision,
  SleeveObservationAvailable,
  SleevesCoordination,
  SleevesStatus,
} from "./types.ts";

const MS_PER_SECOND = 1000;

export interface SleevesStatusInput {
  readonly now: number;
  readonly evalIntervalSec: number;
  readonly obs: SleeveObservationAvailable;
  readonly decision: SleeveDecision;
  /** Also the source of `coordination`: the snapshot backing `paused` (spec § 7.10). */
  readonly execution: SleeveExecution;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}

function coordinationStatus(
  coordination: SleevesCoordination | null,
  now: number,
): SleevesStatus["coordination"] {
  return {
    fresh: coordination !== null,
    ageSec: coordination === null ? null : Math.max(0, (now - coordination.at) / MS_PER_SECOND),
    savingFor: coordination?.savingFor?.name ?? null,
    repFactions: coordination?.repFactions.map((entry) => entry.faction) ?? [],
    playerFaction: coordination?.playerFaction ?? null,
  };
}

/** The status of a running evaluation. */
export function sleevesStatusSummary(input: SleevesStatusInput): SleevesStatus {
  const { now, obs, decision, execution } = input;
  const records = execution.state.sleeves;
  // What was executed (degrades applied), never the plan (spec § 7.10).
  const sleeves = execution.assignments.map((a) => {
    const snap = obs.sleeves.find((s) => s.index === a.sleeve);
    const person = snap === undefined || "readError" in snap ? null : snap.person;
    const manual = a.phase === "manual" ? (records[a.sleeve]?.manual ?? null) : null;
    return {
      index: a.sleeve,
      phase: a.phase,
      task: execution.liveTasks[a.sleeve] ?? "UNKNOWN",
      desired: a.desired,
      shock: person?.shock ?? null,
      sync: person?.sync ?? null,
      manualUntil: manual?.until ?? null,
      manualRemainingSec:
        manual === null ? null : Math.max(0, Math.ceil((manual.until - now) / MS_PER_SECOND)),
      reason: a.reason,
    };
  });
  return {
    at: now,
    state: "running",
    reason:
      obs.sleeves.length === 0 ? "no sleeves owned" : (execution.paused?.reason ?? decision.reason),
    bitNode: obs.bitNode,
    numSleeves: obs.sleeves.length,
    nextEvalAt: now + input.evalIntervalSec * MS_PER_SECOND,
    paused: execution.paused !== null,
    pauseReason: execution.paused?.reason ?? null,
    budget: execution.budget,
    sleeves,
    purchases: execution.purchases.map((p) => ({
      kind: p.kind,
      sleeve: p.sleeve,
      what: p.what,
      cost: p.cost,
      ok: p.ok,
    })),
    configWarnings: [...input.configWarnings],
    coordination: coordinationStatus(execution.coordination, now),
    lastError: input.lastError,
  };
}

/** The status when no evaluation ran: disabled, unavailable, or a failed evaluation. */
export function sleevesInactiveStatus(input: {
  readonly now: number;
  readonly state: "running" | "unavailable" | "disabled";
  readonly reason: string;
  readonly bitNode: number;
  readonly evalIntervalSec: number;
  readonly reserve: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}): SleevesStatus {
  return {
    at: input.now,
    state: input.state,
    reason: input.reason,
    bitNode: input.bitNode,
    numSleeves: 0,
    nextEvalAt: input.now + input.evalIntervalSec * MS_PER_SECOND,
    paused: false,
    pauseReason: null,
    budget: { reserve: input.reserve, cap: 0, spent: 0 },
    sleeves: [],
    purchases: [],
    configWarnings: [...input.configWarnings],
    coordination: coordinationStatus(null, input.now),
    lastError: input.lastError,
  };
}

/** One summary line per evaluation (spec § 7.9). */
export function sleevesDecisionLine(status: SleevesStatus, writes: number): string {
  const buys = status.purchases.filter((p) => p.ok).length;
  return `sleeves: decision sleeves=${status.numSleeves} writes=${writes} buys=${buys} paused=${status.paused ? "yes" : "no"} reason=${status.reason}`;
}
