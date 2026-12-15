/** Status shaping and persistence for the corporation worker (`/data/corporation.json`). */
import type {
  CorporationBudget,
  CorporationExecution,
  CorporationObservation,
  CorporationStatus,
  CorporationWorkerPort,
} from "./types.ts";

export const CORPORATION_PATH = "/data/corporation.json";
const MS_PER_SECOND = 1000;

export function corporationInactiveStatus(input: {
  readonly now: number;
  readonly state: "disabled" | "unavailable";
  readonly reason: string;
  readonly evalIntervalSec: number;
  readonly reserve: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}): CorporationStatus {
  return {
    at: input.now,
    state: input.state,
    reason: input.reason,
    corporation: null,
    funds: 0,
    revenue: 0,
    expenses: 0,
    division: null,
    industry: null,
    divisionProfit: 0,
    budget: { reserve: input.reserve, cap: 0, spent: 0 },
    nextEvalAt: input.now + input.evalIntervalSec * MS_PER_SECOND,
    configWarnings: [...input.configWarnings],
    lastError: input.lastError,
  };
}

export function corporationStatusSummary(input: {
  readonly now: number;
  readonly evalIntervalSec: number;
  readonly obs: CorporationObservation;
  readonly decisionReason: string;
  readonly execution: CorporationExecution;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}): CorporationStatus {
  const obs = input.obs;
  const division = obs.kind === "available" ? (obs.divisions[0] ?? null) : null;
  const divisionProfit =
    division === null
      ? 0
      : division.info.lastCycleRevenue - division.info.lastCycleExpenses;
  return {
    at: input.now,
    state: obs.kind === "no-corporation" && input.execution.results.length === 0 ? "unavailable" : "running",
    reason: input.decisionReason,
    corporation: obs.kind === "available" ? obs.corporation.name : null,
    funds: obs.kind === "available" ? obs.corporation.funds : 0,
    revenue: obs.kind === "available" ? obs.corporation.revenue : 0,
    expenses: obs.kind === "available" ? obs.corporation.expenses : 0,
    division: division?.info.name ?? null,
    industry: division?.info.industry ?? null,
    divisionProfit,
    budget: input.execution.budget,
    nextEvalAt: input.now + input.evalIntervalSec * MS_PER_SECOND,
    configWarnings: [...input.configWarnings],
    lastError: input.lastError,
  };
}

export function corporationFailedStatus(input: {
  readonly now: number;
  readonly reason: string;
  readonly evalIntervalSec: number;
  readonly reserve: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string;
}): CorporationStatus {
  return {
    ...corporationInactiveStatus({
      now: input.now,
      state: "unavailable",
      reason: input.reason,
      evalIntervalSec: input.evalIntervalSec,
      reserve: input.reserve,
      configWarnings: input.configWarnings,
      lastError: input.lastError,
    }),
    state: "running",
  };
}

export function writeCorporationStatus(
  ns: Pick<CorporationWorkerPort, "write">,
  status: CorporationStatus,
): string | null {
  try {
    ns.write(CORPORATION_PATH, `${JSON.stringify(status, null, 2)}\n`, "w");
    return null;
  } catch (error) {
    return `corporation: could not write ${CORPORATION_PATH}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export type { CorporationBudget };
