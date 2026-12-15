/**
 * Corporation worker launcher. Calls `getResetInfo` for SF3/BN3 access, then
 * launches `corporation/worker.ts` when enabled and home RAM allows. Never
 * touches `ns.corporation` from main's import graph.
 */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ResetInfoView, ServerInfo } from "../orchestrator/ns.ts";

export const CORPORATION_WORKER_SCRIPT = "corporation/worker.ts";
const HOME = "home";
const CORP_BITNODE = 3;
const sf3Level = (view: ResetInfoView): number => view.ownedSF.get(CORP_BITNODE) ?? 0;
function hasCorporationAccess(view: ResetInfoView): boolean {
  return view.currentNode === CORP_BITNODE || sf3Level(view) > 0;
}
function corpAccessReason(view: ResetInfoView): string {
  return `no Source-File 3 and not in BitNode 3 (getResetInfo: node=${view.currentNode}, SF3=${sf3Level(view)})`;
}


export type CorporationLaunchState =
  "disabled" | "unavailable" | "not-launched" | "launched" | "running";

export interface CorporationLaunchResult {
  readonly state: CorporationLaunchState;
  readonly reason: string;
  readonly pid?: number;
}

export interface CorporationStatusRecord {
  readonly state: CorporationLaunchState;
  readonly reason: string;
}

export interface CorporationLaunchObservation {
  readonly enabled: boolean;
  readonly access: ResetInfoView;
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type CorporationLaunchPlan =
  | { readonly launch: true }
  | {
      readonly launch: false;
      readonly state: Exclude<CorporationLaunchState, "launched">;
      readonly reason: string;
    };

const gb = (value: number): string => value.toFixed(2);
const normalized = (filename: string): string => filename.replace(/^\//, "");
const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function planCorporationLaunch(
  observation: CorporationLaunchObservation,
): CorporationLaunchPlan {
  if (!observation.enabled) {
    return { launch: false, state: "disabled", reason: "corporation.enabled is false" };
  }
  if (!hasCorporationAccess(observation.access)) {
    return {
      launch: false,
      state: "unavailable",
      reason: corpAccessReason(observation.access),
    };
  }
  if (observation.running) {
    return {
      launch: false,
      state: "running",
      reason: `${CORPORATION_WORKER_SCRIPT} running`,
    };
  }
  if (!(observation.scriptRam > 0)) {
    return {
      launch: false,
      state: "not-launched",
      reason: `${CORPORATION_WORKER_SCRIPT} is not on ${HOME}`,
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

export function currentCorporationConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  config: Config,
): Config["corporation"] {
  try {
    return io.fileExists(CONFIG_PATH, HOME)
      ? loadConfigFile(io).config.corporation
      : config.corporation;
  } catch {
    return config.corporation;
  }
}

export function ensureCorporationWorker(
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
): CorporationLaunchResult {
  const corp = currentCorporationConfig(ns, startupConfig);
  if (!corp.enabled) {
    return { state: "disabled", reason: "corporation.enabled is false" };
  }
  let access: ResetInfoView;
  try {
    access = ns.getResetInfo();
  } catch (error) {
    return { state: "unavailable", reason: `getResetInfo failed: ${message(error)}` };
  }
  if (!hasCorporationAccess(access)) {
    return { state: "unavailable", reason: corpAccessReason(access) };
  }
  let observation: CorporationLaunchObservation;
  try {
    const running = ns
      .ps(HOME)
      .some((proc) => normalized(proc.filename) === CORPORATION_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      enabled: true,
      access,
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(CORPORATION_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `launch check failed: ${message(error)}`;
    ns.print(`corporation: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const plan = planCorporationLaunch(observation);
  if (!plan.launch) {
    if (plan.state === "not-launched") {
      ns.print(`corporation: not launched — ${plan.reason}`);
    }
    return { state: plan.state, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(CORPORATION_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `exec threw: ${message(error)}`;
    ns.print(`corporation: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  if (pid <= 0) {
    const reason = `exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(`corporation: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const reason = `launched ${CORPORATION_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(`corporation: ${reason}`);
  return { state: "launched", pid, reason };
}
