/**
 * Contract discovery (spec § 7.5 step 1). Pure: the host walk and the `ls`
 * reads are passed in, so the order rules are testable without a game.
 *
 * Contracts need no root access, so the walk covers every reachable server,
 * rooted or not.
 */
import type { ContractLocation } from "./types.ts";

/** The extension `ns.ls` filters on; the game names every contract `*.cct`. */
export const CONTRACT_EXTENSION = ".cct";

const HOME = "home";

/** Code-point order, so the result never depends on the runtime's locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Every server reachable from `home` by `scan`, home included, sorted by name. */
export function allHosts(scanFn: (host: string) => readonly string[]): string[] {
  const seen = new Set<string>([HOME]);
  const queue: string[] = [HOME];
  while (queue.length > 0) {
    const host = queue.shift() as string;
    for (const neighbor of scanFn(host)) {
      if (!seen.has(neighbor)) {
        seen.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return [...seen].sort(byCodePoint);
}

/**
 * The `.cct` files on `hosts`, sorted by host then filename (deterministic
 * attempt order). `lsFn` returns the file names on one host; a name without
 * the contract extension is ignored.
 */
export function findContracts(
  hosts: readonly string[],
  lsFn: (host: string) => readonly string[],
): ContractLocation[] {
  const found: ContractLocation[] = [];
  for (const host of [...hosts].sort(byCodePoint)) {
    const files = lsFn(host)
      .map((name) => name.replace(/^\//, ""))
      .filter((name) => name.endsWith(CONTRACT_EXTENSION))
      .sort(byCodePoint);
    for (const file of files) {
      found.push({ host, file });
    }
  }
  return found;
}
