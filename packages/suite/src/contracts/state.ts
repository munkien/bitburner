/**
 * `/data/contracts.json` (spec § 6): the worker's durable skip set plus the
 * last cycle's summary. A missing or corrupt file starts empty with a warning;
 * it is never thrown on and never deleted (it is simply overwritten by the
 * next cycle's write).
 */
import type {
  ContractsCycleSummary,
  ContractsNs,
  ContractsState,
  ContractsStatus,
  SkippedContract,
} from "./types.ts";

export const CONTRACTS_PATH = "/data/contracts.json";

export const EMPTY_CONTRACTS_STATE: ContractsState = { skipped: [] };

function isSkipped(value: unknown): value is SkippedContract {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry["host"] === "string" &&
    typeof entry["file"] === "string" &&
    typeof entry["type"] === "string" &&
    typeof entry["reason"] === "string" &&
    typeof entry["at"] === "number"
  );
}

/** Parse the file's text into worker state; anything unrecognised yields empty state and a warning. */
export function parseContractsState(text: string): {
  state: ContractsState;
  warning?: string;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      state: EMPTY_CONTRACTS_STATE,
      warning: `contracts: ${CONTRACTS_PATH} is not valid JSON; starting with an empty skip set`,
    };
  }
  const record =
    typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : undefined;
  if (record?.["version"] !== 1 || !Array.isArray(record["skipped"])) {
    return {
      state: EMPTY_CONTRACTS_STATE,
      warning: `contracts: ${CONTRACTS_PATH} has an unknown shape; starting with an empty skip set`,
    };
  }
  const entries = record["skipped"] as unknown[];
  const skipped = entries.filter(isSkipped);
  return skipped.length === entries.length
    ? { state: { skipped } }
    : {
        state: { skipped },
        warning: `contracts: dropped ${entries.length - skipped.length} malformed skip entr(ies) from ${CONTRACTS_PATH}`,
      };
}

/** Read the worker state from the game; a missing file is a fresh start, not a warning. */
export function readContractsState(ns: Pick<ContractsNs, "fileExists" | "read">): {
  state: ContractsState;
  warning?: string;
} {
  try {
    if (!ns.fileExists(CONTRACTS_PATH, "home")) {
      return { state: EMPTY_CONTRACTS_STATE };
    }
    return parseContractsState(ns.read(CONTRACTS_PATH));
  } catch (error) {
    return {
      state: EMPTY_CONTRACTS_STATE,
      warning: `contracts: ${CONTRACTS_PATH} unreadable (${error instanceof Error ? error.message : String(error)}); starting with an empty skip set`,
    };
  }
}

export function contractsStatus(
  state: ContractsState,
  lastCycle: ContractsCycleSummary,
): ContractsStatus {
  return { version: 1, skipped: state.skipped, lastCycle };
}

/** Overwrite `/data/contracts.json` (mode "w": v3.0.1 `write` defaults to append). */
export function writeContractsStatus(
  ns: Pick<ContractsNs, "write">,
  status: ContractsStatus,
): void {
  ns.write(CONTRACTS_PATH, JSON.stringify(status), "w");
}
