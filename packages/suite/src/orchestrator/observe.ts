import type { Config } from "../config/types.ts";
import { observeHacknet } from "../hacknet/observe.ts";
import type { NsPort, ServerInfo } from "./ns.ts";
import { BLADES_SIMULACRUM } from "./simulacrum.ts";
import { observeStocks } from "../stocks/observe.ts";
import {
  canReadBitNodeMultipliers,
  selectBitNodeStrategy,
  type BitNodeObservation,
} from "../campaign/index.ts";
import type {
  AugmentationObservation,
  FactionObservation,
  Observation,
  ServerObservation,
  HomeObservation,
} from "./types.ts";

/** The stock slice the orchestrator may read for one tick. */
export interface ObserveStocksOptions {
  /** When false the stock module is skipped entirely: zero `ns.stock.*` calls. */
  readonly enabled: boolean;
  /** Durable `ledger.stocks.shortsDisabled` flag. */
  readonly shortsDisabled?: boolean;
  /** Durable `ledger.stocks.orderBookDisabled` flag. */
  readonly orderBookDisabled?: boolean;
  /** Read `getOrders()` only when the ledger tracks a live submission. */
  readonly reconcileOrders?: boolean;
}

export interface ObserveOptions {
  readonly now?: number;
  readonly tick?: number;
  /**
   * Stock observation request. Omitted or `enabled: false` means the module is
   * disabled and `observe()` makes no stock call at all.
   */
  readonly stocks?: ObserveStocksOptions;
  /**
   * Hacknet observation request: the config whose `hacknet` block names the
   * hash upgrades to read. Omitted or `hacknet.enabled: false` means zero
   * `ns.hacknet` calls.
   */
  readonly hacknet?: Pick<Config, "hacknet">;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

function toServer(info: ServerInfo): ServerObservation {
  return {
    hostname: info.hostname,
    hasAdminRights: info.hasAdminRights,
    purchasedByPlayer: info.purchasedByPlayer,
    moneyAvailable: info.moneyAvailable,
    moneyMax: info.moneyMax,
    hackDifficulty: info.hackDifficulty,
    minDifficulty: info.minDifficulty,
    requiredHackingSkill: info.requiredHackingSkill,
    numOpenPortsRequired: info.numOpenPortsRequired,
    openPortCount: info.openPortCount,
    maxRam: info.maxRam,
    ramUsed: info.ramUsed,
    cpuCores: info.cpuCores,
  };
}

/**
 * Breadth-first scan from home. Every server in the returned list was reached
 * by the game's own `scan`, so the observation never invents a hostname.
 */
function discover(ns: NsPort): ServerObservation[] {
  const visited = new Set<string>();
  const queue: string[] = ["home"];
  const servers: ServerObservation[] = [];
  while (queue.length > 0) {
    const host = queue.shift();
    if (host === undefined || visited.has(host)) {
      continue;
    }
    visited.add(host);
    servers.push(toServer(ns.getServer(host)));
    for (const neighbor of ns.scan(host)) {
      if (!visited.has(neighbor)) {
        queue.push(neighbor);
      }
    }
  }
  return servers.sort((a, b) => a.hostname.localeCompare(b.hostname));
}

/** The five v3.0.1 port-opening programs, in canonical order. */
const PORT_OPENERS = [
  "BruteSSH.exe",
  "FTPCrack.exe",
  "relaySMTP.exe",
  "HTTPWorm.exe",
  "SQLInject.exe",
] as const;

function observePortOpeners(ns: NsPort): string[] {
  return PORT_OPENERS.filter((program) => ns.fileExists(program));
}

/** Bladeburner worker status shared with main through home. */
const BLADEBURNER_STATUS_PATH = "/data/bladeburner.json";

/**
 * Bladeburner action exclusivity (v3.0.1 Bladeburner.ts:178, :1356):
 * - without The Blade's Simulacrum, any regular player work cancels an active
 *   Bladeburner action (and starting an action cancels regular work);
 * - with The Blade's Simulacrum, both can run concurrently.
 * Returns the two optional observation flags only when relevant, so existing
 * observations without Bladeburner state are unchanged.
 */
function observeBladeburnerExclusivity(ns: NsPort): {
  readonly bladesSimulacrum?: boolean;
  readonly bladeburnerExclusive?: boolean;
  readonly bladeburnerActive?: boolean;
} {
  let statusRunning = false;
  let statusActive = false;
  try {
    if (ns.fileExists(BLADEBURNER_STATUS_PATH, "home")) {
      const raw = JSON.parse(ns.read(BLADEBURNER_STATUS_PATH)) as {
        state?: unknown;
        inDivision?: unknown;
        currentAction?: unknown;
      };
      statusRunning = raw.state === "running" && raw.inDivision === true;
      statusActive =
        statusRunning && raw.currentAction !== null && typeof raw.currentAction === "object";
    }
  } catch {
    statusRunning = false;
    statusActive = false;
  }
  let simulacrum = false;
  try {
    simulacrum = ns.getResetInfo().ownedAugs?.has(BLADES_SIMULACRUM) === true;
  } catch {
    simulacrum = false;
  }
  return {
    ...(statusRunning ? { bladeburnerActive: true } : {}),
    ...(simulacrum ? { bladesSimulacrum: true } : {}),
    ...(statusActive && !simulacrum ? { bladeburnerExclusive: true } : {}),
  };
}

/** Active BitNode, live multipliers when readable, and the matching strategy. */
function observeBitnode(ns: NsPort): BitNodeObservation {
  let node = 1;
  let level = 1;
  let ownedSF: ReadonlyMap<number, number> = new Map();
  try {
    const reset = ns.getResetInfo();
    node = reset.currentNode;
    ownedSF = reset.ownedSF;
    level = (ownedSF.get(node) ?? 0) + 1;
  } catch {
    // Reset info is always available in the game; keep the BN1 profile fallback.
  }
  let multipliers: Readonly<Record<string, unknown>> | null = null;
  if (
    canReadBitNodeMultipliers(node, ownedSF) &&
    typeof ns.getBitNodeMultipliers === "function"
  ) {
    try {
      multipliers = ns.getBitNodeMultipliers() as Readonly<Record<string, unknown>>;
    } catch {
      multipliers = null;
    }
  }
  const strategy = selectBitNodeStrategy({
    node,
    level,
    ...(multipliers === null ? {} : { multipliers }),
  });
  return {
    node,
    level,
    multipliers: strategy.multipliers,
    multiplierSource: strategy.multiplierSource,
    strategy,
  };
}

function observeFactions(ns: NsPort, joined: readonly string[] = []): FactionObservation[] {
  // v3.0.1 `checkFactionInvitations()` triggers an invitation check and returns
  // the outstanding invitations; there is no `getFactionInvitations`.
  const invited = new Set(ns.singularity.checkFactionInvitations());
  const members = new Set(joined);
  // v3.0.1 splits the state: `checkFactionInvitations` returns only unjoined
  // invitations, while membership lives on `getPlayer().factions`. The decision
  // layer needs both to know whether it must call `joinFaction` first.
  const names = [...new Set([...invited, ...members])].sort((a, b) => a.localeCompare(b));
  return names.map((name) => ({
    name,
    rep: ns.singularity.getFactionRep(name),
    favor: ns.singularity.getFactionFavor(name),
    augmentations: [...new Set(ns.singularity.getAugmentationsFromFaction(name))].sort((a, b) =>
      a.localeCompare(b),
    ),
    isMember: members.has(name),
  }));
}

/**
 * The augmentation catalogue the decision layer is allowed to see: the union
 * of what invited factions offer. Prices and rep requirements are read from
 * the game, never guessed.
 */
function observeAugmentations(factions: readonly FactionObservation[], ns: NsPort) {
  const names = new Set<string>();
  for (const faction of factions) {
    for (const name of faction.augmentations) {
      names.add(name);
    }
  }
  const augmentations: AugmentationObservation[] = [];
  for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
    augmentations.push({
      name,
      price: ns.singularity.getAugmentationPrice(name),
      repRequirement: ns.singularity.getAugmentationRepReq(name),
      prerequisites: [...ns.singularity.getAugmentationPrereq(name)],
      factions: factions
        .filter((faction) => faction.augmentations.includes(name))
        .map((faction) => faction.name),
    });
  }
  return augmentations;
}

/**
 * The v3.0.1 `checkSingularityAccess` refusal. This is the only singularity
 * error that means "this save has no Source-File 4"; everything else is a
 * defect that must surface instead of being misreported as a locked save.
 */
const SOURCE_FILE_4_REFUSAL = /requires Source-File 4/i;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

/**
 * Build an immutable observation. This is the only module that reads game
 * state; `decide` never receives `ns`.
 */
export function observe(ns: NsPort, options: ObserveOptions = {}): Observation {
  const player = ns.getPlayer();
  const homeInfo = ns.getServer("home");
  const home: HomeObservation = {
    hostname: homeInfo.hostname,
    maxRam: homeInfo.maxRam,
    usedRam: homeInfo.ramUsed,
    cores: homeInfo.cpuCores,
  };

  // Singularity is locked outside BitNode 4 (or without Source-File 4). A fresh
  // BN1 run must degrade to economy-only, not throw every tick. Only the real
  // access refusal is treated as "locked": any other error is surfaced so a
  // suite bug (such as calling the v3.0.1-nonexistent top-level
  // `ns.getOwnedAugmentations`) cannot masquerade as a missing Source-File.
  let singularityAvailable = true;
  let singularityError: string | undefined;
  let factions: FactionObservation[] = [];
  let augmentations: AugmentationObservation[] = [];
  let installedAugmentations: string[] = [];
  let ownedAugmentations: string[] = [];
  let currentWork: Observation["player"]["currentWork"] = null;
  try {
    factions = observeFactions(ns, player.factions ?? []);
    installedAugmentations = sortedUnique(ns.singularity.getOwnedAugmentations(false));
    ownedAugmentations = sortedUnique(ns.singularity.getOwnedAugmentations(true));
    augmentations = observeAugmentations(factions, ns);
    currentWork = ns.singularity.getCurrentWork();
  } catch (error) {
    factions = [];
    augmentations = [];
    installedAugmentations = [];
    ownedAugmentations = [];
    const message = messageOf(error);
    if (SOURCE_FILE_4_REFUSAL.test(message)) {
      singularityAvailable = false;
    } else {
      singularityError = message;
    }
  }

  let favorToDonate: number | undefined;
  try {
    if (typeof ns.getFavorToDonate === "function") {
      const value = ns.getFavorToDonate();
      if (Number.isFinite(value)) {
        favorToDonate = value;
      }
    }
  } catch {
    favorToDonate = undefined;
  }
  const factionRepMultiplier = player.mults?.["faction_rep"];
  const now = options.now ?? Date.now();
  const stocks =
    options.stocks?.enabled === true
      ? observeStocks(ns, {
          now,
          shortsDisabled: options.stocks.shortsDisabled === true,
          orderBookDisabled: options.stocks.orderBookDisabled === true,
          reconcileOrders: options.stocks.reconcileOrders === true,
        })
      : undefined;
  const hacknetConfig = options.hacknet;
  const hacknet =
    hacknetConfig?.hacknet.enabled === true ? observeHacknet(ns, hacknetConfig) : undefined;

  return deepFreeze({
    tick: options.tick ?? 0,
    now,
    player: {
      money: player.money,
      hackingLevel: ns.getHackingLevel(),
      portOpeners: observePortOpeners(ns),
      currentWork,
      ...(typeof factionRepMultiplier === "number" && Number.isFinite(factionRepMultiplier)
        ? { factionRepMultiplier }
        : {}),
      ...observeBladeburnerExclusivity(ns),
    },
    home,
    servers: discover(ns),
    factions,
    augmentations,
    installedAugmentations,
    ownedAugmentations,
    singularityAvailable,
    ...(singularityError === undefined ? {} : { singularityError }),
    ...(favorToDonate === undefined ? {} : { favorToDonate }),
    ...(stocks === undefined ? {} : { stocks }),
    ...(hacknet === undefined ? {} : { hacknet }),
    bitnode: observeBitnode(ns),
  });
}
