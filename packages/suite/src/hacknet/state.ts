/**
 * `/data/hacknet.json`: the Hacknet worker's single-writer status file.
 *
 * Hacknet has no durable game state to remember (every evaluation re-derives
 * from the game); the file carries the `status` slice the orchestrator merges
 * into `/data/status.json`. On a disabled cycle the worker overwrites the file
 * with `{ version: 1 }` (no status) so a stale slice is not merged.
 */
import { HACKNET_PATH } from "../module-status.ts";
import type { HacknetStatusRecord } from "./types.ts";

export { HACKNET_PATH };

export const HACKNET_FILE_VERSION = 1;

export interface HacknetFile {
  readonly version: 1;
  readonly status?: HacknetStatusRecord;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function serializeHacknetFile(status?: HacknetStatusRecord): string {
  const file: HacknetFile = {
    version: HACKNET_FILE_VERSION,
    ...(status === undefined ? {} : { status }),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Overwrite `/data/hacknet.json` (mode "w"). Returns a warning on failure. */
export function saveHacknetStatus(
  ns: { write(path: string, data: string, mode?: "w" | "a"): void },
  status?: HacknetStatusRecord,
): string | null {
  try {
    ns.write(HACKNET_PATH, serializeHacknetFile(status), "w");
    return null;
  } catch (error) {
    return `hacknet: could not write ${HACKNET_PATH}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export function parseHacknetFile(text: string): {
  status?: HacknetStatusRecord;
  warning?: string;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { warning: `hacknet: ${HACKNET_PATH} is not valid JSON; status slice ignored` };
  }
  if (!isRecord(raw) || raw["version"] !== HACKNET_FILE_VERSION) {
    return {
      warning: `hacknet: ${HACKNET_PATH} has an unknown version/shape; status slice ignored`,
    };
  }
  const status = raw["status"];
  if (status === undefined || status === null) {
    return {};
  }
  if (!isRecord(status)) {
    return { warning: `hacknet: ${HACKNET_PATH} has a malformed status slice; ignored` };
  }
  return { status: status as unknown as HacknetStatusRecord };
}

/** Read the persisted Hacknet status slice, or undefined when none is present. */
export function loadHacknetStatus(ns: {
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
}): HacknetStatusRecord | undefined {
  try {
    if (!ns.fileExists(HACKNET_PATH, "home")) {
      return undefined;
    }
    return parseHacknetFile(ns.read(HACKNET_PATH)).status;
  } catch {
    return undefined;
  }
}
