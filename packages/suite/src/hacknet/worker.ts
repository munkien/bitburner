/**
 * Hacknet worker: the separate game script (`hacknet/worker.ts`) that owns
 * every `ns.hacknet` reference and writes `/data/hacknet.json`.
 *
 * Each loop re-reads `/data/config.json` (hot disable), reads the main status
 * signal (`savingFor`, `economyTarget`, `bladeburnerActive`, `updatedAt`) and
 * ignores `economyTarget`/`bladeburnerActive` once older than
 * `hacknet.signalMaxAgeMs`, runs one Hacknet evaluation with a one-second
 * overflow window, writes its status file and sleeps one second. The launcher
 * (`hacknet/launch.ts`) is called by the orchestrator worker; neither `main.ts`
 * nor `orchestrator/worker.ts` references `ns.hacknet`.
 */
import { loadConfigFile } from "../config/load.ts";
import { readMainSignal } from "../orchestrator/signal.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import { runHacknetCycle } from "./run.ts";
import { HACKNET_PATH, saveHacknetStatus } from "./state.ts";

const MS_PER_SECOND = 1000;
const EVAL_INTERVAL_SEC = 1;

export type HacknetWorkerNs = Pick<
  NsPort,
  "hacknet" | "getPlayer" | "print" | "fileExists" | "read" | "write" | "sleep"
>;

export interface HacknetWorkerOptions {
  /** Stop after this many cycles (tests); unset loops until disabled. */
  readonly maxCycles?: number;
  readonly now?: () => number;
  /** Override the sleep function in tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface HacknetWorkerResult {
  readonly cycles: number;
  readonly exit: "disabled" | "maxCycles";
}

export async function runHacknetWorker(
  ns: HacknetWorkerNs,
  options: HacknetWorkerOptions = {},
): Promise<HacknetWorkerResult> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => ns.sleep(ms));
  let printedWarnings = "";
  let cycles = 0;
  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    const warningKey = JSON.stringify(warnings);
    if (warningKey !== printedWarnings) {
      for (const warning of warnings) {
        ns.print(`WARN hacknet: ${warning}`);
      }
      printedWarnings = warningKey;
    }
    if (!config.hacknet.enabled) {
      ns.print("hacknet: disabled by config; worker exiting");
      if (ns.fileExists(HACKNET_PATH, "home")) {
        const failure = saveHacknetStatus(ns, undefined);
        if (failure !== null) {
          ns.print(`WARN ${failure}`);
        }
      }
      return { cycles, exit: "disabled" };
    }
    const signal = readMainSignal(ns);
    const nowMs = now();
    const signalFresh =
      signal.updatedAt !== null &&
      Math.abs(nowMs - signal.updatedAt) <= config.hacknet.signalMaxAgeMs;
    const result = runHacknetCycle(ns, config, nowMs, {
      savingFor: signal.savingFor,
      secondsUntilNextEvaluation: EVAL_INTERVAL_SEC,
      target: signalFresh ? signal.economyTarget : null,
      bladeburnerActive: signalFresh ? signal.bladeburnerActive : false,
    });
    const failure = saveHacknetStatus(ns, result.status);
    if (failure !== null) {
      ns.print(`WARN ${failure}`);
    }
    cycles += 1;
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return { cycles, exit: "maxCycles" };
    }
    await sleep(MS_PER_SECOND);
  }
}

export async function main(ns: HacknetWorkerNs): Promise<void> {
  await runHacknetWorker(ns);
}

export { HACKNET_PATH };
