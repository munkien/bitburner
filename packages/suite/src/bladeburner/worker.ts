/** Bladeburner worker: separate game script (`bladeburner/worker.ts`). */
import { loadConfigFile } from "../config/load.ts";
import { runBladeburnerOnce } from "./run.ts";
import type { BladeburnerStatus, BladeburnerWorkerPort } from "./types.ts";

const MS_PER_SECOND = 1000;

export interface BladeburnerWorkerOptions {
  readonly maxCycles?: number;
  readonly now?: () => number;
}

export interface BladeburnerWorkerResult {
  readonly cycles: number;
  readonly status: BladeburnerStatus;
  readonly exit: "disabled" | "maxCycles";
}

export async function runBladeburnerWorker(
  ns: BladeburnerWorkerPort,
  options: BladeburnerWorkerOptions = {},
): Promise<BladeburnerWorkerResult> {
  const now = options.now ?? (() => Date.now());
  let cycles = 0;
  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    for (const warning of warnings) {
      ns.print(`WARN bladeburner: ${warning}`);
    }
    const cycle = runBladeburnerOnce(ns, config, now());
    cycles += 1;
    if (cycle.status.state === "disabled") {
      ns.print(`bladeburner: worker exiting (${cycle.status.reason})`);
      return { cycles, status: cycle.status, exit: "disabled" };
    }
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return { cycles, status: cycle.status, exit: "maxCycles" };
    }
    await ns.sleep(config.bladeburner.evalIntervalSec * MS_PER_SECOND);
  }
}

export async function main(ns: BladeburnerWorkerPort): Promise<void> {
  await runBladeburnerWorker(ns);
}
