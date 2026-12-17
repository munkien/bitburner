/**
 * Automated backdoor worker (`backdoor/worker.ts`).
 *
 * Runs as its own game script so the long `await installBackdoor()` delays
 * never block the orchestrator's decision loop. Each cycle re-reads
 * `/data/config.json`, checks for a mid-cycle disable between targets, and
 * exits without waiting another interval when the module is disabled.
 */
import { loadConfigFile } from "../config/load.ts";
import { runBackdoorCycle } from "./run.ts";
import { writeBackdoorStatus } from "./state.ts";
import type { BackdoorCycleSummary, BackdoorWorkerNs } from "./types.ts";

export interface BackdoorWorkerOptions {
  /** Stop after this many cycles (tests); unset loops until disabled. */
  readonly maxCycles?: number;
  readonly now?: () => number;
}

export interface BackdoorWorkerRun {
  readonly cycles: number;
  readonly lastCycle?: BackdoorCycleSummary;
}

/** Read only the hot enabled flag; warnings are printed once at the loop top. */
function backdoorEnabled(ns: BackdoorWorkerNs): boolean {
  return loadConfigFile(ns).config.backdoor.enabled;
}

/** Run the worker loop; resolves when the module is disabled or maxCycles is reached. */
export async function runBackdoorWorker(
  ns: BackdoorWorkerNs,
  options: BackdoorWorkerOptions = {},
): Promise<BackdoorWorkerRun> {
  const now = options.now ?? (() => Date.now());
  let cycles = 0;
  let lastCycle: BackdoorCycleSummary | undefined;
  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    for (const warning of warnings) {
      ns.print(`WARN backdoor: ${warning}`);
    }
    if (!config.backdoor.enabled) {
      ns.print("backdoor: disabled by config; worker exiting");
      return { cycles, ...(lastCycle === undefined ? {} : { lastCycle }) };
    }
    lastCycle = await runBackdoorCycle(ns, now(), {
      isEnabled: () => backdoorEnabled(ns),
    });
    try {
      writeBackdoorStatus(ns, lastCycle);
    } catch (error) {
      ns.print(
        `ERROR backdoor: could not write status: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    cycles += 1;
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return { cycles, lastCycle };
    }
    if (!backdoorEnabled(ns)) {
      ns.print("backdoor: disabled by config; worker exiting");
      return { cycles, lastCycle };
    }
    await ns.sleep(config.backdoor.scanIntervalMs);
  }
}

export async function main(ns: BackdoorWorkerNs): Promise<void> {
  await runBackdoorWorker(ns);
}
