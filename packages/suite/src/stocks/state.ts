/**
 * `/data/stocks.json`: the stocks worker's single-writer durable file.
 *
 * Shape: `{ version: 1, state: StocksLedger, status?: StocksStatus }`.
 * `state` is the durable stock ledger (fallback flags, portfolio baseline,
 * open orders, tuning). `status` is the forward-feed summary the orchestrator
 * merges into `/data/status.json`; it is omitted on off-cadence cycles and when
 * the module is disabled, so a stale slice is never merged.
 *
 * The file is never deleted. A missing file starts empty (migrating a legacy
 * `stocks` block from `/data/ledger.json` when present); a corrupt or wrong
 * shape starts empty with a warning; a failed write returns a warning and
 * leaves the in-memory state in place.
 */
import { STOCKS_PATH } from "../module-status.ts";
import { normalizeStocksLedger } from "./types.ts";
import type { StocksLedger, StocksStatus } from "./types.ts";

const LEGACY_LEDGER_PATH = "/data/ledger.json";

export { STOCKS_PATH };

export const STOCKS_FILE_VERSION = 1;

export interface StocksFile {
  readonly version: 1;
  readonly state: StocksLedger;
  readonly status?: StocksStatus;
}

export interface StocksLoadResult {
  readonly state: StocksLedger;
  readonly status?: StocksStatus;
  readonly warnings: readonly string[];
  readonly exists: boolean;
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLedger(value: unknown): StocksLedger | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  if (value["tuning"] !== undefined && !isRecord(value["tuning"])) {
    return undefined;
  }
  if (value["portfolio"] !== undefined) {
    const portfolio = value["portfolio"];
    if (
      !isRecord(portfolio) ||
      typeof portfolio["startValue"] !== "number" ||
      typeof portfolio["realizedPnl"] !== "number" ||
      !(portfolio["haltedAt"] === null || typeof portfolio["haltedAt"] === "number")
    ) {
      return undefined;
    }
  }
  if (value["openOrders"] !== undefined && !Array.isArray(value["openOrders"])) {
    return undefined;
  }
  return normalizeStocksLedger(value as unknown as StocksLedger);
}

/** Parse the module file. Never throws; unrecognised content starts empty. */
export function parseStocksFile(text: string): {
  state: StocksLedger;
  status?: StocksStatus;
  warning?: string;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      state: normalizeStocksLedger(undefined),
      warning: `stocks: ${STOCKS_PATH} is not valid JSON; starting with empty state`,
    };
  }
  if (!isRecord(raw) || raw["version"] !== STOCKS_FILE_VERSION) {
    return {
      state: normalizeStocksLedger(undefined),
      warning: `stocks: ${STOCKS_PATH} has an unknown version/shape; starting with empty state`,
    };
  }
  const state = parseLedger(raw["state"]);
  if (state === undefined) {
    return {
      state: normalizeStocksLedger(undefined),
      warning: `stocks: ${STOCKS_PATH} has malformed durable state; starting with empty state`,
    };
  }
  const status = raw["status"];
  if (status !== undefined && status !== null && !isRecord(status)) {
    return {
      state,
      warning: `stocks: ${STOCKS_PATH} has a malformed status slice; ignoring it`,
    };
  }
  return {
    state,
    ...(isRecord(status) ? { status: status as unknown as StocksStatus } : {}),
  };
}

function legacyLedgerState(ns: {
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
}): { state: StocksLedger; warning?: string } | undefined {
  try {
    if (!ns.fileExists(LEGACY_LEDGER_PATH, "home")) {
      return undefined;
    }
    const parsed = JSON.parse(ns.read(LEGACY_LEDGER_PATH)) as unknown;
    if (!isRecord(parsed) || parsed["stocks"] === undefined) {
      return undefined;
    }
    const state = parseLedger(parsed["stocks"]);
    if (state === undefined) {
      return undefined;
    }
    return {
      state,
      warning: `stocks: migrated durable state from ${LEGACY_LEDGER_PATH} to ${STOCKS_PATH}`,
    };
  } catch {
    return undefined;
  }
}

export function loadStocksFile(ns: {
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
}): StocksLoadResult {
  try {
    if (!ns.fileExists(STOCKS_PATH, "home")) {
      const migrated = legacyLedgerState(ns);
      if (migrated !== undefined) {
        return {
          state: migrated.state,
          warnings: migrated.warning === undefined ? [] : [migrated.warning],
          exists: false,
        };
      }
      return { state: normalizeStocksLedger(undefined), warnings: [], exists: false };
    }
    const parsed = parseStocksFile(ns.read(STOCKS_PATH));
    return {
      state: parsed.state,
      ...(parsed.status === undefined ? {} : { status: parsed.status }),
      warnings: parsed.warning === undefined ? [] : [parsed.warning],
      exists: true,
    };
  } catch (error) {
    return {
      state: normalizeStocksLedger(undefined),
      warnings: [
        `stocks: ${STOCKS_PATH} unreadable (${error instanceof Error ? error.message : String(error)}); starting with empty state`,
      ],
      exists: false,
    };
  }
}

export function serializeStocksFile(state: StocksLedger, status?: StocksStatus): string {
  const file: StocksFile = {
    version: STOCKS_FILE_VERSION,
    state,
    ...(status === undefined ? {} : { status }),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Overwrite `/data/stocks.json` (mode "w"). Returns a warning on failure. */
export function saveStocksFile(
  ns: { write(path: string, data: string, mode?: "w" | "a"): void },
  state: StocksLedger,
  status?: StocksStatus,
): string | null {
  try {
    ns.write(STOCKS_PATH, serializeStocksFile(state, status), "w");
    return null;
  } catch (error) {
    return `stocks: could not write ${STOCKS_PATH}: ${error instanceof Error ? error.message : String(error)}`;
  }
}
