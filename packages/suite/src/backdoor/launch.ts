/**
 * Backdoor worker launcher, called once per tick from `act.ts`.
 *
 * The launcher stays small in the orchestrator bundle: it checks Source-File 4
 * access through `getResetInfo` (no singularity call here), then `ps`,
 * `getServer` and `getScriptRam` before `exec`ing `backdoor/worker.ts` on home
 * with one thread. A hot-disabled module exits its worker and is not relaunched.
 */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ResetInfoView, ServerInfo } from "../orchestrator/ns.ts";

export const BACKDOOR_WORKER_SCRIPT = "backdoor/worker.ts";
const HOME = "home";
/** Source-File 4 / BitNode 4 unlocks the singularity namespace. */
const SINGULARITY_BITNODE = 4;

export type BackdoorLaunchState =
  "disabled" | "unavailable" | "not-launched" | "launched" | "running";

export interface BackdoorLaunchResult {
  readonly state: BackdoorLaunchState;
  readonly reason: string;
  readonly pid?: number;
}

export interface BackdoorLaunchObservation {
  readonly enabled: boolean;
  readonly access: ResetInfoView;
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type BackdoorLaunchPlan =
  | { readonly launch: true }
  | {
      readonly launch: false;
      readonly state: Exclude<BackdoorLaunchState, "launched">;
      readonly reason: string;
    };

const gb = (value: number): string => value.toFixed(2);
const normalized = (filename: string): string => filename.replace(/^\//, "");
const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** v3.0.1 `canAccessBitNodeFeature(4)` over `getResetInfo`. */
export function hasSingularityAccess(view: ResetInfoView): boolean {
  return view.currentNode === SINGULARITY_BITNODE || (view.ownedSF.get(SINGULARITY_BITNODE) ?? 0) > 0;
}

export function singularityAccessReason(view: ResetInfoView): string {
  const sf4 = view.ownedSF.get(SINGULARITY_BITNODE) ?? 0;
  return `no Source-File 4 and not in BitNode 4 (getResetInfo: node=${view.currentNode}, SF4=${sf4})`;
}

/** Pure: whether to launch the worker now, and the state/reason otherwise. */
export function planBackdoorLaunch(observation: BackdoorLaunchObservation): BackdoorLaunchPlan {
  if (!observation.enabled) {
    return { launch: false, state: "disabled", reason: "backdoor.enabled is false" };
  }
  if (!hasSingularityAccess(observation.access)) {
    return {
      launch: false,
      state: "unavailable",
      reason: singularityAccessReason(observation.access),
    };
  }
  if (observation.running) {
    return { launch: false, state: "running", reason: `${BACKDOOR_WORKER_SCRIPT} running` };
  }
  if (!(observation.scriptRam > 0)) {
    return {
      launch: false,
      state: "not-launched",
      reason: `${BACKDOOR_WORKER_SCRIPT} is not on ${HOME}`,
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

/** Current `backdoor` config hot-read from `/data/config.json` when present. */
export function currentBackdoorConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  config: Config,
): Config["backdoor"] {
  try {
    return io.fileExists(CONFIG_PATH, HOME)
      ? loadConfigFile(io).config.backdoor
      : config.backdoor;
  } catch {
    return config.backdoor;
  }
}

export function ensureBackdoorWorker(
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
): BackdoorLaunchResult {
  const config = currentBackdoorConfig(ns, startupConfig);
  if (!config.enabled) {
    return { state: "disabled", reason: "backdoor.enabled is false" };
  }
  let access: ResetInfoView;
  try {
    access = ns.getResetInfo();
  } catch (error) {
    return { state: "unavailable", reason: `getResetInfo failed: ${message(error)}` };
  }
  if (!hasSingularityAccess(access)) {
    return { state: "unavailable", reason: singularityAccessReason(access) };
  }
  let observation: BackdoorLaunchObservation;
  try {
    const running = ns
      .ps(HOME)
      .some((proc) => normalized(proc.filename) === BACKDOOR_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      enabled: true,
      access,
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(BACKDOOR_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `launch check failed: ${message(error)}`;
    ns.print(`backdoor: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const plan = planBackdoorLaunch(observation);
  if (!plan.launch) {
    if (plan.state === "not-launched") {
      ns.print(`backdoor: not launched — ${plan.reason}`);
    }
    return { state: plan.state, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(BACKDOOR_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `exec threw: ${message(error)}`;
    ns.print(`backdoor: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  if (pid <= 0) {
    const reason = `exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(`backdoor: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const reason = `launched ${BACKDOOR_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(`backdoor: ${reason}`);
  return { state: "launched", pid, reason };
}
