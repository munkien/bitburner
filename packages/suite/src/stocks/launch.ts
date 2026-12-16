/**
 * Stocks worker launcher, checked once per orchestration tick.
 *
 * This module is in `orchestrator/worker.ts`'s import graph and must never
 * reference `ns.stock`: it only reads current config, `ps`, `getServer`,
 * `getScriptRam` and `exec`s `stocks/worker.ts` by name. The worker re-reads
 * `/data/config.json` every cycle and exits when disabled, so the launcher also
 * reads the current config to avoid a relaunch loop.
 */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ServerInfo } from "../orchestrator/ns.ts";

export const STOCKS_WORKER_SCRIPT = "stocks/worker.ts";

const HOME = "home";

export interface StocksLaunchObservation {
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type StocksLaunchPlan =
  { readonly launch: true } | { readonly launch: false; readonly reason: string };

export interface StocksLaunchResult {
  readonly launched: boolean;
  readonly pid?: number;
  readonly reason: string;
}

/** GB with two decimals, as the game shows script RAM. */
const gb = (value: number): string => value.toFixed(2);

/** Pure: whether to start the worker now, and why not otherwise. */
export function planStocksLaunch(
  observation: StocksLaunchObservation,
  config: Pick<Config, "stocks">,
): StocksLaunchPlan {
  if (!config.stocks.enabled) {
    return { launch: false, reason: "stocks: disabled by config" };
  }
  if (observation.running) {
    return { launch: false, reason: `stocks: ${STOCKS_WORKER_SCRIPT} already running` };
  }
  if (!(observation.scriptRam > 0)) {
    return {
      launch: false,
      reason: `stocks: not launched — ${STOCKS_WORKER_SCRIPT} is not on ${HOME}`,
    };
  }
  if (observation.homeFreeRam < observation.scriptRam) {
    return {
      launch: false,
      reason: `stocks: not launched — need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB`,
    };
  }
  return { launch: true };
}

const normalized = (filename: string): string => filename.replace(/^\//, "");

/** Stocks config in force now; `/data/config.json` wins over startup config. */
export function currentStocksConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  startupConfig: Config,
): Config["stocks"] {
  try {
    return io.fileExists(CONFIG_PATH, HOME)
      ? loadConfigFile(io).config.stocks
      : startupConfig.stocks;
  } catch {
    return startupConfig.stocks;
  }
}

/** Read launch inputs, plan, then exec or log. Never throws. */
export function ensureStocksWorker(
  ns: {
    ps(host?: string): ProcessInfo[];
    getServer(host: string): ServerInfo;
    getScriptRam(script: string, host?: string): number;
    exec(script: string, host: string, threads?: number, ...args: unknown[]): number;
    print(...args: unknown[]): void;
    fileExists(path: string, host?: string): boolean;
    read(path: string): string;
  },
  startupConfig: Config,
): StocksLaunchResult {
  const stocks = currentStocksConfig(ns, startupConfig);
  if (!stocks.enabled) {
    return { launched: false, reason: "stocks: disabled by config" };
  }
  let observation: StocksLaunchObservation;
  try {
    const running = ns.ps(HOME).some((proc) => normalized(proc.filename) === STOCKS_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(STOCKS_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `stocks: not launched — launch check failed: ${error instanceof Error ? error.message : String(error)}`;
    ns.print(reason);
    return { launched: false, reason };
  }
  const plan = planStocksLaunch(observation, { stocks });
  if (!plan.launch) {
    if (!observation.running) {
      ns.print(plan.reason);
    }
    return { launched: false, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(STOCKS_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `stocks: not launched — exec threw: ${error instanceof Error ? error.message : String(error)}`;
    ns.print(reason);
    return { launched: false, reason };
  }
  if (pid <= 0) {
    const reason = `stocks: not launched — exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(reason);
    return { launched: false, reason };
  }
  const reason = `stocks: launched ${STOCKS_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(reason);
  return { launched: true, pid, reason };
}
