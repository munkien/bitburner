/**
 * Sleeves worker: the separate game script (`sleeves/worker.ts`) that holds
 * every `ns.sleeve` / `ns.bladeburner` / `ns.gang` reference, so `main.ts`
 * never pays their RAM (spec § 4.4). `main.ts` launches it (`launch.ts`).
 *
 * Mirrors `contracts/worker.ts`: each evaluation re-reads `/data/config.json`
 * (hot config), runs `runSleevesOnce`, then sleeps `evalIntervalSec`. It
 * exits after writing a final status when the module is disabled or sleeve
 * access is lost (spec § 7.1). The only state kept between evaluations is the
 * parsed state object, which is also persisted every evaluation, so a killed
 * worker resumes from `/data/sleeves.json`.
 */
import { loadConfigFile } from "../config/load.ts";
import { runSleevesOnce } from "./run.ts";
import type { SleevesState, SleeveWorkerPort } from "./types.ts";

const MS_PER_SECOND = 1000;

export interface SleevesWorkerOptions {
  /** Stop after this many evaluations (tests); unset loops until disabled or unavailable. */
  readonly maxCycles?: number;
  readonly now?: () => number;
}

export interface SleevesWorkerResult {
  readonly cycles: number;
  readonly state: SleevesState;
  /** Why the loop ended: `disabled`, `unavailable` or `maxCycles`. */
  readonly exit: "disabled" | "unavailable" | "maxCycles";
}

/** Run the worker loop; resolves when disabled, unavailable, or `maxCycles` is reached. */
export async function runSleevesWorker(
  ns: SleeveWorkerPort,
  options: SleevesWorkerOptions = {},
): Promise<SleevesWorkerResult> {
  const now = options.now ?? (() => Date.now());
  let state: SleevesState | undefined;
  let printedWarnings = "";
  let printedLoadWarnings = "";
  let cycles = 0;
  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    const loadKey = JSON.stringify(warnings);
    if (loadKey !== printedLoadWarnings) {
      for (const warning of warnings) {
        ns.print(`WARN sleeves: ${warning}`);
      }
      printedLoadWarnings = loadKey;
    }
    const cycle = runSleevesOnce(ns, config, now(), {
      ...(state === undefined ? {} : { state }),
      printedWarnings,
    });
    state = cycle.state;
    printedWarnings = cycle.printedWarnings;
    cycles += 1;
    if (cycle.status.state !== "running") {
      ns.print(`sleeves: worker exiting (${cycle.status.state}: ${cycle.status.reason})`);
      return { cycles, state: cycle.state, exit: cycle.status.state };
    }
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return { cycles, state: cycle.state, exit: "maxCycles" };
    }
    const interval = cycle.config?.evalIntervalSec ?? config.sleeves.evalIntervalSec;
    await ns.sleep(interval * MS_PER_SECOND);
  }
}

export async function main(ns: SleeveWorkerPort): Promise<void> {
  await runSleevesWorker(ns);
}
