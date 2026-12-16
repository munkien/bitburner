/**
 * One Hacknet worker cycle: observe → decide → execute → status.
 *
 * Runs in `hacknet/worker.ts` once per second (the old orchestrator tick), with
 * the `savingFor`, `economyTarget` and `bladeburnerActive` signal read from
 * `/data/status.json` and live money from `getPlayer()`. `executeHacknet`
 * re-checks live money before every buy against `hacknet.reserve` and the cycle
 * cap, so a concurrent phase purchase cannot make the worker breach either.
 */
import type { Config } from "../config/types.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import type { SavingFor } from "../orchestrator/types.ts";
import { executeHacknet, type HacknetExecution } from "./execute.ts";
import { observeHacknet } from "./observe.ts";
import { hacknetDecisionLine, hacknetStatusSummary } from "./status.ts";
import { decideHacknet } from "./strategy.ts";
import type { HacknetDecision, HacknetStatusRecord } from "./types.ts";

export interface HacknetCycleNs extends Pick<NsPort, "hacknet" | "getPlayer" | "print"> {}

export interface HacknetCycleOptions {
  /** Main signal: pauses buys while set; hash overflow selling still runs. */
  readonly savingFor?: SavingFor | null;
  /** Seconds until the next evaluation (overflow-guard headroom). */
  readonly secondsUntilNextEvaluation?: number;
  /** Main signal economy target for `targetFrom: "currentTarget"` entries. */
  readonly target?: string | null;
  /** Main signal Bladeburner activity for `when` campaign entries. */
  readonly bladeburnerActive?: boolean;
}

export interface HacknetCycleResult {
  readonly decision: HacknetDecision;
  readonly execution: HacknetExecution;
  readonly status: HacknetStatusRecord;
}

function liveMoney(ns: Pick<NsPort, "getPlayer">): number {
  try {
    const value = ns.getPlayer().money;
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

export function runHacknetCycle(
  ns: HacknetCycleNs,
  config: Config,
  _now: number,
  options: HacknetCycleOptions = {},
): HacknetCycleResult {
  const observation = observeHacknet(ns, config);
  let decision: HacknetDecision;
  try {
    decision = decideHacknet(observation, config, {
      money: liveMoney(ns),
      savingFor: options.savingFor ?? null,
      secondsUntilNextEvaluation: options.secondsUntilNextEvaluation ?? 0,
      target: options.target ?? null,
      bladeburnerActive: options.bladeburnerActive === true,
    });
  } catch (error) {
    // A thrown evaluation must not wedge the worker (mirrors the old loop).
    const message = error instanceof Error ? error.message : String(error);
    const stopReason = `hold: hacknet evaluation failed: ${message}`;
    decision = {
      actions: [],
      hashSpends: [],
      reason: stopReason,
      stopReason,
    };
  }
  ns.print(hacknetDecisionLine(decision));
  const execution = executeHacknet(decision, ns, config, { startMoney: liveMoney(ns) });
  const summary = hacknetStatusSummary(observation, decision, execution);
  const status: HacknetStatusRecord = {
    ...summary,
    max: Number.isFinite(summary.max) ? summary.max : null,
  };
  return { decision, execution, status };
}
