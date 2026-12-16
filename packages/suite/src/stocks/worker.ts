/**
 * Stocks worker: the separate game script (`stocks/worker.ts`) that owns every
 * `ns.stock` reference and the durable `/data/stocks.json` file.
 *
 * Each loop re-reads `/data/config.json` (hot disable), reads the main signal
 * (`savingFor`, `bitnodeComplete`) from `/data/status.json`, runs one stock
 * evaluation, writes `/data/stocks.json` and sleeps one second. The launcher
 * (`stocks/launch.ts`) is called by the orchestrator worker; the stock API is
 * never referenced from `main.ts` or `orchestrator/worker.ts`.
 */
import { loadConfigFile } from "../config/load.ts";
import { readMainSignal } from "../orchestrator/signal.ts";
import { runStocksCycle } from "./run.ts";
import { loadStocksFile, saveStocksFile, STOCKS_PATH } from "./state.ts";
import type { StocksLedger, StocksStatus } from "./types.ts";
import type { NsPort } from "../orchestrator/ns.ts";

const MS_PER_SECOND = 1000;

export type StocksWorkerNs = Pick<
  NsPort,
  "stock" | "getPlayer" | "print" | "fileExists" | "read" | "write" | "sleep"
>;

export interface StocksWorkerOptions {
  /** Stop after this many cycles (tests); unset loops until disabled. */
  readonly maxCycles?: number;
  readonly now?: () => number;
  /** Override the sleep function in tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface StocksWorkerResult {
  readonly cycles: number;
  readonly state: StocksLedger;
  readonly exit: "disabled" | "maxCycles";
}

export async function runStocksWorker(
  ns: StocksWorkerNs,
  options: StocksWorkerOptions = {},
): Promise<StocksWorkerResult> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => ns.sleep(ms));
  const loaded = loadStocksFile(ns);
  for (const warning of loaded.warnings) {
    ns.print(`WARN ${warning}`);
  }
  let state = loaded.state;
  let lastStatus: StocksStatus | undefined = loaded.status;
  let lastActionAt: number | undefined;
  let reason: string | undefined;
  let printedLoadWarnings = "";
  let cycle = 0;

  for (;;) {
    const { config, warnings } = loadConfigFile(ns);
    const warningKey = JSON.stringify(warnings);
    if (warningKey !== printedLoadWarnings) {
      for (const warning of warnings) {
        ns.print(`WARN stocks: ${warning}`);
      }
      printedLoadWarnings = warningKey;
    }
    if (!config.stocks.enabled) {
      ns.print("stocks: disabled by config; worker exiting");
      if (loaded.exists || cycle > 0) {
        const failure = saveStocksFile(ns, state, undefined);
        if (failure !== null) {
          ns.print(`WARN ${failure}`);
        }
      }
      return { cycles: cycle, state, exit: "disabled" };
    }

    const signal = readMainSignal(ns);
    const result = runStocksCycle(ns, config, now(), {
      state,
      cycle,
      ...(lastActionAt === undefined ? {} : { lastActionAt }),
      ...(reason === undefined ? {} : { reason }),
      savingFor: signal.savingFor,
      bitnodeComplete: signal.bitnodeComplete,
      persist: (candidate) => saveStocksFile(ns, candidate, lastStatus) === null,
    });
    state = result.state;
    lastActionAt = result.actionAt ?? lastActionAt;
    reason = result.reason;
    const failure = saveStocksFile(ns, state, result.status);
    if (failure !== null) {
      ns.print(`WARN ${failure}`);
    }
    lastStatus = result.status;
    cycle += 1;
    if (options.maxCycles !== undefined && cycle >= options.maxCycles) {
      return { cycles: cycle, state, exit: "maxCycles" };
    }
    await sleep(MS_PER_SECOND);
  }
}

export async function main(ns: StocksWorkerNs): Promise<void> {
  await runStocksWorker(ns);
}

export { STOCKS_PATH };
