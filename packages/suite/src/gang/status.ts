/**
 * Status shaping and persistence for the gang worker (`/data/gang.json`).
 */
import type {
  GangBudget,
  GangExecution,
  GangObservation,
  GangStatus,
  GangWorkerPort,
} from "./types.ts";

export const GANG_PATH = "/data/gang.json";
const MS_PER_SECOND = 1000;

export function gangInactiveStatus(input: {
  readonly now: number;
  readonly state: "disabled" | "unavailable";
  readonly reason: string;
  readonly aggressiveness: GangStatus["aggressiveness"];
  readonly evalIntervalSec: number;
  readonly reserve: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}): GangStatus {
  return {
    at: input.now,
    state: input.state,
    reason: input.reason,
    faction: null,
    aggressiveness: input.aggressiveness,
    respect: 0,
    wanted: 0,
    territory: 0,
    power: 0,
    territoryWarfareEngaged: false,
    members: [],
    budget: { reserve: input.reserve, cap: 0, spent: 0 },
    nextEvalAt: input.now + input.evalIntervalSec * MS_PER_SECOND,
    configWarnings: [...input.configWarnings],
    lastError: input.lastError,
  };
}

export function gangStatusSummary(input: {
  readonly now: number;
  readonly evalIntervalSec: number;
  readonly aggressiveness: GangStatus["aggressiveness"];
  readonly obs: Extract<GangObservation, { kind: "available" }>;
  readonly decisionReason: string;
  readonly execution: GangExecution;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}): GangStatus {
  const { obs } = input;
  return {
    at: input.now,
    state: "running",
    reason: input.decisionReason,
    faction: obs.faction,
    aggressiveness: input.aggressiveness,
    respect: obs.respect,
    wanted: obs.wanted,
    territory: obs.territory,
    power: obs.power,
    territoryWarfareEngaged: obs.territoryWarfareEngaged,
    members: obs.members.map((member) => ({ name: member.name, task: member.task })),
    budget: input.execution.budget,
    nextEvalAt: input.now + input.evalIntervalSec * MS_PER_SECOND,
    configWarnings: [...input.configWarnings],
    lastError: input.lastError,
  };
}

export function gangFailedStatus(input: {
  readonly now: number;
  readonly reason: string;
  readonly aggressiveness: GangStatus["aggressiveness"];
  readonly evalIntervalSec: number;
  readonly reserve: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string;
}): GangStatus {
  return {
    ...gangInactiveStatus({
      now: input.now,
      state: "unavailable",
      reason: input.reason,
      aggressiveness: input.aggressiveness,
      evalIntervalSec: input.evalIntervalSec,
      reserve: input.reserve,
      configWarnings: input.configWarnings,
      lastError: input.lastError,
    }),
    state: "running",
  };
}

export function writeGangStatus(
  ns: Pick<GangWorkerPort, "write">,
  status: GangStatus,
): string | null {
  try {
    ns.write(GANG_PATH, `${JSON.stringify(status, null, 2)}\n`, "w");
    return null;
  } catch (error) {
    return `gang: could not write ${GANG_PATH}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export type { GangBudget };
