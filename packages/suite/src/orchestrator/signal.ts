/**
 * Main → module-worker signal read from `/data/status.json`.
 *
 * The orchestrator worker writes `savingFor` (the augmentation the planner is
 * saving for) and `bitnodeComplete` on every status write. Module workers read
 * only those fields; they never write `/data/status.json` themselves, so the
 * status file stays single-writer while the workers own their own state files.
 */
import type { SavingFor } from "./types.ts";

export const STATUS_PATH = "/data/status.json";

export interface MainSignal {
  readonly savingFor: SavingFor | null;
  readonly bitnodeComplete: boolean;
  readonly updatedAt: number | null;
}

const EMPTY_SIGNAL: MainSignal = Object.freeze({
  savingFor: null,
  bitnodeComplete: false,
  updatedAt: null,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSavingFor(value: unknown): SavingFor | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    isRecord(value) &&
    typeof value["name"] === "string" &&
    typeof value["price"] === "number" &&
    Number.isFinite(value["price"]) &&
    value["price"] >= 0
  ) {
    return { name: value["name"], price: value["price"] };
  }
  return undefined;
}

/** Parse the main signal out of raw `/data/status.json` text. Never throws. */
export function parseMainSignal(text: string | null): MainSignal {
  if (text === null || text.trim() === "") {
    return EMPTY_SIGNAL;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return EMPTY_SIGNAL;
  }
  if (!isRecord(parsed)) {
    return EMPTY_SIGNAL;
  }
  const updatedAt =
    typeof parsed["updatedAt"] === "number" && Number.isFinite(parsed["updatedAt"])
      ? parsed["updatedAt"]
      : null;
  let savingFor = parseSavingFor(parsed["savingFor"]);
  if (savingFor === undefined) {
    // Backward compatibility with older status files that only carried the
    // sleeves coordination block.
    const coordination = parsed["coordination"];
    if (isRecord(coordination)) {
      savingFor = parseSavingFor(coordination["savingFor"]);
    }
  }
  const bitnodeComplete = parsed["bitnodeComplete"] === true;
  return {
    savingFor: savingFor ?? null,
    bitnodeComplete,
    updatedAt,
  };
}

/** Read the main signal from `/data/status.json`; missing/unreadable is empty. */
export function readMainSignal(ns: {
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
}): MainSignal {
  try {
    if (!ns.fileExists(STATUS_PATH, "home")) {
      return EMPTY_SIGNAL;
    }
    return parseMainSignal(ns.read(STATUS_PATH));
  } catch {
    return EMPTY_SIGNAL;
  }
}
