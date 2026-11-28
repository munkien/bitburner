/**
 * The forward-compatible Hacknet telemetry written into `/data/status.json`
 * (spec § 7.7), plus the shared number format used in the C3 log lines.
 *
 * Pure: a projection of the observation, the decision and what the executor
 * actually completed. It never touches `ns`, the clock or module state.
 */

import type { HacknetExecution } from "./execute.ts";
import type { HacknetDecision, HacknetObservation, HacknetStatus } from "./types.ts";

const SIGNIFICANT_DIGITS = 3;
const PLAIN_LIMIT = 1000;

/** Compact log number: `1.2e5`, `1e7`, `4`, `0.25`. */
export function formatHacknetNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  if (Math.abs(value) < PLAIN_LIMIT) {
    return String(Number(value.toPrecision(SIGNIFICANT_DIGITS)));
  }
  return value
    .toExponential(SIGNIFICANT_DIGITS - 1)
    .replace(/\.?0+e/, "e")
    .replace("e+", "e");
}

/** The once-per-evaluation decision summary on the print channel. */
export function hacknetDecisionLine(decision: HacknetDecision): string {
  return `hacknet: decision ${decision.reason}`;
}

export function hacknetStatusSummary(
  observation: HacknetObservation,
  decision?: HacknetDecision,
  execution?: HacknetExecution,
): HacknetStatus {
  const boughtNodes = execution?.bought.filter((buy) => buy.kind === "node").length ?? 0;
  const productionPerSec = observation.nodes.reduce(
    (total, node) => total + (Number.isFinite(node.production) ? node.production : 0),
    0,
  );
  return Object.freeze({
    mode: observation.mode,
    count: observation.count + boughtNodes,
    max: observation.max,
    productionPerSec,
    hashes: observation.hashes,
    hashCapacity: observation.hashCapacity,
    lastReason:
      execution?.stopReason ?? decision?.stopReason ?? observation.unavailable ?? "not evaluated",
    boughtThisTick: execution?.bought.length ?? 0,
  });
}
