/**
 * Sleeves worker launch (spec § 4.1, § 4.4, § 7.1, § 14.7), called by
 * `main.ts` once per tick from `act.ts`, right after the contracts launcher.
 *
 * Modelled function for function on `contracts/launch.ts`. Extra over
 * contracts: the access check `hasSleeveAccess(getResetInfo())` runs before
 * `ps`, and every outcome is a `{ state, reason, pid? }` record that feeds
 * `status.sleeves`.
 *
 * This module is in `main.ts`'s import graph, so it must never reference
 * `ns.sleeve`, `ns.bladeburner` or `ns.gang`: it only reads `getResetInfo`,
 * `ps`, `getServer` and `getScriptRam`, and `exec`s the worker by name.
 * Without access it makes zero sleeve calls and never launches the worker.
 */
import { CONFIG_PATH, loadConfigFile } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import type { ProcessInfo, ResetInfoView, ServerInfo } from "../orchestrator/ns.ts";

export const SLEEVES_WORKER_SCRIPT = "sleeves/worker.ts";

const HOME = "home";
/** The BitNode whose feature sleeves are (`canAccessBitNodeFeature(10)`). */
const SLEEVE_BITNODE = 10;

/** `status.sleeves.state` (spec § 4.2, § 7.1). */
export type SleevesLaunchState =
  "disabled" | "unavailable" | "not-launched" | "launched" | "running";

/** What `ensureSleevesWorker` did this tick; `status.sleeves` is `{ state, reason }`. */
export interface SleevesLaunchResult {
  readonly state: SleevesLaunchState;
  readonly reason: string;
  readonly pid?: number;
}

/** `/data/status.json` `sleeves` (spec § 4.2). */
export interface SleevesStatusRecord {
  readonly state: SleevesLaunchState;
  readonly reason: string;
}

export interface SleevesLaunchObservation {
  readonly enabled: boolean;
  readonly access: ResetInfoView;
  readonly running: boolean;
  readonly homeFreeRam: number;
  readonly scriptRam: number;
}

export type SleevesLaunchPlan =
  | { readonly launch: true }
  | {
      readonly launch: false;
      readonly state: Exclude<SleevesLaunchState, "launched">;
      readonly reason: string;
    };

/** GB with two decimals, as the game shows script RAM. */
const gb = (value: number): string => value.toFixed(2);

const sf10Level = (view: ResetInfoView): number => view.ownedSF.get(SLEEVE_BITNODE) ?? 0;

/** Pure: the game's `canAccessBitNodeFeature(10)` over `getResetInfo()`. */
export function hasSleeveAccess(view: ResetInfoView): boolean {
  return view.currentNode === SLEEVE_BITNODE || sf10Level(view) > 0;
}

/** The `unavailable` reason (spec § 7.1 case 2), naming the BitNode and SF10 level. */
export function sleeveAccessReason(view: ResetInfoView): string {
  return `no Source-File 10 and not in BitNode 10 (getResetInfo: node=${view.currentNode}, SF10=${sf10Level(view)})`;
}

/** Pure: whether to start the worker now, and the status state and reason otherwise. */
export function planSleevesLaunch(observation: SleevesLaunchObservation): SleevesLaunchPlan {
  if (!observation.enabled) {
    return { launch: false, state: "disabled", reason: "sleeves.enabled is false" };
  }
  if (!hasSleeveAccess(observation.access)) {
    return { launch: false, state: "unavailable", reason: sleeveAccessReason(observation.access) };
  }
  if (observation.running) {
    return { launch: false, state: "running", reason: `${SLEEVES_WORKER_SCRIPT} running` };
  }
  if (!(observation.scriptRam > 0)) {
    // v3.0.1 getScriptRam returns 0 for a script that is not on the host.
    return {
      launch: false,
      state: "not-launched",
      reason: `${SLEEVES_WORKER_SCRIPT} is not on ${HOME}`,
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

/**
 * The sleeves config in force *now* (cf. `currentContractsConfig`): the worker
 * re-reads `/data/config.json` every evaluation and exits when disabled, so
 * the launcher reads the same file through the same loader, or a mid-run
 * disable would relaunch the exiting worker every tick.
 */
export function currentSleevesConfig(
  io: { fileExists(path: string, host?: string): boolean; read(path: string): string },
  config: Config,
): Config["sleeves"] {
  try {
    return io.fileExists(CONFIG_PATH, HOME) ? loadConfigFile(io).config.sleeves : config.sleeves;
  } catch {
    return config.sleeves;
  }
}

/** Whether sleeves are on for a BitNode, and the `disabled` reason when not. */
export interface SleevesEnablement {
  readonly enabled: boolean;
  readonly reason: string;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Pure: `sleeves.enabled` after the per-BitNode override for `currentNode`
 * (spec § 5.2, § 7.8). Only a boolean `bitnodeOverrides["<node>"].enabled`
 * replaces the base value; anything malformed is ignored, as the worker's
 * resolver drops it. Inlined here instead of importing `sleeves/config.ts`
 * so the launcher stays small in `main.ts`'s bundle; the disabled reasons
 * match the worker's (`sleeves/run.ts`). `currentNode === null` (reset info
 * unreadable) uses the base value.
 */
export function sleevesEnablement(
  sleeves: Config["sleeves"],
  currentNode: number | null,
): SleevesEnablement {
  const overrides: unknown = (sleeves as { readonly bitnodeOverrides?: unknown }).bitnodeOverrides;
  const override: unknown =
    currentNode !== null && isRecord(overrides) ? overrides[String(currentNode)] : undefined;
  const overridden: unknown = isRecord(override) ? override["enabled"] : undefined;
  if (typeof overridden === "boolean") {
    return {
      enabled: overridden,
      reason: `sleeves.bitnodeOverrides.${currentNode}.enabled is ${overridden}`,
    };
  }
  return { enabled: sleeves.enabled, reason: `sleeves.enabled is ${sleeves.enabled}` };
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Check access, read the launch inputs, plan, then `exec` or log. A running
 * worker is the steady state and is not logged; `disabled` and `unavailable`
 * are logged by the loop on a state change only; every `not-launched` refusal
 * is logged so `tail main.ts` shows why sleeves are not managed. Never throws.
 */
export function ensureSleevesWorker(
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
): SleevesLaunchResult {
  const sleeves = currentSleevesConfig(ns, startupConfig);
  let access: ResetInfoView;
  try {
    access = ns.getResetInfo();
  } catch (error) {
    // Fail closed: without a readable reset info the BitNode (so its
    // override) and access are unknown, and no sleeve call may be made.
    const base = sleevesEnablement(sleeves, null);
    return base.enabled
      ? { state: "unavailable", reason: `getResetInfo failed: ${message(error)}` }
      : { state: "disabled", reason: base.reason };
  }
  // The per-BitNode override decides (spec § 5.2): an override-false node is
  // disabled even when the base is on, and an override-true node is enabled
  // even when the base is off.
  const enablement = sleevesEnablement(sleeves, access.currentNode);
  if (!enablement.enabled) {
    return { state: "disabled", reason: enablement.reason };
  }
  if (!hasSleeveAccess(access)) {
    return { state: "unavailable", reason: sleeveAccessReason(access) };
  }
  let observation: SleevesLaunchObservation;
  try {
    const running = ns.ps(HOME).some((proc) => normalized(proc.filename) === SLEEVES_WORKER_SCRIPT);
    const home = ns.getServer(HOME);
    observation = {
      enabled: true,
      access,
      running,
      homeFreeRam: home.maxRam - home.ramUsed,
      scriptRam: running ? 0 : ns.getScriptRam(SLEEVES_WORKER_SCRIPT, HOME),
    };
  } catch (error) {
    const reason = `launch check failed: ${message(error)}`;
    ns.print(`sleeves: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const plan = planSleevesLaunch(observation);
  if (!plan.launch) {
    if (plan.state === "not-launched") {
      ns.print(`sleeves: not launched — ${plan.reason}`);
    }
    return { state: plan.state, reason: plan.reason };
  }
  let pid = 0;
  try {
    pid = ns.exec(SLEEVES_WORKER_SCRIPT, HOME, 1);
  } catch (error) {
    const reason = `exec threw: ${message(error)}`;
    ns.print(`sleeves: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  if (pid <= 0) {
    const reason = `exec returned ${pid} (need ${gb(observation.scriptRam)} GB, free ${gb(observation.homeFreeRam)} GB)`;
    ns.print(`sleeves: not launched — ${reason}`);
    return { state: "not-launched", reason };
  }
  const reason = `launched ${SLEEVES_WORKER_SCRIPT} pid=${pid} ram=${gb(observation.scriptRam)} GB`;
  ns.print(`sleeves: ${reason}`);
  return { state: "launched", pid, reason };
}
