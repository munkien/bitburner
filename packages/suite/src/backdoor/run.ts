/**
 * One backdoor worker cycle.
 *
 * Scan the network from home, collect server state, plan every eligible rooted
 * server, then for each target connect home → route hops and await the game's
 * `installBackdoor`. Every installed/failed action logs the rule and values
 * that justified it (C3). Errors are values: one target failure does not stop
 * the cycle, and the next cycle retries it.
 *
 * A cycle with no targets makes no singularity/terminal calls, so a steady
 * state does not steal the player's terminal or reset its working directory.
 */
import { discoverNetwork, planBackdoorTargets } from "./plan.ts";
import type {
  BackdoorCycleNs,
  BackdoorCycleOptions,
  BackdoorCycleSummary,
  BackdoorServerInfo,
  BackdoorTarget,
} from "./types.ts";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function installOnTarget(
  ns: BackdoorCycleNs,
  target: BackdoorTarget,
  hackingLevel: number,
  warn: (line: string) => void,
): Promise<boolean> {
  try {
    if (!ns.singularity.connect("home")) {
      warn(
        `WARN backdoor: failed target=${target.hostname} reason=connect-home-refused path=home>${target.route.join(">")}`,
      );
      return false;
    }
    for (const hop of target.route) {
      if (!ns.singularity.connect(hop)) {
        warn(
          `WARN backdoor: failed target=${target.hostname} reason=connect-hop-refused hop=${hop} path=home>${target.route.join(">")}`,
        );
        return false;
      }
    }
    await ns.singularity.installBackdoor();
    const live = ns.getServer(target.hostname);
    if (live.backdoorInstalled !== true) {
      warn(
        `WARN backdoor: failed target=${target.hostname} reason=backdoor-flag-not-set requiredSkill=${target.requiredHackingSkill} hacking=${hackingLevel}`,
      );
      return false;
    }
    ns.print(
      `backdoor: installed target=${target.hostname} path=home>${target.route.join(">")} requiredSkill=${target.requiredHackingSkill} hacking=${hackingLevel} rule=rooted-and-level-eligible`,
    );
    return true;
  } catch (error) {
    warn(
      `WARN backdoor: failed target=${target.hostname} reason=${messageOf(error)} requiredSkill=${target.requiredHackingSkill} hacking=${hackingLevel} rule=rooted-and-level-eligible`,
    );
    return false;
  }
}

export async function runBackdoorCycle(
  ns: BackdoorCycleNs,
  now: number,
  options: BackdoorCycleOptions = {},
): Promise<BackdoorCycleSummary> {
  const warnings: string[] = [];
  const warn = (line: string): void => {
    warnings.push(line);
    ns.print(line);
  };
  const discovery = discoverNetwork((host) => {
    try {
      return ns.scan(host);
    } catch (error) {
      warn(`WARN backdoor: scan ${host} failed: ${messageOf(error)}`);
      return [];
    }
  });
  const servers = new Map<string, BackdoorServerInfo>();
  for (const host of discovery.hosts) {
    try {
      servers.set(host, ns.getServer(host));
    } catch (error) {
      warn(`WARN backdoor: getServer ${host} failed: ${messageOf(error)}`);
    }
  }
  let hackingLevel: number;
  try {
    hackingLevel = ns.getHackingLevel();
  } catch (error) {
    warn(`WARN backdoor: getHackingLevel failed: ${messageOf(error)}`);
    return {
      at: now,
      scanned: discovery.hosts.length,
      eligible: 0,
      installed: [],
      failed: [],
      remaining: [],
      warnings,
    };
  }

  const targets = planBackdoorTargets(discovery, servers, hackingLevel);
  const installed: string[] = [];
  const failed: string[] = [];
  let attempted = false;
  for (const target of targets) {
    if (options.isEnabled !== undefined && !options.isEnabled()) {
      break;
    }
    attempted = true;
    const ok = await installOnTarget(ns, target, hackingLevel, warn);
    if (ok) {
      installed.push(target.hostname);
    } else {
      failed.push(target.hostname);
    }
  }
  if (attempted) {
    try {
      if (!ns.singularity.connect("home")) {
        warn("WARN backdoor: return-home refused");
      }
    } catch (error) {
      warn(`WARN backdoor: return-home failed: ${messageOf(error)}`);
    }
  }
  const remaining = targets
    .map((target) => target.hostname)
    .filter((hostname) => !installed.includes(hostname));
  ns.print(
    `backdoor: cycle scanned=${discovery.hosts.length} eligible=${targets.length} installed=${installed.length} failed=${failed.length} remaining=${remaining.length} hacking=${hackingLevel}`,
  );
  return {
    at: now,
    scanned: discovery.hosts.length,
    eligible: targets.length,
    installed,
    failed,
    remaining,
    warnings,
  };
}
