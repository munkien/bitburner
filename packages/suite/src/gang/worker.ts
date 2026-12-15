/**
 * Gang worker: separate game script (`gang/worker.ts`) so `main.ts` never pays
 * the `ns.gang` RAM cost. Re-reads `/data/config.json` every cycle, writes
 * `/data/gang.json`, and exits when the module is disabled.
 */
import { loadConfigFile } from "../config/load.ts";
import { runGangOnce } from "./run.ts";
import type { GangStatus, GangWorkerPort } from "./types.ts";

const MS_PER_SECOND = 1000;

export interface GangWorkerOptions {
  readonly maxCycles?: number;
  readonly now?: () => number;
}

export interface GangWorkerResult {
  readonly cycles: number;
  readonly status: GangStatus;
  readonly exit: "disabled" | "maxCycles";
}

export async function runGangWorker(
  ns: GangWorkerPort,
  options: GangWorkerOptions = {},
): Promise<GangWorkerResult> {
  const now = options.now ?? (() => Date.now());
  let cycles = 0;
  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    for (const warning of warnings) {
      ns.print(`WARN gang: ${warning}`);
    }
    const cycle = runGangOnce(ns, config, now());
    cycles += 1;
    if (cycle.status.state === "disabled") {
      ns.print(`gang: worker exiting (${cycle.status.reason})`);
      return { cycles, status: cycle.status, exit: "disabled" };
    }
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return { cycles, status: cycle.status, exit: "maxCycles" };
    }
    await ns.sleep(config.gang.evalIntervalSec * MS_PER_SECOND);
  }
}

export async function main(ns: GangWorkerPort): Promise<void> {
  await runGangWorker(ns);
}
