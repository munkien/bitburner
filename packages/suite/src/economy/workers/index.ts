/**
 * Paths of the tiny worker scripts, as they exist on the game's home server.
 *
 * The suite is delivered as native `.ts` files (no emit), so the script names
 * end in `.ts`. The controller keeps the analyzers; a worker does exactly one
 * action and nothing else, which is what keeps the per-thread RAM affordable.
 */

export const HACK_WORKER = "economy/workers/hack.ts";
export const GROW_WORKER = "economy/workers/grow.ts";
export const WEAKEN_WORKER = "economy/workers/weaken.ts";

export const WORKER_SCRIPTS = Object.freeze([HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]);

/** True when `filename` is one of this suite's workers. */
export function isWorkerScript(filename: string): boolean {
  return WORKER_SCRIPTS.includes(filename);
}
