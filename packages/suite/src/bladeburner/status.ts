/** Status shaping and persistence for the Bladeburner worker (`/data/bladeburner.json`). */
import type {
  BladeburnerCurrentAction,
  BladeburnerObservation,
  BladeburnerStatus,
  BladeburnerWorkerPort,
} from "./types.ts";

export const BLADEBURNER_PATH = "/data/bladeburner.json";
const MS_PER_SECOND = 1000;

export function bladeburnerInactiveStatus(input: {
  readonly now: number;
  readonly state: "disabled" | "unavailable";
  readonly reason: string;
  readonly evalIntervalSec: number;
  readonly lastError: string | null;
}): BladeburnerStatus {
  return {
    at: input.now,
    state: input.state,
    reason: input.reason,
    inDivision: false,
    rank: 0,
    skillPoints: 0,
    city: null,
    stamina: 0,
    maxStamina: 0,
    staminaPercent: 0,
    hp: 0,
    hpMax: 0,
    hpPercent: 0,
    currentAction: null,
    chosenAction: null,
    nextEvalAt: input.now + input.evalIntervalSec * MS_PER_SECOND,
    configWarnings: [],
    lastError: input.lastError,
  };
}

export function bladeburnerStatusSummary(input: {
  readonly now: number;
  readonly evalIntervalSec: number;
  readonly obs: BladeburnerObservation;
  readonly decisionReason: string;
  readonly chosenAction: BladeburnerCurrentAction | null;
  readonly lastError: string | null;
}): BladeburnerStatus {
  const obs = input.obs;
  if (obs.kind !== "available") {
    return {
      ...bladeburnerInactiveStatus({
        now: input.now,
        state: "unavailable",
        reason: input.decisionReason,
        evalIntervalSec: input.evalIntervalSec,
        lastError: input.lastError,
      }),
      inDivision: false,
    };
  }
  return {
    at: input.now,
    state: "running",
    reason: input.decisionReason,
    inDivision: true,
    rank: obs.rank,
    skillPoints: obs.skillPoints,
    city: obs.city,
    stamina: obs.stamina,
    maxStamina: obs.maxStamina,
    staminaPercent: obs.staminaPercent,
    hp: obs.hpCurrent,
    hpMax: obs.hpMax,
    hpPercent: obs.hpPercent,
    currentAction: input.chosenAction ?? obs.currentAction,
    chosenAction: input.chosenAction,
    nextEvalAt: input.now + input.evalIntervalSec * MS_PER_SECOND,
    configWarnings: [],
    lastError: input.lastError,
  };
}

export function writeBladeburnerStatus(
  ns: Pick<BladeburnerWorkerPort, "write">,
  status: BladeburnerStatus,
): string | null {
  try {
    ns.write(BLADEBURNER_PATH, `${JSON.stringify(status, null, 2)}\n`, "w");
    return null;
  } catch (error) {
    return `bladeburner: could not write ${BLADEBURNER_PATH}: ${error instanceof Error ? error.message : String(error)}`;
  }
}
