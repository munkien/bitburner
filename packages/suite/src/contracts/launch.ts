/**
 * Contracts worker launch (spec § 4.3, § 14.7), called by `main.ts` once per
 * tick from `act.ts` after Hacknet.
 *
 * This module is in `main.ts`'s import graph, so it must never reference the
 * coding-contract namespace: it only reads `ps`, `getServer` and
 * `getScriptRam`, and `exec`s the worker script by name.
 */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ServerInfo } from "../orchestrator/ns.ts";

export const CONTRACTS_WORKER_SCRIPT = "contracts/worker.ts";

const HOME = "home";

export interface ContractsLaunchObservation {
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type ContractsLaunchPlan =
  { readonly launch: true } | { readonly launch: false; readonly reason: string };

export interface ContractsLaunchResult {
  readonly launched: boolean;
  readonly pid?: number;
  readonly reason: string;
}

/** GB with two decimals, as the game shows script RAM. */
const gb = (value: number): string => value.toFixed(2);

/** Pure: whether to start the worker now, and why not otherwise. */
export function planContractsLaunch(
  observation: ContractsLaunchObservation,
  config: Config,
): ContractsLaunchPlan {
  if (!config.contracts.enabled) {
    return { launch: false, reason: "contracts: disabled by config" };
  }
  if (observation.running) {
    return { launch: false, reason: `contracts: ${CONTRACTS_WORKER_SCRIPT} already running` };
  }
  if (!(observation.scriptRam > 0)) {
    // v3.0.1 getScriptRam returns 0 for a script that is not on the host.
    return {
      launch: false,
      reason: `contracts: not launched — ${CONTRACTS_WORKER_SCRIPT} is not on ${HOME}`,
    };
  }
  if (observation.homeFreeRam < observation.scriptRam) {
    return {
      launch: false,
      reason: `contracts: not launched — need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB`,
    };
  }
  return { launch: true };
}

const normalized = (filename: string): string => filename.replace(/^\//, "");

/**
 * The contracts config in force *now*. `main.ts` loads `/data/config.json`
 * once at startup, but the worker re-reads it every cycle and exits when the
 * module is disabled; if the launcher kept main's startup copy, a mid-run
 * disable would relaunch the exiting worker every tick. So the launcher reads
 * the same file through the same loader as the worker: present → it wins
 * (also when corrupt, where both fall back to defaults); absent → main's
 * config, which in game is itself the defaults. `fileExists` and `read` are
 * already in main's RAM footprint.
 */
export function currentContractsConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  config: Config,
): Config["contracts"] {
  try {
    return io.fileExists(CONFIG_PATH, "home")
      ? loadConfigFile(io).config.contracts
      : config.contracts;
  } catch {
    return config.contracts;
  }
}

/**
 * Read the launch inputs, plan, then `exec` or log. A running worker is the
 * steady state and is not logged; every refusal is logged so `tail main.ts`
 * shows why contracts are not being solved. Never throws.
 */
export function ensureContractsWorker(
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
): ContractsLaunchResult {
  const config: Config = {
    ...startupConfig,
    contracts: currentContractsConfig(ns, startupConfig),
  };
  if (!config.contracts.enabled) {
    // Quiet: the worker logs its own exit; a disabled module is not news every tick.
    return { launched: false, reason: "contracts: disabled by config" };
  }
  let observation: ContractsLaunchObservation;
  try {
    const running = ns
      .ps(HOME)
      .some((proc) => normalized(proc.filename) === CONTRACTS_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(CONTRACTS_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `contracts: not launched — launch check failed: ${error instanceof Error ? error.message : String(error)}`;
    ns.print(reason);
    return { launched: false, reason };
  }
  const plan = planContractsLaunch(observation, config);
  if (!plan.launch) {
    if (!observation.running) {
      ns.print(plan.reason);
    }
    return { launched: false, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(CONTRACTS_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `contracts: not launched — exec threw: ${error instanceof Error ? error.message : String(error)}`;
    ns.print(reason);
    return { launched: false, reason };
  }
  if (pid <= 0) {
    const reason = `contracts: not launched — exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(reason);
    return { launched: false, reason };
  }
  const reason = `contracts: launched ${CONTRACTS_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(reason);
  return { launched: true, pid, reason };
}
