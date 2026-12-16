/**
 * Module status slices merged into `/data/status.json`.
 *
 * Stocks and Hacknet run in their own workers and own their files:
 * `/data/stocks.json` (durable stock state + status slice) and
 * `/data/hacknet.json` (Hacknet status slice). The orchestrator's status
 * writer only reads those files and copies their `status` blocks into
 * `/data/status.json`; it never writes the module files.
 */
import type { HacknetStatusRecord } from "./hacknet/types.ts";
import type { StocksStatus } from "./stocks/types.ts";
import type { Status } from "./orchestrator/types.ts";

export const STOCKS_PATH = "/data/stocks.json";
export const HACKNET_PATH = "/data/hacknet.json";

export interface ModuleStatusSlices {
  readonly stocks?: StocksStatus;
  readonly hacknet?: HacknetStatusRecord;
}

export interface ModuleStatusReadResult {
  readonly slices: ModuleStatusSlices;
  readonly warnings: readonly string[];
}

interface ReadableFs {
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStatusFile(
  raw: string,
  path: string,
): { status?: Record<string, unknown>; warning?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { warning: `${path} is not valid JSON; status slice omitted` };
  }
  if (!isRecord(parsed) || parsed["version"] !== 1) {
    return { warning: `${path} has an unknown shape; status slice omitted` };
  }
  if (parsed["status"] === undefined || parsed["status"] === null) {
    return {};
  }
  if (!isRecord(parsed["status"])) {
    return { warning: `${path} has a malformed status slice; omitted` };
  }
  return { status: parsed["status"] };
}

export interface ModuleStatusReadOptions {
  /** When false, a stale stocks status slice is not read or merged. */
  readonly stocks?: boolean;
  /** When false, a stale hacknet status slice is not read or merged. */
  readonly hacknet?: boolean;
}

/** Read the stocks and hacknet status slices; corrupt/missing files are omitted. */
export function readModuleStatusSlices(
  ns: ReadableFs,
  options: ModuleStatusReadOptions = {},
): ModuleStatusReadResult {
  const slices: { stocks?: StocksStatus; hacknet?: HacknetStatusRecord } = {};
  const warnings: string[] = [];
  if (options.stocks !== false)
    try {
      if (ns.fileExists(STOCKS_PATH, "home")) {
        const parsed = parseStatusFile(ns.read(STOCKS_PATH), STOCKS_PATH);
        if (parsed.warning !== undefined) {
          warnings.push(`stocks: ${parsed.warning}`);
        } else if (parsed.status !== undefined) {
          slices.stocks = parsed.status as unknown as StocksStatus;
        }
      }
    } catch (error) {
      warnings.push(
        `stocks: ${STOCKS_PATH} unreadable (${error instanceof Error ? error.message : String(error)}); status slice omitted`,
      );
    }
  if (options.hacknet !== false)
    try {
      if (ns.fileExists(HACKNET_PATH, "home")) {
        const parsed = parseStatusFile(ns.read(HACKNET_PATH), HACKNET_PATH);
        if (parsed.warning !== undefined) {
          warnings.push(`hacknet: ${parsed.warning}`);
        } else if (parsed.status !== undefined) {
          slices.hacknet = parsed.status as unknown as HacknetStatusRecord;
        }
      }
    } catch (error) {
      warnings.push(
        `hacknet: ${HACKNET_PATH} unreadable (${error instanceof Error ? error.message : String(error)}); status slice omitted`,
      );
    }
  return { slices, warnings };
}

/** Merge module status slices into a status object without touching module files. */
export function mergeModuleStatus(
  ns: ReadableFs,
  status: Status,
  options: ModuleStatusReadOptions = {},
): { status: Status; warnings: readonly string[] } {
  const { slices, warnings } = readModuleStatusSlices(ns, options);
  const unseen = warnings.filter((warning) => !status.warnings.includes(warning));
  const merged: Status = {
    ...status,
    ...(slices.stocks === undefined ? {} : { stocks: slices.stocks }),
    ...(slices.hacknet === undefined ? {} : { hacknet: slices.hacknet }),
    ...(unseen.length === 0 ? {} : { warnings: [...status.warnings, ...unseen] }),
  };
  return { status: merged, warnings };
}

/** Re-export for callers that only need the type. */
export type { ModuleStatusSlices as ModuleStatus };
