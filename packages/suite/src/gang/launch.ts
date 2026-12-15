/**
 * Gang worker launcher, called from `act.ts` once per tick after sleeves.
 *
 * This module is in `main.ts`'s import graph and therefore never touches
 * `ns.gang`; it only reads `getResetInfo`, `ps`, `getServer`, `getScriptRam`
 * and execs `gang/worker.ts` by name. Access requires BitNode-2 or Source-File 2.
 */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ResetInfoView, ServerInfo } from "../orchestrator/ns.ts";

export const GANG_WORKER_SCRIPT = "gang/worker.ts";

const HOME = "home";
const GANG_BITNODE = 2;

export type GangLaunchState =
  "disabled" | "unavailable" | "not-launched" | "launched" | "running";

export interface GangLaunchResult {
  readonly state: GangLaunchState;
  readonly reason: string;
  readonly pid?: number;
}

export interface GangStatusRecord {
  readonly state: GangLaunchState;
  readonly reason: string;
}

export interface GangLaunchObservation {
  readonly enabled: boolean;
  readonly access: ResetInfoView;
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type GangLaunchPlan =
  | { readonly launch: true }
  | {
      readonly launch: false;
      readonly state: Exclude<GangLaunchState, "launched">;
      readonly reason: string;
    };

const gb = (value: number): string => value.toFixed(2);
const sf2Level = (view: ResetInfoView): number => view.ownedSF.get(GANG_BITNODE) ?? 0;

export function hasGangAccess(view: ResetInfoView): boolean {
  return view.currentNode === GANG_BITNODE || sf2Level(view) > 0;
}

export function gangAccessReason(view: ResetInfoView): string {
  return `no Source-File 2 and not in BitNode 2 (getResetInfo: node=${view.currentNode}, SF2=${sf2Level(view)})`;
}

export function planGangLaunch(observation: GangLaunchObservation): GangLaunchPlan {
  if (!observation.enabled) {
    return { launch: false, state: "disabled", reason: "gang.enabled is false" };
  }
  if (!hasGangAccess(observation.access)) {
    return { launch: false, state: "unavailable", reason: gangAccessReason(observation.access) };
  }
  if (observation.running) {
    return { launch: false, state: "running", reason: `${GANG_WORKER_SCRIPT} running` };
  }
  if (!(observation.scriptRam > 0)) {
    return {
      launch: false,
      state: "not-launched",
      reason: `${GANG_WORKER_SCRIPT} is not on ${HOME}`,
    };
  }
  if (observation.homeFreeRam < observation.scriptRam) {
    return {
      launch: false,
      state: "not-launched",
      reason: `need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB`,
    };
  }
  return { launch: true };
}

const normalized = (filename: string): string => filename.replace(/^\//, "");
const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function currentGangConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  config: Config,
): Config["gang"] {
  try {
    return io.fileExists(CONFIG_PATH, HOME) ? loadConfigFile(io).config.gang : config.gang;
  } catch {
    return config.gang;
  }
}

export function ensureGangWorker(
  ns: {
    getResetInfo(): ResetInfoView;
    ps(host?: string): ProcessInfo[];
    getServer(host: string): ServerInfo;
    getScriptRam(script: string, host?: string): number;
    exec(script: string, host: string, threads?: number, ...args: unknown[]): number;
    print(...args: unknown[]): void;
    fileExists(path: string, host?: string): boolean;
    read(path: string): string;
  },
  startupConfig: Config,
): GangLaunchResult {
  const gang = currentGangConfig(ns, startupConfig);
  if (!gang.enabled) {
    return { state: "disabled", reason: "gang.enabled is false" };
  }
  let access: ResetInfoView;
  try {
    access = ns.getResetInfo();
  } catch (error) {
    return { state: "unavailable", reason: `getResetInfo failed: ${message(error)}` };
  }
  if (!hasGangAccess(access)) {
    return { state: "unavailable", reason: gangAccessReason(access) };
  }
  let observation: GangLaunchObservation;
  try {
    const running = ns.ps(HOME).some((proc) => normalized(proc.filename) === GANG_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      enabled: true,
      access,
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(GANG_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `launch check failed: ${message(error)}`;
    ns.print(`gang: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const plan = planGangLaunch(observation);
  if (!plan.launch) {
    if (plan.state === "not-launched") {
      ns.print(`gang: not launched — ${plan.reason}`);
    }
    return { state: plan.state, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(GANG_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `exec threw: ${message(error)}`;
    ns.print(`gang: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  if (pid <= 0) {
    const reason = `exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(`gang: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const reason = `launched ${GANG_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(`gang: ${reason}`);
  return { state: "launched", pid, reason };
}
