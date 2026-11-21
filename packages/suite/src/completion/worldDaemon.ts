/**
 * w0r1d_d43m0n: locate it through the scanned network, respect the hacking
 * level floor, run the final hack, and complete BitNode 1 in the ledger.
 */

import { markBitnodeComplete, DEFAULT_BITNODE } from "../orchestrator/ledger.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import type { DestroyContext, DestroyOutcome } from "../orchestrator/act.ts";
import type { Ledger, Observation, ServerObservation } from "../orchestrator/types.ts";
import gates from "./data/gates.ts";

export const WORLD_DAEMON: string = gates.worldDaemonHost;
export const WORLD_DAEMON_HACKING_FLOOR: number = gates.worldDaemonHackingLevel;

const HOME = "home";

export type WorldDaemonState =
  | { readonly kind: "complete" }
  | { readonly kind: "locate" }
  | { readonly kind: "climb"; readonly required: number }
  | { readonly kind: "root"; readonly server: ServerObservation }
  | { readonly kind: "hack"; readonly server: ServerObservation; readonly required: number };

/**
 * Where the world-daemon step stands. The level gate is the larger of the
 * game's reported requirement and the configured BN1 floor, so a server that
 * reports a lower requirement still cannot be hacked early.
 */
export function evaluateWorldDaemon(
  observation: Observation,
  alreadyComplete: boolean,
): WorldDaemonState {
  if (alreadyComplete) {
    return { kind: "complete" };
  }
  const daemon = observation.servers.find((server) => server.hostname === WORLD_DAEMON);
  if (daemon === undefined) {
    return { kind: "locate" };
  }
  const required = Math.max(daemon.requiredHackingSkill, WORLD_DAEMON_HACKING_FLOOR);
  if (observation.player.hackingLevel < required) {
    return { kind: "climb", required };
  }
  if (!daemon.hasAdminRights) {
    return { kind: "root", server: daemon };
  }
  return { kind: "hack", server: daemon, required };
}

/**
 * Breadth-first path from home to `target` through `ns.scan`. Every hop before
 * the target must be rooted (the suite only ever walks through servers it
 * controls). Returns null when no such path exists.
 */
export function findPath(
  ns: Pick<NsPort, "scan" | "getServer">,
  target: string = WORLD_DAEMON,
): readonly string[] | null {
  const parents = new Map<string, string | null>([[HOME, null]]);
  const queue: string[] = [HOME];
  while (queue.length > 0) {
    const host = queue.shift();
    if (host === undefined) {
      continue;
    }
    if (host === target) {
      const path: string[] = [];
      for (let cursor: string | null = host; cursor !== null;) {
        path.unshift(cursor);
        cursor = parents.get(cursor) ?? null;
      }
      return path;
    }
    if (host !== HOME && !ns.getServer(host).hasAdminRights) {
      continue;
    }
    for (const neighbor of ns.scan(host)) {
      if (!parents.has(neighbor)) {
        parents.set(neighbor, host);
        queue.push(neighbor);
      }
    }
  }
  return null;
}

/**
 * The final hack. Refuses (returns `destroyed: false`) rather than throwing
 * when the level floor or the rooted path is not satisfied, so the executor
 * parks instead of recording a completion that did not happen.
 */
export async function destroyWorldDaemon(
  target: string,
  context: DestroyContext,
): Promise<DestroyOutcome> {
  const level = context.ns.getHackingLevel();
  if (level < WORLD_DAEMON_HACKING_FLOOR) {
    return {
      destroyed: false,
      reason: `hacking level ${level} is below the ${WORLD_DAEMON_HACKING_FLOOR} floor for ${target}`,
    };
  }
  const path = findPath(context.ns, target);
  if (path === null) {
    return {
      destroyed: false,
      reason: `no rooted scan path from ${HOME} to ${target}`,
    };
  }
  context.ns.print(`[worlddaemon] path ${path.join(" -> ")}; hacking ${level}`);
  await context.ns.hack(target);
  return { destroyed: true, reason: `hacked ${target} via ${path.join(" -> ")}` };
}

/** Completion write: BitNode 1 complete with a non-null `completedAt`. */
export function completeBitnode(ledger: Ledger, at: number): Ledger {
  return markBitnodeComplete(ledger, DEFAULT_BITNODE, at);
}
