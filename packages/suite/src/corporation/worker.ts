/**
 * Corporation worker: separate game script (`corporation/worker.ts`) so
 * `main.ts` never pays the `ns.corporation` RAM cost. Re-reads config every
 * cycle and exits when disabled.
 */
import { loadConfigFile } from "../config/load.ts";
import { runCorporationOnce } from "./run.ts";
import type { CorporationStatus, CorporationWorkerPort } from "./types.ts";

const MS_PER_SECOND = 1000;

export interface CorporationWorkerOptions {
  readonly maxCycles?: number;
  readonly now?: () => number;
}

export interface CorporationWorkerResult {
  readonly cycles: number;
  readonly status: CorporationStatus;
  readonly exit: "disabled" | "maxCycles";
}

export async function runCorporationWorker(
  ns: CorporationWorkerPort,
  options: CorporationWorkerOptions = {},
): Promise<CorporationWorkerResult> {
  const now = options.now ?? (() => Date.now());
  let cycles = 0;
  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    for (const warning of warnings) {
      ns.print(`WARN corporation: ${warning}`);
    }
    const cycle = runCorporationOnce(ns, config, now());
    cycles += 1;
    if (cycle.status.state === "disabled") {
      ns.print(`corporation: worker exiting (${cycle.status.reason})`);
      return { cycles, status: cycle.status, exit: "disabled" };
    }
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return { cycles, status: cycle.status, exit: "maxCycles" };
    }
    await ns.sleep(config.corporation.evalIntervalSec * MS_PER_SECOND);
  }
}

export async function main(ns: CorporationWorkerPort): Promise<void> {
  await runCorporationWorker(ns);
}
