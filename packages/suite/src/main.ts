/**
 * In-game entrypoint and 4 GB-safe bootstrap router.
 *
 * The game charges static RAM for every namespace referenced in a script.
 * This router only reads the home RAM limit and the pushed script RAM costs,
 * then calls `ns.spawn` (which replaces this script and frees its RAM before
 * the target starts):
 *
 * - when the home computer can hold `bootstrap/supervisor.ts` plus
 *   `orchestrator/worker.ts`, spawn the supervisor for the full decision stack;
 * - otherwise spawn `fresh/worker.ts`, a self-contained economy-only worker
 *   that fits the conservative 4 GB BN1 fresh-home boundary (the BN1 fixture
 *   models 4 GB; v3.0.1 initializes the real home computer at 8 GB, so 4 GB is
 *   a stricter floor).
 *
 * If none of the pushed scripts exist it reports the missing files and exits
 * instead of spawning a known-missing script.
 *
 * Run on `home` after pushing the tree: `run main.ts`
 */
import {
  FRESH_WORKER_SCRIPT,
  ORCHESTRATOR_SUPERVISOR_SCRIPT,
  chooseBootstrap,
} from "./bootstrap/router.ts";

export { FRESH_WORKER_SCRIPT, ORCHESTRATOR_SUPERVISOR_SCRIPT };

export interface RouterNs {
  getServerMaxRam(host: string): number;
  getScriptRam(script: string, host?: string): number;
  fileExists(path: string, host?: string): boolean;
  spawn(script: string, threads?: number | { readonly threads?: number }, ...args: unknown[]): void;
  tprint(...args: unknown[]): void;
}

function scriptRam(ns: Pick<RouterNs, "getScriptRam">, script: string): number {
  try {
    const value = ns.getScriptRam(script, "home");
    return Number.isFinite(value) && value > 0 ? value : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function exists(ns: Pick<RouterNs, "fileExists">, path: string): boolean {
  try {
    return ns.fileExists(path, "home");
  } catch {
    return false;
  }
}

/** Pick the script `main.ts` should spawn on this save. */
export function routeBootstrap(ns: RouterNs): { readonly target: string; readonly reason: string } {
  return chooseBootstrap({
    homeMaxRam: ns.getServerMaxRam("home"),
    supervisorRam: scriptRam(ns, ORCHESTRATOR_SUPERVISOR_SCRIPT),
    workerRam: scriptRam(ns, "orchestrator/worker.ts"),
    supervisorPresent: exists(ns, ORCHESTRATOR_SUPERVISOR_SCRIPT),
    workerPresent: exists(ns, "orchestrator/worker.ts"),
    freshPresent: exists(ns, FRESH_WORKER_SCRIPT),
  });
}

export async function main(ns: RouterNs): Promise<void> {
  const plan = routeBootstrap(ns);
  if (plan.target.length === 0) {
    ns.tprint(`[suite] bootstrap: ${plan.reason}`);
    return;
  }
  ns.tprint(`[suite] bootstrap: spawning ${plan.target} (${plan.reason})`);
  ns.spawn(plan.target, 1);
}
