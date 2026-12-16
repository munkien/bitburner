/**
 * Hacknet worker launcher, checked once per orchestration tick.
 *
 * This module is in `orchestrator/worker.ts`'s import graph and must never
 * reference `ns.hacknet`: it only reads current config, `ps`, `getServer`,
 * `getScriptRam` and `exec`s `hacknet/worker.ts` by name.
 */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ServerInfo } from "../orchestrator/ns.ts";

export const HACKNET_WORKER_SCRIPT = "hacknet/worker.ts";

const HOME = "home";

export interface HacknetLaunchObservation {
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type HacknetLaunchPlan =
  { readonly launch: true } | { readonly launch: false; readonly reason: string };

export interface HacknetLaunchResult {
  readonly launched: boolean;
  readonly pid?: number;
  readonly reason: string;
}

const gb = (value: number): string => value.toFixed(2);

/** Pure: whether to start the worker now, and why not otherwise. */
export function planHacknetLaunch(
  observation: HacknetLaunchObservation,
  config: Pick<Config, "hacknet">,
): HacknetLaunchPlan {
  if (!config.hacknet.enabled) {
    return { launch: false, reason: "hacknet: disabled by config" };
  }
  if (observation.running) {
    return { launch: false, reason: `hacknet: ${HACKNET_WORKER_SCRIPT} already running` };
  }
  if (!(observation.scriptRam > 0)) {
    return {
      launch: false,
      reason: `hacknet: not launched — ${HACKNET_WORKER_SCRIPT} is not on ${HOME}`,
    };
  }
  if (observation.homeFreeRam < observation.scriptRam) {
    return {
      launch: false,
      reason: `hacknet: not launched — need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB`,
    };
  }
  return { launch: true };
}

const normalized = (filename: string): string => filename.replace(/^\//, "");

/** Hacknet config in force now; `/data/config.json` wins over startup config. */
export function currentHacknetConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  startupConfig: Config,
): Config["hacknet"] {
  try {
    return io.fileExists(CONFIG_PATH, HOME)
      ? loadConfigFile(io).config.hacknet
      : startupConfig.hacknet;
  } catch {
    return startupConfig.hacknet;
  }
}

/** Read launch inputs, plan, then exec or log. Never throws. */
export function ensureHacknetWorker(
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
): HacknetLaunchResult {
  const hacknet = currentHacknetConfig(ns, startupConfig);
  if (!hacknet.enabled) {
    return { launched: false, reason: "hacknet: disabled by config" };
  }
  let observation: HacknetLaunchObservation;
  try {
    const running = ns.ps(HOME).some((proc) => normalized(proc.filename) === HACKNET_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(HACKNET_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `hacknet: not launched — launch check failed: ${error instanceof Error ? error.message : String(error)}`;
    ns.print(reason);
    return { launched: false, reason };
  }
  const plan = planHacknetLaunch(observation, { hacknet });
  if (!plan.launch) {
    if (!observation.running) {
      ns.print(plan.reason);
    }
    return { launched: false, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(HACKNET_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `hacknet: not launched — exec threw: ${error instanceof Error ? error.message : String(error)}`;
    ns.print(reason);
    return { launched: false, reason };
  }
  if (pid <= 0) {
    const reason = `hacknet: not launched — exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(reason);
    return { launched: false, reason };
  }
  const reason = `hacknet: launched ${HACKNET_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(reason);
  return { launched: true, pid, reason };
}
