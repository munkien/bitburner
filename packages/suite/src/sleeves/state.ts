/**
 * `/data/sleeves.json` (spec § 6.1): the worker's durable state plus the last
 * evaluation's status. The only writer of that file.
 *
 * A missing file is a fresh start. A corrupt, non-JSON or wrong-version file
 * starts empty with a warning; a malformed record is replaced by an empty
 * record (first sight) with a warning. The file is never deleted: the next
 * evaluation simply overwrites it. A failed write is reported, never thrown,
 * so the worker carries its in-memory state to the next evaluation.
 */
import { EMPTY_RECORD, EMPTY_SLEEVES_STATE } from "./strategy.ts";
import type {
  FactionWorkType,
  SleeveManualWindow,
  SleeveRecord,
  SleevesFile,
  SleevesState,
  SleevesStatus,
  SleeveWorkerPort,
} from "./types.ts";
import { errorText } from "./observe.ts";

export const SLEEVES_PATH = "/data/sleeves.json";

const FILE_VERSION = 1;
const WORK_TYPES: readonly FactionWorkType[] = ["hacking", "field", "security"];
const UNREADABLE = "sleeves: state file unreadable — starting empty";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseManual(value: unknown): SleeveManualWindow | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    !isObject(value) ||
    !isNumber(value["since"]) ||
    !isNumber(value["until"]) ||
    typeof value["task"] !== "string"
  ) {
    return undefined;
  }
  return { since: value["since"], until: value["until"], task: value["task"] };
}

function parseRejected(value: unknown): SleeveRecord["rejectedWork"] | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const out: Record<string, FactionWorkType[]> = {};
  for (const [faction, types] of Object.entries(value)) {
    if (!Array.isArray(types) || !types.every((t) => WORK_TYPES.includes(t as FactionWorkType))) {
      return undefined;
    }
    out[faction] = types as FactionWorkType[];
  }
  return out;
}

function parseRecord(value: unknown): SleeveRecord | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const lastSet = value["lastSet"];
  const lastSetAt = value["lastSetAt"];
  const manual = parseManual(value["manual"]);
  const rejectedWork = parseRejected(value["rejectedWork"]);
  if (
    (lastSet !== null && typeof lastSet !== "string") ||
    (lastSetAt !== null && !isNumber(lastSetAt)) ||
    manual === undefined ||
    rejectedWork === undefined
  ) {
    return undefined;
  }
  return { lastSet, lastSetAt, manual, rejectedWork };
}

function parseMarker(value: unknown): SleevesState["resetMarker"] | undefined {
  if (value === null) {
    return null;
  }
  if (!isObject(value) || !isNumber(value["lastAugReset"]) || !isNumber(value["lastNodeReset"])) {
    return undefined;
  }
  return { lastAugReset: value["lastAugReset"], lastNodeReset: value["lastNodeReset"] };
}

/** Parse the file's text. Never throws; anything unrecognised starts empty with a warning. */
export function parseSleevesFile(text: string): { state: SleevesState; warnings: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { state: EMPTY_SLEEVES_STATE, warnings: [`${UNREADABLE} (not JSON)`] };
  }
  if (!isObject(raw) || raw["version"] !== FILE_VERSION) {
    return {
      state: EMPTY_SLEEVES_STATE,
      warnings: [`${UNREADABLE} (unknown version or shape)`],
    };
  }
  const state = raw["state"];
  const marker = isObject(state) ? parseMarker(state["resetMarker"]) : undefined;
  if (
    !isObject(state) ||
    marker === undefined ||
    !Array.isArray(state["sleeves"]) ||
    typeof state["bladeburnerInfiltrating"] !== "boolean"
  ) {
    return { state: EMPTY_SLEEVES_STATE, warnings: [`${UNREADABLE} (malformed state)`] };
  }
  const warnings: string[] = [];
  const sleeves = (state["sleeves"] as unknown[]).map((entry, index) => {
    const record = parseRecord(entry);
    if (record === undefined) {
      warnings.push(`sleeves: malformed record for sleeve ${index} in ${SLEEVES_PATH}; reset`);
      return EMPTY_RECORD;
    }
    return record;
  });
  return {
    state: {
      resetMarker: marker,
      sleeves,
      bladeburnerInfiltrating: state["bladeburnerInfiltrating"],
    },
    warnings,
  };
}

export function serializeSleevesFile(state: SleevesState, status: SleevesStatus): string {
  const file: SleevesFile = { version: FILE_VERSION, state, status };
  return JSON.stringify(file);
}

/** Load the state; a missing file is a fresh start, not a warning. Never throws. */
export function loadSleevesState(ns: Pick<SleeveWorkerPort, "fileExists" | "read">): {
  state: SleevesState;
  warnings: string[];
} {
  try {
    if (!ns.fileExists(SLEEVES_PATH, "home")) {
      return { state: EMPTY_SLEEVES_STATE, warnings: [] };
    }
    return parseSleevesFile(ns.read(SLEEVES_PATH));
  } catch (error) {
    return { state: EMPTY_SLEEVES_STATE, warnings: [`${UNREADABLE} (${errorText(error)})`] };
  }
}

/** Overwrite the file (mode "w"); returns a warning instead of throwing on failure. */
export function saveSleevesState(
  ns: Pick<SleeveWorkerPort, "write">,
  state: SleevesState,
  status: SleevesStatus,
): string | null {
  try {
    ns.write(SLEEVES_PATH, serializeSleevesFile(state, status), "w");
    return null;
  } catch (error) {
    return `sleeves: could not write ${SLEEVES_PATH}: ${errorText(error)}; keeping in-memory state`;
  }
}
