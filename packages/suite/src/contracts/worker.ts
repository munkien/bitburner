/**
 * Coding-contracts worker: a separate game script (`contracts/worker.ts`) so
 * `main.ts` never pays the `ns.codingcontract` RAM cost. `main.ts` launches it
 * (see `launch.ts`); it then loops on its own every `contracts.scanIntervalMs`.
 *
 * Each cycle re-reads `/data/config.json` (so a disabled module stops), runs
 * `runContractsOnce` and overwrites `/data/contracts.json`. It imports nothing
 * from the orchestrator except types and the config reader.
 */
import { loadConfigFile } from "../config/load.ts";
import { runContractsOnce } from "./run.ts";
import { contractsStatus, readContractsState, writeContractsStatus } from "./state.ts";
import type { ContractsNs, ContractsState } from "./types.ts";

export interface ContractsWorkerNs extends ContractsNs {
  sleep(ms: number): Promise<void>;
}

export interface ContractsWorkerOptions {
  /** Stop after this many cycles (tests); unset loops until disabled. */
  readonly maxCycles?: number;
  readonly now?: () => number;
}

/** Run the worker loop; resolves when the module is disabled or `maxCycles` is reached. */
export async function runContractsWorker(
  ns: ContractsWorkerNs,
  options: ContractsWorkerOptions = {},
): Promise<{ cycles: number; state: ContractsState }> {
  const now = options.now ?? (() => Date.now());
  const loaded = readContractsState(ns);
  if (loaded.warning !== undefined) {
    ns.print(`WARN ${loaded.warning}`);
  }
  let state = loaded.state;
  let cycles = 0;
  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    for (const warning of warnings) {
      ns.print(`WARN contracts: ${warning}`);
    }
    if (!config.contracts.enabled) {
      ns.print("contracts: disabled by config; worker exiting");
      return { cycles, state };
    }
    const cycle = runContractsOnce(ns, config, state, now());
    state = cycle.state;
    try {
      writeContractsStatus(ns, contractsStatus(state, cycle.summary));
    } catch (error) {
      ns.print(
        `ERROR contracts: could not write status: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    cycles += 1;
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return { cycles, state };
    }
    await ns.sleep(config.contracts.scanIntervalMs);
  }
}

export async function main(ns: ContractsWorkerNs): Promise<void> {
  await runContractsWorker(ns);
}
