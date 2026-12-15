/** Bladeburner worker launcher. Access check uses getResetInfo (SF6/7 or BN6/7). */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ResetInfoView, ServerInfo } from "../orchestrator/ns.ts";

export const BLADEBURNER_WORKER_SCRIPT = "bladeburner/worker.ts";
const HOME = "home";
const BITNODES = new Set([6, 7]);
const sf6 = (view: ResetInfoView): number => view.ownedSF.get(6) ?? 0;
const sf7 = (view: ResetInfoView): number => view.ownedSF.get(7) ?? 0;

export type BladeburnerLaunchState =
  "disabled" | "unavailable" | "not-launched" | "launched" | "running";

export interface BladeburnerLaunchResult {
  readonly state: BladeburnerLaunchState;
  readonly reason: string;
  readonly pid?: number;
}

export interface BladeburnerStatusRecord {
  readonly state: BladeburnerLaunchState;
  readonly reason: string;
}

export interface BladeburnerLaunchObservation {
  readonly enabled: boolean;
  readonly access: ResetInfoView;
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type BladeburnerLaunchPlan =
  | { readonly launch: true }
  | {
      readonly launch: false;
      readonly state: Exclude<BladeburnerLaunchState, "launched">;
      readonly reason: string;
    };

const gb = (value: number): string => value.toFixed(2);
const normalized = (filename: string): string => filename.replace(/^\//, "");
const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function hasBladeburnerAccess(view: ResetInfoView): boolean {
  return BITNODES.has(view.currentNode) || sf6(view) > 0 || sf7(view) > 0;
}

export function bladeburnerAccessReason(view: ResetInfoView): string {
  return `no Source-File 6/7 and not in BitNode 6 or 7 (getResetInfo: node=${view.currentNode}, SF6=${sf6(view)}, SF7=${sf7(view)})`;
}

export function planBladeburnerLaunch(
  observation: BladeburnerLaunchObservation,
): BladeburnerLaunchPlan {
  if (!observation.enabled) {
    return { launch: false, state: "disabled", reason: "bladeburner.enabled is false" };
  }
  if (!hasBladeburnerAccess(observation.access)) {
    return {
      launch: false,
      state: "unavailable",
      reason: bladeburnerAccessReason(observation.access),
    };
  }
  if (observation.running) {
    return {
      launch: false,
      state: "running",
      reason: `${BLADEBURNER_WORKER_SCRIPT} running`,
    };
  }
  if (!(observation.scriptRam > 0)) {
    return {
      launch: false,
      state: "not-launched",
      reason: `${BLADEBURNER_WORKER_SCRIPT} is not on ${HOME}`,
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

export function currentBladeburnerConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  config: Config,
): Config["bladeburner"] {
  try {
    return io.fileExists(CONFIG_PATH, HOME)
      ? loadConfigFile(io).config.bladeburner
      : config.bladeburner;
  } catch {
    return config.bladeburner;
  }
}

export function ensureBladeburnerWorker(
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
): BladeburnerLaunchResult {
  const bb = currentBladeburnerConfig(ns, startupConfig);
  if (!bb.enabled) {
    return { state: "disabled", reason: "bladeburner.enabled is false" };
  }
  let access: ResetInfoView;
  try {
    access = ns.getResetInfo();
  } catch (error) {
    return { state: "unavailable", reason: `getResetInfo failed: ${message(error)}` };
  }
  if (!hasBladeburnerAccess(access)) {
    return { state: "unavailable", reason: bladeburnerAccessReason(access) };
  }
  let observation: BladeburnerLaunchObservation;
  try {
    const running = ns
      .ps(HOME)
      .some((proc) => normalized(proc.filename) === BLADEBURNER_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      enabled: true,
      access,
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(BLADEBURNER_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `launch check failed: ${message(error)}`;
    ns.print(`bladeburner: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const plan = planBladeburnerLaunch(observation);
  if (!plan.launch) {
    if (plan.state === "not-launched") {
      ns.print(`bladeburner: not launched — ${plan.reason}`);
    }
    return { state: plan.state, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(BLADEBURNER_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `exec threw: ${message(error)}`;
    ns.print(`bladeburner: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  if (pid <= 0) {
    const reason = `exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(`bladeburner: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const reason = `launched ${BLADEBURNER_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(`bladeburner: ${reason}`);
  return { state: "launched", pid, reason };
}
