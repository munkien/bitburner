/**
 * Fresh-save economy-only bootstrap for a Source-File 4-locked BitNode 1.
 *
 * The 4 GB default home cannot hold `orchestrator/worker.ts`: without
 * Source-File 4 every singularity API is charged at the locked 16x RAM
 * multiplier, pushing the full decision stack past 1 TB. This worker therefore
 * references only cheap NS members (cheap server getters, direct hacking
 * actions, and no singularity, cloud, stock or hacknet API) and stays within
 * the 4 GB home budget.
 *
 * It discovers and roots what its installed port programs allow, farms a rooted
 * target with sequential hack/grow/weaken actions, and reports the first
 * world-daemon state honestly. `w0r1d_d43m0n` is not on the scanned network
 * until The Red Pill is installed, so a true fresh save starts in the `locate`
 * state; later states are `climb` to hacking 3000, `root`, and the manual final
 * hack/backdoor boundary. This worker never calls singularity and never records
 * a BitNode completion.
 */
import gates from "../completion/data/gates.ts";
import { FRESH_DEFAULTS } from "./data.ts";
import {
  STATUS_PATH,
  loadLedger,
  persistLedger,
  withRunId,
} from "../orchestrator/ledger.ts";
import type { Ledger, Phase, Status } from "../orchestrator/types.ts";

const HOME = "home";
const CONFIG_PATH = "/data/config.json";

export interface FreshPlayerInfo {
  readonly money: number;
  readonly skills?: { readonly hacking?: number };
}

export interface FreshNs {
  scan(host?: string): string[];
  getHackingLevel(): number;
  getPlayer(): FreshPlayerInfo;
  getServerMaxMoney(host: string): number;
  getServerGrowth(host: string): number;
  getServerRequiredHackingLevel(host: string): number;
  getServerNumPortsRequired(host: string): number;
  hasRootAccess(host: string): boolean;
  nuke(host: string): boolean;
  brutessh(host: string): boolean;
  ftpcrack(host: string): boolean;
  relaysmtp(host: string): boolean;
  httpworm(host: string): boolean;
  sqlinject(host: string): boolean;
  hack(host: string): Promise<number>;
  grow(host: string): Promise<number>;
  weaken(host: string): Promise<number>;
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  print(...args: unknown[]): void;
  tprint(...args: unknown[]): void;
  sleep(ms: number): Promise<void>;
}

interface PortOpener {
  readonly program: string;
  readonly open: (ns: FreshNs, host: string) => boolean;
}

const PORT_OPENERS: readonly PortOpener[] = [
  { program: "BruteSSH.exe", open: (ns, host) => ns.brutessh(host) },
  { program: "FTPCrack.exe", open: (ns, host) => ns.ftpcrack(host) },
  { program: "relaySMTP.exe", open: (ns, host) => ns.relaysmtp(host) },
  { program: "HTTPWorm.exe", open: (ns, host) => ns.httpworm(host) },
  { program: "SQLInject.exe", open: (ns, host) => ns.sqlinject(host) },
];

export type FreshWorldDaemonState =
  | { readonly kind: "locate" }
  | { readonly kind: "climb"; readonly required: number }
  | { readonly kind: "root"; readonly required: number }
  | { readonly kind: "hack"; readonly required: number };

export type FreshEconomyAction = "weaken" | "grow" | "hack";

/** Breadth-first discovery through `ns.scan` from home. */
export function discoverHosts(ns: Pick<FreshNs, "scan">): string[] {
  const seen = new Set<string>();
  const queue: string[] = [HOME];
  while (queue.length > 0) {
    const host = queue.shift();
    if (host === undefined || seen.has(host)) {
      continue;
    }
    seen.add(host);
    for (const next of ns.scan(host)) {
      if (!seen.has(next)) {
        queue.push(next);
      }
    }
  }
  return [...seen].sort();
}

/** Port-opening programs currently installed on home. */
export function installedOpeners(
  ns: Pick<FreshNs, "fileExists">,
): readonly PortOpener[] {
  return PORT_OPENERS.filter((opener) => ns.fileExists(opener.program));
}

/** Root every discovered server allowed by the hacking level and installed programs. */
export function rootAvailableServers(
  ns: FreshNs,
  hosts: readonly string[],
  hackingLevel: number,
): readonly string[] {
  const rooted: string[] = [];
  for (const host of hosts) {
    if (ns.hasRootAccess(host)) {
      rooted.push(host);
      continue;
    }
    if (ns.getServerRequiredHackingLevel(host) > hackingLevel) {
      continue;
    }
    const openers = installedOpeners(ns);
    for (const opener of openers) {
      if (ns.fileExists(opener.program)) {
        opener.open(ns, host);
      }
    }
    if (ns.nuke(host)) {
      rooted.push(host);
      ns.print(
        `[fresh] root target=${host} rule=installed-port-openers openers=${openers.length} reason=nuke after opening available port programs`,
      );
    }
  }
  return rooted;
}

/** First state in the world-daemon completion decision chain. */
export function freshWorldDaemonState(
  ns: Pick<
    FreshNs,
    | "getServerRequiredHackingLevel"
    | "hasRootAccess"
  >,
  hosts: readonly string[],
  hackingLevel: number,
): FreshWorldDaemonState {
  const daemon = gates.worldDaemonHost;
  if (!hosts.includes(daemon)) {
    return { kind: "locate" };
  }
  const required = Math.max(
    ns.getServerRequiredHackingLevel(daemon),
    gates.worldDaemonHackingLevel,
  );
  if (hackingLevel < required) {
    return { kind: "climb", required };
  }
  if (!ns.hasRootAccess(daemon)) {
    return { kind: "root", required };
  }
  return { kind: "hack", required };
}

/**
 * Best rooted in-level target for single-thread sequential farming.
 *
 * A single thread refills slowly on low-growth servers, so the score pairs
 * `maxMoney` with the server's growth value (both cheap getters); `n00dles`
 * (growth 3000) refills under one sequential grow per cycle while later
 * high-maxMoney servers can win once rooted.
 */
export function selectFreshTarget(
  ns: Pick<
    FreshNs,
    | "hasRootAccess"
    | "getServerRequiredHackingLevel"
    | "getServerMaxMoney"
    | "getServerGrowth"
  >,
  hosts: readonly string[],
  hackingLevel: number,
): string | undefined {
  let best: string | undefined;
  let bestScore = 0;
  for (const host of hosts) {
    if (host === HOME || !ns.hasRootAccess(host)) {
      continue;
    }
    if (ns.getServerRequiredHackingLevel(host) > hackingLevel) {
      continue;
    }
    const max = ns.getServerMaxMoney(host);
    const growth = ns.getServerGrowth(host);
    if (!Number.isFinite(max) || !Number.isFinite(growth) || growth <= 0) {
      continue;
    }
    const score = max * growth;
    if (max > 0 && score > bestScore) {
      best = host;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Sustainable single-thread action cycle: grow the server, hack some of the
 * growth, then one weaken removes the security both actions added. Deterministic
 * so a fresh save needs no analyzer RAM and every cycle earns money and XP.
 */
export function freshActionForStep(step: number): FreshEconomyAction {
  switch (step % 3) {
    case 0:
      return "grow";
    case 1:
      return "hack";
    default:
      return "weaken";
  }
}

function freshRunId(now: number): string {
  return `fresh-${Math.floor(now).toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Idle cadence comes from `/data/config.json` so C1 holds for the fresh path. */
export function readFreshIdleDelay(ns: Pick<FreshNs, "read" | "print">): number {
  try {
    const parsed = JSON.parse(ns.read(CONFIG_PATH)) as {
      fresh?: { idleDelayMs?: unknown };
    };
    const value = parsed.fresh?.idleDelayMs;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return value;
    }
  } catch {
    // Fall through to the explicit warning + documented default below.
  }
  ns.print(
    `[fresh] config warning: ${CONFIG_PATH} is missing or has no valid fresh.idleDelayMs; using default ${FRESH_DEFAULTS.idleDelayMs} ms`,
  );
  return FRESH_DEFAULTS.idleDelayMs;
}

function ensureNodeInProgress(ledger: Ledger, at: number): Ledger {
  const keys = Object.keys(ledger.bitnodes);
  if (keys.length > 0) {
    return ledger;
  }
  return {
    ...ledger,
    bitnodes: {
      ...ledger.bitnodes,
      "1": { status: "in_progress", startedAt: at, completedAt: null },
    },
  };
}

export interface FreshCycleView {
  readonly hackingLevel: number;
  readonly money: number;
  readonly hosts: readonly string[];
  readonly target: string | undefined;
  readonly daemon: FreshWorldDaemonState;
  readonly warnings: readonly string[];
  readonly nextGoal: string;
  readonly phase: Phase;
  readonly manualBoundary: boolean;
}

const SOURCE_FILE_WARNING =
  "economy-only 4 GB bootstrap: scripted singularity/augmentation routing is not loaded; on a fresh Source-File 4-locked BitNode 1, faction work, augmentations and TOR/program purchases require manual play in the game UI/terminal";
const MANUAL_FINAL_WARNING =
  "the final w0r1d_d43m0n action is manual in the game terminal on a Source-File 4-locked save: use scan to follow a path from home, connect hop by hop, then run hack or backdoor";
const RED_PILL_WARNING =
  "w0r1d_d43m0n is not discoverable until The Red Pill is installed; install it manually in the game UI (prestige kills scripts and clears TOR/programs; rerun main.ts afterwards)";
const FULL_SUITE_WARNING =
  "small-home bootstrap: use manual play or enough home RAM for the full orchestrator when Source-File 4 is already unlocked";

function describeFreshCycle(
  ns: FreshNs,
  hosts: readonly string[],
  target: string | undefined,
  daemon: FreshWorldDaemonState,
  hackingLevel: number,
): FreshCycleView {
  const warnings: string[] = [SOURCE_FILE_WARNING, MANUAL_FINAL_WARNING, FULL_SUITE_WARNING];
  const manualBoundary = daemon.kind === "hack";
  if (daemon.kind === "locate") {
    warnings.push(RED_PILL_WARNING);
  } else if (manualBoundary) {
    warnings.push(
      `w0r1d_d43m0n is rooted and hacking level ${hackingLevel} meets ${daemon.required}; scripted singularity is not loaded in this bootstrap, so use scan from home and connect hop by hop to w0r1d_d43m0n, then run hack or backdoor in the terminal`,
    );
  } else if (daemon.kind === "root") {
    const requiredPorts = ns.getServerNumPortsRequired(gates.worldDaemonHost);
    const missing = PORT_OPENERS.filter((opener) => !ns.fileExists(opener.program)).map(
      (opener) => opener.program,
    );
    const installed = installedOpeners(ns).map((opener) => opener.program);
    warnings.push(
      `w0r1d_d43m0n needs ${requiredPorts} port(s) and is not rooted; missing openers: ${missing.length > 0 ? missing.join(", ") : "none"}; installed openers: ${installed.length > 0 ? installed.join(", ") : "none"}; buy missing TOR/port programs manually because scripted singularity purchases are not loaded in this bootstrap`,
    );
  }
  let nextGoal: string;
  if (manualBoundary) {
    nextGoal = `manual action: use scan to find a path from home to ${gates.worldDaemonHost}, connect hop by hop, then run hack or backdoor`;
  } else if (daemon.kind === "climb") {
    nextGoal = `reach hacking ${daemon.required} to hack ${gates.worldDaemonHost}`;
  } else if (daemon.kind === "root") {
    nextGoal = `root ${gates.worldDaemonHost}`;
  } else {
    nextGoal = `manual action: install The Red Pill to reveal ${gates.worldDaemonHost}, then rerun main.ts`;
  }
  return {
    hackingLevel,
    money: ns.getPlayer().money,
    hosts,
    target,
    daemon,
    warnings,
    nextGoal,
    phase: "worlddaemon",
    manualBoundary,
  };
}

/** Observe once through the cheap APIs and describe the next fresh cycle. */
export function inspectFreshCycle(ns: FreshNs): FreshCycleView {
  const hosts = discoverHosts(ns);
  const hackingLevel = ns.getHackingLevel();
  rootAvailableServers(ns, hosts, hackingLevel);
  const daemon = freshWorldDaemonState(ns, hosts, hackingLevel);
  const target =
    daemon.kind === "hack"
      ? gates.worldDaemonHost
      : selectFreshTarget(ns, hosts, hackingLevel);
  return describeFreshCycle(ns, hosts, target, daemon, hackingLevel);
}

function freshStatus(
  view: FreshCycleView,
  runId: string,
  now: number,
  ledgerWarnings: readonly string[],
): Status {
  const warnings = [...new Set([...view.warnings, ...ledgerWarnings])];
  return {
    updatedAt: now,
    runId,
    phase: view.phase,
    target: view.target ?? "",
    hackingLevel: view.hackingLevel,
    money: view.money,
    incomePerSec: 0,
    nextGoal: view.nextGoal,
    thresholds: { economyOnlyBootstrap: true },
    warnings,
    runState: "running",
    savingFor: null,
    bitnodeComplete: false,
    economyTarget: view.manualBoundary ? null : (view.target ?? null),
    bladeburnerActive: false,
  };
}

function writeFreshStatus(ns: Pick<FreshNs, "write">, status: Status): void {
  try {
    ns.write(STATUS_PATH, `${JSON.stringify(status, null, 2)}\n`, "w");
  } catch {
    // A failed status write must not crash the economy loop.
  }
}

async function performAction(ns: FreshNs, action: FreshEconomyAction, host: string): Promise<void> {
  switch (action) {
    case "weaken":
      await ns.weaken(host);
      return;
    case "grow":
      await ns.grow(host);
      return;
    case "hack":
      await ns.hack(host);
      return;
  }
}

export async function main(ns: FreshNs): Promise<void> {
  const startedAt = Date.now();
  const runId = freshRunId(startedAt);
  const loaded = loadLedger(ns, { now: startedAt, runId });
  const ledger = ensureNodeInProgress(withRunId(loaded.ledger, runId), startedAt);
  persistLedger(ns, ledger);
  const idleDelay = readFreshIdleDelay(ns);
  ns.tprint(
    "[fresh] economy-only worker started (4 GB conservative home boundary; scripted singularity not loaded)",
  );
  let step = 0;
  for (;;) {
    try {
      const view = inspectFreshCycle(ns);
      const status = freshStatus(view, runId, Date.now(), loaded.warnings);
      writeFreshStatus(ns, status);
      if (view.manualBoundary || view.target === undefined) {
        await ns.sleep(idleDelay);
        continue;
      }
      const action = freshActionForStep(step);
      ns.print(
        `[fresh] action=${action} target=${view.target} rule=sequential-economy-cycle step=${step} reason=${view.nextGoal}`,
      );
      step += 1;
      await performAction(ns, action, view.target);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ns.print(`[fresh] cycle error: ${message}`);
      try {
        ns.write(
          STATUS_PATH,
          `${JSON.stringify(
            {
              updatedAt: Date.now(),
              runId,
              phase: "worlddaemon",
              target: "",
              hackingLevel: ns.getHackingLevel(),
              money: ns.getPlayer().money,
              incomePerSec: 0,
              nextGoal: "retry after fresh worker error",
              thresholds: { economyOnlyBootstrap: true },
              warnings: [SOURCE_FILE_WARNING, `fresh worker error: ${message}`],
              runState: "running",
              savingFor: null,
              bitnodeComplete: false,
              economyTarget: null,
              bladeburnerActive: false,
            },
            null,
            2,
          )}\n`,
          "w",
        );
      } catch {
        // Keep the loop alive even if the status write fails.
      }
      await ns.sleep(idleDelay);
    }
  }
}
