/**
 * w0r1d_d43m0n: locate it through the scanned network, respect the hacking
 * level floor, run the final hack, and complete BitNode 1 in the ledger.
 */

import { BOOTSTRAP_ENTRYPOINT } from "../bootstrap/router.ts";
import { DEFAULT_BITNODE, markBitnodeComplete } from "../orchestrator/ledger.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import {
  completeCampaignBitnode,
  nextCampaignBitnode,
} from "../campaign/ledger.ts";
import { CAMPAIGN_SEQUENCE } from "../campaign/profiles.ts";
import type { DestroyContext, DestroyOutcome } from "../orchestrator/act.ts";
import type { Ledger, Observation, ServerObservation } from "../orchestrator/types.ts";
import gates from "./data/gates.ts";

export const WORLD_DAEMON: string = gates.worldDaemonHost;
export const WORLD_DAEMON_HACKING_FLOOR: number = gates.worldDaemonHackingLevel;

const HOME = "home";
const RED_PILL: string = gates.redPill;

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
 * Destroy the BitNode through the game's own boundary.
 *
 * v3.0.1 does not destroy `w0r1d_d43m0n` from a scripted `ns.hack`: only a
 * terminal manual hack, `installBackdoor`, or
 * `singularity.destroyW0r1dD43m0n(nextBN)` sets `backdoorInstalled`, which is
 * what `isBitNodeFinished` checks.
 *
 * `destroyW0r1dD43m0n` returns `void` and calls `enterBitNode`, which resets the
 * run and can kill this script. Completion is therefore persisted through
 * `context.commit()` *before* the call; if that write fails the game is never
 * called, because a reset would otherwise erase an unrecorded victory. There is
 * no post-call re-read: the game offers no boolean and the script may not
 * survive to observe the reset.
 *
 * Refuses with `destroyed: false` (so the executor parks) when the singularity
 * API is locked, the Red Pill is missing, the level floor is unmet, or no rooted
 * scan path exists.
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
  if (!context.observation.installedAugmentations.includes(RED_PILL)) {
    return {
      destroyed: false,
      reason: `${RED_PILL} is not installed; refusing to destroy ${target}`,
    };
  }
  if (!context.observation.singularityAvailable) {
    return {
      destroyed: false,
      reason: `singularity is locked (Source-File 4 required); refusing to destroy ${target}`,
    };
  }
  const path = findPath(context.ns, target);
  if (path === null) {
    return {
      destroyed: false,
      reason: `no rooted scan path from ${HOME} to ${target}`,
    };
  }
  const live = context.ns.getServer(target);
  if (!live.hasAdminRights) {
    return {
      destroyed: false,
      reason: `${target} does not have admin rights; root it before destroying the BitNode`,
    };
  }
  const node = context.observation.bitnode?.node ?? Number(DEFAULT_BITNODE);
  const sequence = context.sequence ?? CAMPAIGN_SEQUENCE;
  const nextBitnode = nextCampaignBitnode(node, sequence);
  context.ns.print(`[worlddaemon] path ${path.join(" -> ")}; hacking ${level}`);
  // Ledger-before-irreversible: the game call resets the run and returns
  // nothing, so the completion record must already be durable here.
  const committed = context.commit();
  if (!committed.ok) {
    return {
      destroyed: false,
      reason: `could not persist the completion ledger; refusing to call singularity.destroyW0r1dD43m0n(${nextBitnode})`,
    };
  }
  // BitNode entry kills every running script; the callback restarts the suite
  // router in the next node so the post-reset Homicide objective runs there.
  context.ns.singularity.destroyW0r1dD43m0n(nextBitnode, BOOTSTRAP_ENTRYPOINT);
  return {
    destroyed: true,
    reason: `destroyed ${target} via singularity.destroyW0r1dD43m0n(${nextBitnode})`,
  };
}

/** Completion write: mark the active BitNode complete and open the next one. */
export function completeBitnode(
  ledger: Ledger,
  at: number,
  node: number = Number(DEFAULT_BITNODE),
  sequence: readonly number[] = CAMPAIGN_SEQUENCE,
  autoAdvance = true,
): Ledger {
  return autoAdvance
    ? completeCampaignBitnode(ledger, node, at, sequence)
    : markBitnodeComplete(ledger, String(node), at);
}
