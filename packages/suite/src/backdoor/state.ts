/**
 * `/data/backdoor.json`: the latest backdoor worker cycle summary.
 *
 * The worker is stateless between cycles (every target is re-derived from the
 * game), so this file is an observability snapshot rather than durable task
 * state. It is overwritten with mode "w" because v3.0.1 `write` defaults to
 * append.
 */
import type {
  BackdoorCycleSummary,
  BackdoorStatus,
  BackdoorStatusRecord,
  BackdoorWorkerNs,
} from "./types.ts";

export const BACKDOOR_PATH = "/data/backdoor.json";

export function backdoorStatus(summary: BackdoorCycleSummary): BackdoorStatusRecord {
  return {
    state: summary.remaining.length > 0 || summary.failed.length > 0 ? "running" : "idle",
    scanned: summary.scanned,
    eligible: summary.eligible,
    installed: [...summary.installed],
    failed: [...summary.failed],
    remaining: [...summary.remaining],
    lastCycleAt: summary.at,
  };
}

export function writeBackdoorStatus(
  ns: Pick<BackdoorWorkerNs, "write">,
  summary: BackdoorCycleSummary,
): void {
  const status: BackdoorStatus = { version: 1, status: backdoorStatus(summary) };
  ns.write(BACKDOOR_PATH, JSON.stringify(status), "w");
}
