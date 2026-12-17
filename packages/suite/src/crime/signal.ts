/**
 * Player homicide objective and the main → Bladeburner worker signal.
 *
 * Bitburner resets `numPeopleKilled` on every prestige (augmentation install
 * and BitNode entry), so the suite must recommit Homicide after each reset
 * until `crime.targetKills` is reached. The orchestrator is the single writer
 * of `/data/status.json`; the Bladeburner worker reads the `crime` block from
 * it and defers its own exclusive player actions while the target is unmet.
 */
import type { Config } from "../config/types.ts";
import { STATUS_PATH } from "../orchestrator/signal.ts";
import type { Action, ActionResult, Observation } from "../orchestrator/types.ts";

export { STATUS_PATH };
export const HOMICIDE_CRIME = "Homicide";

export interface CrimeStatusRecord {
  readonly required: boolean;
  readonly crime: string;
  readonly kills: number;
  readonly targetKills: number;
  readonly active: boolean;
}

export interface CrimeSignalRead {
  readonly required: boolean;
  readonly signal: CrimeStatusRecord | null;
  readonly why: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** True when the player is known to be below the configured kill target. */
export function homicideRequired(
  kills: number | undefined,
  config: Config["crime"],
): boolean {
  return (
    config.enabled &&
    finiteNumber(kills) &&
    kills < config.targetKills
  );
}

/** The `crime` status block the orchestrator writes into `/data/status.json`. */
export function buildCrimeStatus(
  observation: Observation,
  config: Config,
  options: { readonly bitnodeComplete?: boolean } = {},
): CrimeStatusRecord {
  const kills = finiteNumber(observation.player.numPeopleKilled)
    ? observation.player.numPeopleKilled
    : 0;
  const work = observation.player.currentWork;
  return {
    required:
      observation.singularityAvailable &&
      options.bitnodeComplete !== true &&
      homicideRequired(observation.player.numPeopleKilled, config.crime),
    crime: HOMICIDE_CRIME,
    kills,
    targetKills: config.crime.targetKills,
    active:
      work?.type === "CRIME" &&
      work.crimeType === HOMICIDE_CRIME,
  };
}

/** True when crime is enabled on an unlocked save but the kill counter is missing. */
export function crimeKillsWarning(
  observation: Observation,
  config: Config,
): string | undefined {
  if (!config.crime.enabled || !observation.singularityAvailable) {
    return undefined;
  }
  return finiteNumber(observation.player.numPeopleKilled)
    ? undefined
    : "crime: player numPeopleKilled unavailable; Homicide target cannot be evaluated";
}

/**
 * Apply the player-state changes of executed actions to a tick observation so
 * the status crime block reflects the post-execution state (e.g. active on the
 * first Homicide tick, zero kills on an install-reset tick).
 */
export function observationAfterExecution(
  observation: Observation,
  actions: readonly Action[],
  results: readonly ActionResult[],
): Observation {
  let kills = observation.player.numPeopleKilled;
  let currentWork = observation.player.currentWork ?? null;
  let changed = false;
  const count = Math.min(actions.length, results.length);
  for (let index = 0; index < count; index += 1) {
    const action = actions[index];
    const outcome = results[index];
    if (action === undefined || outcome === undefined || !outcome.ok) {
      continue;
    }
    switch (action.type) {
      case "commitCrime":
        currentWork = { type: "CRIME", crimeType: action.crime };
        changed = true;
        break;
      case "stopAction":
        if (currentWork?.type === "CRIME") {
          currentWork = null;
          changed = true;
        }
        break;
      case "workForFaction":
        currentWork = {
          type: "FACTION",
          factionName: action.faction,
          factionWorkType: action.workType,
        };
        changed = true;
        break;
      case "installAugmentations":
      case "hackWorldDaemon":
        kills = 0;
        currentWork = null;
        changed = true;
        break;
      default:
        break;
    }
  }
  if (!changed) {
    return observation;
  }
  return {
    ...observation,
    player: {
      ...observation.player,
      ...(finiteNumber(kills) ? { numPeopleKilled: kills } : {}),
      currentWork,
    },
  };
}

/**
 * Parse the `crime` status block. Missing, malformed or stale signals are
 * treated as "no deferral" so a stopped orchestrator cannot freeze the
 * Bladeburner worker forever.
 */
export function parseCrimeSignal(
  statusText: string | null,
  now: number,
  maxAgeMs: number,
): CrimeSignalRead {
  if (statusText === null || statusText.trim() === "") {
    return { required: false, signal: null, why: "status file missing" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(statusText);
  } catch {
    return { required: false, signal: null, why: "status file unparseable" };
  }
  if (!isRecord(parsed)) {
    return { required: false, signal: null, why: "status file malformed" };
  }
  const crime = parsed["crime"];
  if (!isRecord(crime)) {
    return { required: false, signal: null, why: "no crime signal in status file" };
  }
  if (
    typeof crime["required"] !== "boolean" ||
    typeof crime["crime"] !== "string" ||
    !finiteNumber(crime["kills"]) ||
    !finiteNumber(crime["targetKills"]) ||
    typeof crime["active"] !== "boolean"
  ) {
    return { required: false, signal: null, why: "malformed crime signal in status file" };
  }
  const updatedAt = parsed["updatedAt"];
  if (!finiteNumber(updatedAt)) {
    return { required: false, signal: null, why: "malformed status timestamp" };
  }
  const ageMs = now - updatedAt;
  if (ageMs > maxAgeMs) {
    return {
      required: false,
      signal: null,
      why: `crime signal stale (age ${Math.round(ageMs)}ms > ${maxAgeMs}ms)`,
    };
  }
  const signal: CrimeStatusRecord = {
    required: crime["required"],
    crime: crime["crime"],
    kills: crime["kills"],
    targetKills: crime["targetKills"],
    active: crime["active"],
  };
  return { required: signal.required, signal, why: null };
}

/** Read the crime signal from `/data/status.json`. Never throws. */
export function readCrimeSignal(
  ns: {
    fileExists(path: string, host?: string): boolean;
    read(path: string): string;
  },
  now: number,
  maxAgeMs: number,
): CrimeSignalRead {
  try {
    if (!ns.fileExists(STATUS_PATH, "home")) {
      return { required: false, signal: null, why: "status file missing" };
    }
    return parseCrimeSignal(ns.read(STATUS_PATH), now, maxAgeMs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      required: false,
      signal: null,
      why: `status file unreadable: ${message}`,
    };
  }
}
