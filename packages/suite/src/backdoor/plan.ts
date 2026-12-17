/**
 * Pure backdoor planning: breadth-first route discovery from home and the
 * eligible target list.
 *
 * Backdooring requires root access and a high enough hacking level; v3.0.1
 * `installBackdoor` also needs the terminal connected to the target. The game
 * only allows `singularity.connect` to an adjacent server, a backdoored server
 * or an owned server, so a route is the BFS parent chain from home through
 * adjacent hops.
 *
 * Home, purchased servers and the two special servers that are not normal
 * backdoor targets are excluded. `w0r1d_d43m0n` is driven by the completion
 * chain (`destroyW0r1dD43m0n`), and `darkweb` is a stationary darknet station.
 */
import type { BackdoorServerInfo, BackdoorTarget } from "./types.ts";

export const NEVER_BACKDOOR_HOSTS: ReadonlySet<string> = new Set([
  "home",
  "darkweb",
  "w0r1d_d43m0n",
]);

export interface NetworkDiscovery {
  /** Every host reached from home, sorted for deterministic reporting. */
  readonly hosts: readonly string[];
  /** The adjacency lists observed through `scan`, keyed by hostname. */
  readonly neighbors: Readonly<Record<string, readonly string[]>>;
  /** BFS parent of each reachable host; home has no parent. */
  readonly parent: ReadonlyMap<string, string>;
}

/** Walk the network breadth-first from home through `scan` adjacency. */
export function discoverNetwork(scan: (host: string) => readonly string[]): NetworkDiscovery {
  const visited = new Set<string>(["home"]);
  const queue: string[] = ["home"];
  const parent = new Map<string, string>();
  const neighbors: Record<string, readonly string[]> = {};
  while (queue.length > 0) {
    const host = queue.shift();
    if (host === undefined) {
      continue;
    }
    let raw: readonly string[];
    try {
      raw = scan(host);
    } catch {
      raw = [];
    }
    const sorted = [...new Set(raw)].sort((a, b) => a.localeCompare(b));
    neighbors[host] = sorted;
    for (const next of sorted) {
      if (visited.has(next)) {
        continue;
      }
      visited.add(next);
      parent.set(next, host);
      queue.push(next);
    }
  }
  return {
    hosts: [...visited].sort((a, b) => a.localeCompare(b)),
    neighbors,
    parent,
  };
}

/**
 * Reconstruct the connection hops after home for `target`, or `undefined` when
 * the target was not reached from home.
 */
export function routeFromHome(
  discovery: Pick<NetworkDiscovery, "parent">,
  target: string,
): readonly string[] | undefined {
  if (target === "home") {
    return [];
  }
  if (!discovery.parent.has(target)) {
    return undefined;
  }
  const route: string[] = [];
  let current = target;
  while (current !== "home") {
    route.push(current);
    const previous = discovery.parent.get(current);
    if (previous === undefined) {
      return undefined;
    }
    current = previous;
  }
  route.reverse();
  return route;
}

/** Whether a discovered server is a legal, not-yet-backdoored target. */
export function isBackdoorEligible(server: BackdoorServerInfo, hackingLevel: number): boolean {
  if (NEVER_BACKDOOR_HOSTS.has(server.hostname)) {
    return false;
  }
  if (server.purchasedByPlayer || !server.hasAdminRights) {
    return false;
  }
  if (server.backdoorInstalled === true) {
    return false;
  }
  if (!Number.isFinite(server.requiredHackingSkill) || !Number.isFinite(hackingLevel)) {
    return false;
  }
  return server.requiredHackingSkill <= hackingLevel;
}

/**
 * Plan backdoor targets ordered by required hacking skill ascending, then
 * hostname. Every target carries the BFS route from home.
 */
export function planBackdoorTargets(
  discovery: NetworkDiscovery,
  servers: ReadonlyMap<string, BackdoorServerInfo>,
  hackingLevel: number,
): readonly BackdoorTarget[] {
  const targets: BackdoorTarget[] = [];
  for (const hostname of discovery.hosts) {
    const server = servers.get(hostname);
    if (server === undefined || !isBackdoorEligible(server, hackingLevel)) {
      continue;
    }
    const route = routeFromHome(discovery, hostname);
    if (route === undefined) {
      continue;
    }
    targets.push({
      hostname,
      requiredHackingSkill: server.requiredHackingSkill,
      route,
    });
  }
  targets.sort(
    (a, b) =>
      a.requiredHackingSkill - b.requiredHackingSkill ||
      a.hostname.localeCompare(b.hostname),
  );
  return targets;
}
