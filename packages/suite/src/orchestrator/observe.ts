import type { NsPort, ServerInfo } from "./ns.ts";
import { observeStocks } from "../stocks/observe.ts";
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

function observeFactions(ns: NsPort, joined: readonly string[] = []): FactionObservation[] {
  const invited = new Set(ns.singularity.getFactionInvitations());
  const members = new Set(joined);
  // v3.0.1 splits the state: `getFactionInvitations` returns only unjoined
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
  // BN1 run must degrade to economy-only, not throw every tick.
  let singularityAvailable = true;
  let factions: FactionObservation[] = [];
  let installedAugmentations: string[] = [];
  let ownedAugmentations: string[] = [];
  try {
    factions = observeFactions(ns, player.factions ?? []);
    installedAugmentations = [...new Set(ns.getOwnedAugmentations(false))].sort((a, b) =>
      a.localeCompare(b),
    );
    ownedAugmentations = [...new Set(ns.getOwnedAugmentations(true))].sort((a, b) =>
      a.localeCompare(b),
    );
  } catch {
    singularityAvailable = false;
    factions = [];
    installedAugmentations = [];
    ownedAugmentations = [];
  }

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

  return deepFreeze({
    tick: options.tick ?? 0,
    now,
    player: {
      money: player.money,
      hackingLevel: ns.getHackingLevel(),
      portOpeners: observePortOpeners(ns),
    },
    home,
    servers: discover(ns),
    factions,
    augmentations: singularityAvailable ? observeAugmentations(factions, ns) : [],
    installedAugmentations,
    ownedAugmentations,
    singularityAvailable,
    ...(stocks === undefined ? {} : { stocks }),
  });
}
