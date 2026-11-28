/**
 * Canonical sleeve task identity (spec § 6.3): pure, no `ns`, no clock.
 *
 * A `TaskKey` is built from a task's identifying fields only; progress fields
 * (`cyclesWorked`, `tasksCompleted`, ...) never change it, so a running task
 * compares equal to itself from one evaluation to the next.
 */
import { formatHacknetNumber } from "../hacknet/status.ts";
import type {
  CrimeName,
  FactionWorkType,
  GymName,
  GymStat,
  SleeveTask,
  SleeveWrite,
  TaskKey,
} from "./types.ts";
import { GAME_CONSTANTS } from "./types.ts";

export const IDLE_TASK: TaskKey = "IDLE";
export const RECOVERY_TASK: TaskKey = "RECOVERY";
export const SYNCHRO_TASK: TaskKey = "SYNCHRO";
export const INFILTRATE_TASK: TaskKey = "INFILTRATE";
export const FIELD_ANALYSIS_TASK: TaskKey = `BLADEBURNER:General:${GAME_CONSTANTS.BLADEBURNER_FIELD_ANALYSIS}`;

/** Short number format shared with the Hacknet log lines (`5e9`, `3.75e3`). */
export const formatSleevesNumber = formatHacknetNumber;

export function crimeTask(crime: CrimeName): TaskKey {
  return `CRIME:${crime}`;
}

export function factionTask(faction: string, workType: FactionWorkType): TaskKey {
  return `FACTION:${faction}:${workType}`;
}

export function gymTask(gym: GymName, stat: GymStat): TaskKey {
  return `CLASS:${gym}:${stat}`;
}

/** `taskKey(getTask(i))` (spec § 6.3). `null` (idle) is `"IDLE"`. */
export function taskKey(task: SleeveTask | null): TaskKey {
  if (task === null) {
    return IDLE_TASK;
  }
  switch (task.type) {
    case "RECOVERY":
    case "SYNCHRO":
    case "INFILTRATE":
    case "SUPPORT":
      return task.type;
    case "CRIME":
      return `CRIME:${task.crimeType}`;
    case "FACTION":
      return `FACTION:${task.factionName}:${task.factionWorkType}`;
    case "CLASS":
      return `CLASS:${task.location}:${task.classType}`;
    case "COMPANY":
      return `COMPANY:${task.companyName}`;
    case "BLADEBURNER":
      return `BLADEBURNER:${task.actionType}:${task.actionName}`;
    default: {
      // A task type newer than v3.0.1 is a non-null foreign task.
      const unknown: { readonly type?: unknown } = task;
      return `OTHER:${String(unknown.type)}`;
    }
  }
}

export type ParsedTaskKey =
  | { readonly kind: "IDLE" | "RECOVERY" | "SYNCHRO" | "INFILTRATE" | "SUPPORT" }
  | { readonly kind: "CRIME"; readonly crime: string }
  | { readonly kind: "FACTION"; readonly faction: string; readonly workType: string }
  | { readonly kind: "CLASS"; readonly location: string; readonly classType: string }
  | { readonly kind: "COMPANY"; readonly company: string }
  | { readonly kind: "BLADEBURNER"; readonly actionType: string; readonly actionName: string }
  | { readonly kind: "OTHER"; readonly type: string };

const BARE_KINDS = new Set(["IDLE", "RECOVERY", "SYNCHRO", "INFILTRATE", "SUPPORT"]);

/** Split `head:rest` at the first colon and `rest` at its last colon. */
function splitTwo(rest: string): [string, string] {
  const at = rest.lastIndexOf(":");
  return at === -1 ? [rest, ""] : [rest.slice(0, at), rest.slice(at + 1)];
}

/** Inverse of `taskKey` for the identifying fields. Unknown shapes parse as `OTHER`. */
export function parseTaskKey(key: TaskKey): ParsedTaskKey {
  if (BARE_KINDS.has(key)) {
    return { kind: key as "IDLE" | "RECOVERY" | "SYNCHRO" | "INFILTRATE" | "SUPPORT" };
  }
  const colon = key.indexOf(":");
  const head = colon === -1 ? key : key.slice(0, colon);
  const rest = colon === -1 ? "" : key.slice(colon + 1);
  switch (head) {
    case "CRIME":
      return { kind: "CRIME", crime: rest };
    case "FACTION": {
      const [faction, workType] = splitTwo(rest);
      return { kind: "FACTION", faction, workType };
    }
    case "CLASS": {
      const [location, classType] = splitTwo(rest);
      return { kind: "CLASS", location, classType };
    }
    case "COMPANY":
      return { kind: "COMPANY", company: rest };
    case "BLADEBURNER": {
      // Action types never contain a colon; action names may contain spaces.
      const at = rest.indexOf(":");
      return at === -1
        ? { kind: "BLADEBURNER", actionType: rest, actionName: "" }
        : { kind: "BLADEBURNER", actionType: rest.slice(0, at), actionName: rest.slice(at + 1) };
    }
    case "OTHER":
      return { kind: "OTHER", type: rest };
    default:
      return { kind: "OTHER", type: key };
  }
}

/** The faction a FACTION key works for, else `null`. */
export function taskFaction(key: TaskKey | null): string | null {
  if (key === null) {
    return null;
  }
  const parsed = parseTaskKey(key);
  return parsed.kind === "FACTION" ? parsed.faction : null;
}

/** True for any Bladeburner-side sleeve task (an action or Infiltrate Synthoids). */
export function isBladeburnerTask(key: TaskKey | null): boolean {
  return key === INFILTRATE_TASK || (key !== null && key.startsWith("BLADEBURNER:"));
}

/** True for a Bladeburner contract task (the game allows one sleeve per contract). */
export function isBladeburnerContractTask(key: TaskKey | null): boolean {
  return key !== null && key.startsWith("BLADEBURNER:Contracts:");
}

/**
 * The live TaskKey a successful write produces. Travel idles the sleeve
 * (`Sleeve.ts(person):192-195`), so it produces `"IDLE"`.
 */
export function writeTaskKey(write: SleeveWrite): TaskKey {
  switch (write.call) {
    case "setToShockRecovery":
      return RECOVERY_TASK;
    case "setToSynchronize":
      return SYNCHRO_TASK;
    case "setToCommitCrime":
      return crimeTask(write.crime);
    case "setToFactionWork":
      return factionTask(write.faction, write.workType);
    case "setToGymWorkout":
      return gymTask(write.gym, write.stat);
    case "travel":
      return IDLE_TASK;
    case "setToBladeburnerAction":
      return write.action === GAME_CONSTANTS.BLADEBURNER_INFILTRATE
        ? INFILTRATE_TASK
        : `BLADEBURNER:General:${write.action}`;
  }
}
