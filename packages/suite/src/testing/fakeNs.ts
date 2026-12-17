import { createClock, type Clock } from "./clock.ts";
import { createFileSystem, type HomeFileSystem } from "./fileSystem.ts";
import type { Bn1Fixture } from "./fixtures.ts";
import { calculateExp, calculateHackingExpGain, calculateSkill } from "./gameRules.ts";
import { N } from "./numbers.ts";
import { createStockMarket, type StockMarket } from "./stockMarket.ts";
import type { StockPort } from "../stocks/types.ts";
import {
  GAME_CONSTANTS,
  HASH_UPGRADE_NAMES,
  type HacknetNodeStats,
  type HashUpgradeName,
} from "../hacknet/types.ts";
import { CONTRACT_TYPE_NAMES } from "../contracts/types.ts";
import { createSleeveWorld, type SleeveCounters } from "./sleeveWorld.ts";
import { GAME_CONSTANTS as SLEEVE_GAME_CONSTANTS } from "../sleeves/types.ts";
import { createGangWorld } from "./gangWorld.ts";
import { createCorporationWorld } from "./corporationWorld.ts";
import { createBladeburnerWorld } from "./bladeburnerWorld.ts";
import { bitNodeProfileMultipliers } from "../campaign/profiles.ts";
import { PROGRESSION_GAME_CONSTANTS } from "../progression/gameConstants.ts";

/** Thrown for any NS member the harness does not implement. Never swallowed, never defaulted. */
export class UnmockedNsCall extends Error {
  readonly method: string;
  constructor(method: string) {
    super(`UnmockedNsCall: ns.${method} is not implemented by the fake NS`);
    this.name = "UnmockedNsCall";
    this.method = method;
  }
}

/**
 * v3.0.1 `checkSingularityAccess` failure. Every `ns.singularity.*` call throws
 * it when the save has no Source-File 4; the fresh BN1 fake models that so the
 * suite cannot silently pretend augmentation routing is available.
 */
export class SingularityAccessError extends Error {
  constructor(method: string) {
    super(`singularity.${method}: This singularity function requires Source-File 4 to run.`);
    this.name = "SingularityAccessError";
  }
}

/**
 * v3.0.1 `validBitNodes` (`src/BitNode/Constants.ts`): the game rejects any
 * other `nextBN` in `destroyW0r1dD43m0n` with `Invalid BitNode: <n>.`
 */
const VALID_BIT_NODES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

export interface FakeProcess {
  pid: number;
  filename: string;
  host: string;
  threads: number;
  args: unknown[];
}

export interface CallRecord {
  method: string;
  args: unknown[];
}

/** A real spend, captured with the balance the game reported immediately after. */
export interface PurchaseRecord {
  method: string;
  what: string;
  cost: number;
  balanceAfter: number;
}

export interface FakeNsOptions {
  fixture: Bn1Fixture;
  /** Script args exposed as ns.args (defaults to empty). */
  args?: readonly unknown[];
  clock?: Clock;
  fs?: HomeFileSystem;
  /** RAM cost per script filename. A script missing from this table is an error, not zero. */
  scriptRam?: Record<string, number>;
  /** Called after a script is accepted by exec/run; lets a simulation run the worker. */
  onExec?: (proc: FakeProcess) => void;
}

/** One owned Hacknet node/server, seeded through `mutate.setHacknetNodes`. */
export interface FakeHacknetNodeState {
  level: number;
  ram: number;
  cores: number;
  /** Server mode only (1..15); ignored in node mode. */
  cache?: number;
  /** Server mode only: RAM used by scripts, which lowers hash production. */
  ramUsed?: number;
}

/**
 * A contract seeded on a host. `answer` is the reference answer (from the
 * committed fixture in H4/H5, never from our solvers). `checkAnswer` may
 * override both format validation and correctness; it must throw on a bad
 * format, matching the game's `attempt` contract.
 */
export interface FakeContractSpec {
  host: string;
  file: string;
  type: string;
  data: unknown;
  answer: unknown;
  maxTries?: number;
  reward?: string;
  checkAnswer?: (answer: unknown) => boolean;
}

interface FakeContractState {
  file: string;
  type: string;
  data: unknown;
  answer: unknown;
  maxTries: number;
  reward: string;
  checkAnswer?: (answer: unknown) => boolean;
  tries: number;
}

interface ServerState {
  hostname: string;
  maxMoney: number;
  money: number;
  growth: number;
  minSecurity: number;
  security: number;
  /** v3.0.1 starting security: the `baseDifficulty` used for hacking XP. */
  baseDifficulty: number;
  requiredHackingLevel: number;
  numOpenPortsRequired: number;
  openPorts: Set<string>;
  maxRam: number;
  hackTime: number;
  neighbors: string[];
  hasAdminRights: boolean;
  purchasedByPlayer: boolean;
  /** v3.0.1 `ServerObject.backdoorInstalled`; set by installBackdoor or BitNode finish, cleared on prestige. */
  backdoorInstalled: boolean;
  files: Map<string, string>;
  /** v3.0.1 `BaseServer.contracts`, keyed by filename. */
  contracts: Map<string, FakeContractState>;
}

/** Counters the scenarios assert against: hash API calls, hacknet writes and the sleeve counters. */
export interface FakeCounters extends SleeveCounters {
  /** Calls to any `ns.hacknet` hash API (`numHashes`, `hashCapacity`, `hashCost`, `spendHashes`, `getHashUpgradeLevel`). */
  hashCalls: number;
  /** Calls to any `ns.hacknet` buy/upgrade write (`purchaseNode`, `upgrade*`). */
  writeCalls: number;
}

interface FactionState {
  name: string;
  rep: number;
  favor: number;
  invited: boolean;
  member: boolean;
  augmentations: string[];
  invite?: {
    hackingLevel?: number;
    money?: number;
    installedAugmentations?: number;
  };
}

interface WorkingState {
  faction: string;
  type: string;
  /** The cycle boundary already credited, so no time is double counted. */
  settledAt: number;
}

interface WorkOptions {
  threads?: number;
  additionalMsec?: number;
}

const PORT_OPENERS = {
  brutessh: "BruteSSH.exe",
  ftpcrack: "FTPCrack.exe",
  relaysmtp: "relaySMTP.exe",
  httpworm: "HTTPWorm.exe",
  sqlinject: "SQLInject.exe",
} as const;

const HOME = "home";

/** v3.0.1 `CompanyName` enum (`src/Company/Enums.ts`), the Company Favor targets. */
const COMPANY_NAMES: readonly string[] = [
  "ECorp",
  "MegaCorp",
  "Bachman & Associates",
  "Blade Industries",
  "NWO",
  "Clarke Incorporated",
  "OmniTek Incorporated",
  "Four Sigma",
  "KuaiGong International",
  "Fulcrum Technologies",
  "Storm Technologies",
  "DefComm",
  "Helios Labs",
  "VitaLife",
  "Icarus Microsystems",
  "Universal Energy",
  "Galactic Cybersystems",
  "AeroCorp",
  "Omnia Cybersystems",
  "Solaris Space Systems",
  "DeltaOne",
  "Global Pharmaceuticals",
  "Nova Medical",
  "Central Intelligence Agency",
  "National Security Agency",
  "Watchdog Security",
  "LexoCorp",
  "Rho Construction",
  "Alpha Enterprises",
  "Aevum Police Headquarters",
  "SysCore Securities",
  "CompuTek",
  "NetLink Technologies",
  "Carmichael Security",
  "FoodNStuff",
  "Joe's Guns",
  "Omega Software",
  "Noodle Bar",
];

function createMethods(options: FakeNsOptions, calls: CallRecord[]) {
  const { fixture } = options;
  const clock = options.clock ?? createClock();
  const fs = options.fs ?? createFileSystem();
  const scriptRam = options.scriptRam ?? {};

  const startMoney = fixture.player.money;
  const startHacking = fixture.player.hacking;
  const player = {
    money: startMoney,
    hacking: startHacking,
    numPeopleKilled: fixture.player.numPeopleKilled ?? N.zero,
    expHacking: calculateExp(startHacking, fixture.player.multipliers["hacking"] ?? N.one),
    multipliers: { ...fixture.player.multipliers },
  };

  /*
   * The stock market shares the player's wallet, exactly like the game: a
   * trade moves `getPlayer().money`. The fixture supplies the market series
   * and its capability gates (BN8/SF8 shorts and order book). BN1 fixtures
   * attach a no-access market, so stocks stay a clean no-op there.
   */
  const stock = createStockMarket(fixture.stock, {
    wallet: {
      money: () => player.money,
      lose: (amount) => {
        player.money -= amount;
      },
      gain: (amount) => {
        player.money += amount;
      },
    },
  });

  const servers = new Map<string, ServerState>();
  const addServer = (
    s: Omit<ServerState, "files" | "openPorts" | "backdoorInstalled" | "contracts">,
  ): void => {
    servers.set(s.hostname, {
      ...s,
      openPorts: new Set(),
      backdoorInstalled: false,
      files: new Map(),
      contracts: new Map(),
    });
  };
  addServer({
    hostname: HOME,
    maxMoney: N.zero,
    money: N.zero,
    growth: N.zero,
    minSecurity: N.one,
    security: N.one,
    baseDifficulty: N.one,
    requiredHackingLevel: N.one,
    numOpenPortsRequired: N.zero,
    maxRam: fixture.home.maxRam,
    hackTime: N.zero,
    neighbors: [...fixture.home.neighbors],
    hasAdminRights: true,
    purchasedByPlayer: false,
  });
  for (const s of fixture.servers) {
    addServer({
      ...s,
      baseDifficulty: s.baseSecurity,
      neighbors: [...s.neighbors],
      hasAdminRights: false,
      purchasedByPlayer: false,
    });
  }

  const procs: FakeProcess[] = [];
  let nextPid = N.pidStart;
  const logs: string[] = [];
  const printLogs: string[] = [];
  const tprintLogs: string[] = [];
  const logLine = (channel: "print" | "tprint", line: string): void => {
    logs.push(line);
    (channel === "print" ? printLogs : tprintLogs).push(line);
    if (logs.length > N.maxLogLines) {
      logs.splice(N.zero, logs.length - N.maxLogLines);
    }
    if (printLogs.length > N.maxLogLines) {
      printLogs.splice(N.zero, printLogs.length - N.maxLogLines);
    }
    if (tprintLogs.length > N.maxLogLines) {
      tprintLogs.splice(N.zero, tprintLogs.length - N.maxLogLines);
    }
  };
  const purchasedAugs: string[] = [];
  const installedAugs: string[] = [];
  const factionState = new Map<string, FactionState>(
    fixture.factions.map((f) => [f.name, { ...f, member: false }]),
  );
  let working: WorkingState | undefined;
  let crimeWork: { crimeType: string; startedAt: number } | undefined;
  let torOwned = false;
  let bitNodeFinished = false;
  /** v3.0.1 `Player.getCurrentServer()`: the terminal's connected server. */
  let currentServer = HOME;
  const purchases: PurchaseRecord[] = [];

  const assertSingularityAccess = (method: string): void => {
    if (fixture.sourceFile4 !== true && resetInfo().currentNode !== N.four) {
      throw new SingularityAccessError(method);
    }
  };

  /**
   * v3.0.1 grants the invitation as soon as the player meets the faction's
   * condition. The mock evaluates the fixture gate every observation; the
   * suite only ever sees the resulting invitation list.
   */
  const refreshInvites = (): void => {
    for (const state of factionState.values()) {
      if (state.invited || state.invite === undefined) {
        continue;
      }
      const gate = state.invite;
      if (gate.hackingLevel !== undefined && player.hacking < gate.hackingLevel) {
        continue;
      }
      if (gate.money !== undefined && player.money < gate.money) {
        continue;
      }
      if (
        gate.installedAugmentations !== undefined &&
        new Set(installedAugs).size < gate.installedAugmentations
      ) {
        continue;
      }
      state.invited = true;
    }
  };

  const gainHackingExp = (amount: number): void => {
    player.expHacking += amount;
    player.hacking = calculateSkill(player.expHacking, player.multipliers["hacking"] ?? N.one);
    refreshInvites();
  };

  const recordPurchase = (method: string, what: string, cost: number): void => {
    purchases.push({ method, what, cost, balanceAfter: player.money });
  };

  const server = (host: string): ServerState => {
    const found = servers.get(host);
    if (!found) {
      throw new Error(`No such server: ${host}`);
    }
    return found;
  };
  const faction = (name: string) => {
    const found = factionState.get(name);
    if (!found) {
      throw new Error(`No such faction: ${name}`);
    }
    return found;
  };
  const augmentation = (name: string) => {
    const found = fixture.augmentations.find((a) => a.name === name);
    if (!found) {
      throw new Error(`No such augmentation: ${name}`);
    }
    return found;
  };
  const delay = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      clock.schedule(ms, resolve);
    });
  const homeRamUpgradeCost = (maxRam: number): number =>
    maxRam * N.homeRamCostPerGb * Math.pow(N.homeRamCostGrowth, Math.log2(maxRam));
  const usedRam = (host: string): number =>
    procs
      .filter((p) => p.host === host)
      .reduce((sum, p) => sum + ramOf(p.filename, host) * p.threads, N.zero);
  const ramOf = (script: string, host: string): number => {
    if (!Object.hasOwn(scriptRam, script)) {
      throw new Error(`Harness has no RAM cost for script ${script} (host ${host})`);
    }
    return scriptRam[script] as number;
  };
  const readFile = (host: string, path: string): string | undefined =>
    host === HOME ? (fs.exists(path) ? fs.read(path) : undefined) : server(host).files.get(path);
  const hasFile = (host: string, path: string): boolean => readFile(host, path) !== undefined;

  /*
   * Hacknet (v3.0.1). Node mode is the default (`maxNumNodes()` is Infinity).
   * Server mode is selected explicitly through `mutate.setHacknetMode`; it makes
   * `maxNumNodes()` 20 and enables the hash APIs. Limits and formulas come from
   * the cited GAME_CONSTANTS table, so the fake cannot drift silently.
   */
  const counters: FakeCounters = {
    hashCalls: N.zero,
    writeCalls: N.zero,
    sleeveCalls: N.zero,
    sleeveWrites: N.zero,
    sleevePurchases: N.zero,
    factionWorkThrows: N.zero,
  };

  /*
   * The sleeve world (spec § 13): `ns.sleeve`, two `ns.bladeburner` and two
   * `ns.gang` members, and `getResetInfo`. It shares the player's wallet and
   * purchase log, and sees the factions joined through the singularity API.
   */
  const sleeveWorld = createSleeveWorld(fixture.sleeveWorld, {
    now: () => clock.now(),
    money: () => player.money,
    lose: (amount) => {
      player.money -= amount;
    },
    gain: (amount) => {
      player.money += amount;
    },
    singularityMembers: () => [...factionState.values()].filter((f) => f.member).map((f) => f.name),
    singularityFactions: () => [...factionState.keys()],
    recordPurchase: (method, what, cost) => {
      recordPurchase(method, what, cost);
    },
    counters,
  });
  const gangWorld = createGangWorld(
    fixture.gangWorld,
    fixture.gangWorld !== undefined
      ? (fixture.gangWorld.faction ?? null)
      : (fixture.sleeveWorld?.gangFaction ?? null),
    {
      now: () => clock.now(),
      money: () => player.money,
      lose: (amount) => {
        player.money -= amount;
      },
      gain: (amount) => {
        player.money += amount;
      },
      recordPurchase: (method, what, cost) => {
        recordPurchase(method, what, cost);
      },
    },
  );
  const corporationWorld = createCorporationWorld(fixture.corporationWorld, {
    now: () => clock.now(),
    money: () => player.money,
    lose: (amount) => {
      player.money -= amount;
    },
    gain: (amount) => {
      player.money += amount;
    },
    recordPurchase: (method, what, cost) => {
      recordPurchase(method, what, cost);
    },
    getResetInfo: () => sleeveWorld.getResetInfo(),
  });
  const resetInfo = () => {
    const base = sleeveWorld.getResetInfo();
    const ownedSF = new Map(base.ownedSF);
    if (fixture.sourceFile4 === true) {
      ownedSF.set(4, N.one);
    }
    return {
      ...base,
      ownedSF,
      ownedAugs: new Map<string, number>(installedAugs.map((name) => [name, N.one])),
    };
  };
  const currentBitNodeLevel = (): number => {
    const reset = resetInfo();
    return (reset.ownedSF.get(reset.currentNode) ?? N.zero) + N.one;
  };
  /** v3.0.1 `getCloudServerLimit()`: round(ServerConstants.CloudServerLimit * CloudServerLimit mult). */
  const cloudServerLimit = (): number => {
    const reset = resetInfo();
    const multiplier = bitNodeProfileMultipliers(
      reset.currentNode,
      currentBitNodeLevel(),
    ).CloudServerLimit;
    return Math.round(N.maxPurchasedServers * multiplier);
  };
  /** v3.0.1 `getFavorToDonate()`: BaseFavorToDonate * FavorToDonateToFaction. */
  const favorToDonate = (): number => {
    const reset = resetInfo();
    const multiplier = bitNodeProfileMultipliers(
      reset.currentNode,
      currentBitNodeLevel(),
    ).FavorToDonateToFaction;
    return Math.floor(PROGRESSION_GAME_CONSTANTS.baseFavorToDonate * multiplier);
  };
  const bladeburnerWorld = createBladeburnerWorld(
    {
      ...(fixture.sleeveWorld?.inBladeburner === undefined
        ? {}
        : { inBladeburner: fixture.sleeveWorld.inBladeburner }),
      ...(fixture.sleeveWorld?.contractCounts === undefined
        ? {}
        : { contractCounts: fixture.sleeveWorld.contractCounts }),
      ...(fixture.bladeburnerWorld ?? {}),
    },
    {
      getResetInfo: () => resetInfo(),
      mult: (name) => player.multipliers[name] ?? N.one,
      now: () => clock.now(),
      getMoney: () => player.money,
      loseMoney: (amount) => {
        player.money -= amount;
      },
    },
  );
  let hacknetMode: "nodes" | "servers" = "nodes";
  const hacknetNodes: FakeHacknetNodeState[] = [];
  let hashes = N.zero;
  /** Scenario overlay: the game derives capacity from servers, but a test may pin it. */
  let hashCapacityOverride: number | undefined;
  const hashUpgradeLevels: Partial<Record<HashUpgradeName, number>> = {};
  const hashSpends: { upgrade: HashUpgradeName; target?: string; count: number }[] = [];
  const hacknetWrites: { method: string; node: number; cost: number; balanceAfter: number }[] = [];
  /**
   * Scenario overlay (decomposition `liveCostInflation`): after the first
   * successful buy of a kind, every later live cost of that kind — read and
   * charged alike — is multiplied by this factor, forcing projection drift.
   */
  let liveCostInflation = N.one;
  const inflatedKinds = new Set<string>();
  const inflation = (kind: string): number => (inflatedKinds.has(kind) ? liveCostInflation : N.one);

  const hacknetMoneyMult = (): number => player.multipliers["hacknet_node_money"] ?? N.one;
  const hacknetCostMult = (name: string): number => player.multipliers[name] ?? N.one;

  const nodeMoneyGain = (level: number, ram: number, cores: number): number => {
    const production = GAME_CONSTANTS.nodeProduction;
    return (
      level *
      GAME_CONSTANTS.node.moneyGainPerLevel *
      Math.pow(production.ramGainBase, ram - N.one) *
      ((cores + production.coreOffset) / production.coreDivisor) *
      hacknetMoneyMult()
    );
  };
  const serverHashGain = (
    level: number,
    ramUsed: number,
    maxRam: number,
    cores: number,
  ): number => {
    const production = GAME_CONSTANTS.serverProduction;
    return (
      GAME_CONSTANTS.server.hashesPerLevel *
      level *
      Math.pow(production.ramGainBase, Math.log2(maxRam)) *
      (N.one + (cores - N.one) / production.coreDivisor) *
      (N.one - ramUsed / maxRam) *
      hacknetMoneyMult()
    );
  };

  const nodeLevelUpgradeCost = (startLevel: number, extraLevels = N.one): number => {
    const levels = Math.round(extraLevels);
    if (levels < N.one) {
      return N.zero;
    }
    const constants = GAME_CONSTANTS.node;
    if (startLevel + levels > constants.maxLevel) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    let currLevel = startLevel - N.one;
    for (let i = N.zero; i < levels; i += N.one) {
      total += Math.pow(constants.upgradeLevelMult, currLevel);
      currLevel += N.one;
    }
    return constants.levelBaseCost * total * hacknetCostMult("hacknet_node_level_cost");
  };
  const nodeRamUpgradeCost = (startRam: number, extraLevels = N.one): number => {
    const levels = Math.round(extraLevels);
    if (levels < N.one) {
      return N.zero;
    }
    const constants = GAME_CONSTANTS.node;
    if (startRam * Math.pow(N.two, levels) > constants.maxRam) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    let numUpgrades = Math.round(Math.log2(startRam));
    let currentRam = startRam;
    for (let i = N.zero; i < levels; i += N.one) {
      total += currentRam * constants.ramBaseCost * Math.pow(constants.upgradeRamMult, numUpgrades);
      currentRam *= N.two;
      numUpgrades += N.one;
    }
    return total * hacknetCostMult("hacknet_node_ram_cost");
  };
  const nodeCoreUpgradeCost = (startCores: number, extraLevels = N.one): number => {
    const levels = Math.round(extraLevels);
    if (levels < N.one) {
      return N.zero;
    }
    const constants = GAME_CONSTANTS.node;
    if (startCores + levels > constants.maxCores) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    for (let i = N.zero; i < levels; i += N.one) {
      total += constants.coreBaseCost * Math.pow(constants.upgradeCoreMult, startCores - N.one + i);
    }
    return total * hacknetCostMult("hacknet_node_core_cost");
  };

  const serverLevelUpgradeCost = (startLevel: number, extraLevels = N.one): number => {
    const levels = Math.round(extraLevels);
    if (levels < N.one) {
      return N.zero;
    }
    const constants = GAME_CONSTANTS.server;
    if (startLevel + levels > constants.maxLevel) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    let currLevel = startLevel;
    for (let i = N.zero; i < levels; i += N.one) {
      total += Math.pow(constants.upgradeLevelMult, currLevel);
      currLevel += N.one;
    }
    return (
      constants.levelBaseFactor *
      constants.baseCost *
      total *
      hacknetCostMult("hacknet_node_level_cost")
    );
  };
  const serverRamUpgradeCost = (startRam: number, extraLevels = N.one): number => {
    const levels = Math.round(extraLevels);
    if (levels < N.one) {
      return N.zero;
    }
    const constants = GAME_CONSTANTS.server;
    if (startRam * Math.pow(N.two, levels) > constants.maxRam) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    let numUpgrades = Math.round(Math.log2(startRam));
    let currentRam = startRam;
    for (let i = N.zero; i < levels; i += N.one) {
      total += currentRam * constants.ramBaseCost * Math.pow(constants.upgradeRamMult, numUpgrades);
      currentRam *= N.two;
      numUpgrades += N.one;
    }
    return total * hacknetCostMult("hacknet_node_ram_cost");
  };
  const serverCoreUpgradeCost = (startCores: number, extraLevels = N.one): number => {
    const levels = Math.round(extraLevels);
    if (levels < N.one) {
      return N.zero;
    }
    const constants = GAME_CONSTANTS.server;
    if (startCores + levels > constants.maxCores) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    for (let i = N.zero; i < levels; i += N.one) {
      total += Math.pow(constants.upgradeCoreMult, startCores - N.one + i);
    }
    return total * constants.coreBaseCost * hacknetCostMult("hacknet_node_core_cost");
  };
  const serverCacheUpgradeCost = (startCache: number, extraLevels = N.one): number => {
    const levels = Math.round(extraLevels);
    if (levels < N.one) {
      return N.zero;
    }
    const constants = GAME_CONSTANTS.server;
    if (startCache + levels > constants.maxCache) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    for (let i = N.zero; i < levels; i += N.one) {
      total += Math.pow(constants.upgradeCacheMult, startCache - N.one + i);
    }
    return total * constants.cacheBaseCost;
  };

  const nodePurchaseCost = (): number => {
    if (hacknetMode === "servers") {
      const count = hacknetNodes.length + N.one;
      const constants = GAME_CONSTANTS.server;
      if (count - N.one >= constants.maxServers) {
        return Number.POSITIVE_INFINITY;
      }
      return (
        constants.baseCost *
        Math.pow(constants.purchaseMult, count - N.one) *
        hacknetCostMult("hacknet_node_purchase_cost")
      );
    }
    const count = hacknetNodes.length + N.one;
    const constants = GAME_CONSTANTS.node;
    return (
      constants.baseCost *
      Math.pow(constants.purchaseNextMult, count - N.one) *
      hacknetCostMult("hacknet_node_purchase_cost")
    );
  };

  const getHacknetNode = (index: number): FakeHacknetNodeState => {
    const node = hacknetNodes[index];
    if (node === undefined) {
      throw new Error(`Index specified for Hacknet Node is out-of-bounds: ${index}`);
    }
    return node;
  };

  const hacknetHashCapacity = (): number => {
    if (hacknetMode !== "servers") {
      return N.zero;
    }
    if (hashCapacityOverride !== undefined) {
      return hashCapacityOverride;
    }
    const constants = GAME_CONSTANTS.hashCapacity;
    return hacknetNodes.reduce(
      (total, node) =>
        total + constants.base * Math.pow(constants.cacheFactor, node.cache ?? N.one),
      N.zero,
    );
  };

  const hashUpgradeCost = (upgrade: HashUpgradeName, count = N.one): number => {
    counters.hashCalls += N.one;
    // v3.0.1 validates the enum member before the node-mode Infinity return.
    const meta = GAME_CONSTANTS.hashUpgrades[upgrade];
    if (meta === undefined) {
      throw new Error(`Invalid Hash Upgrade: ${String(upgrade)}`);
    }
    if (hacknetMode !== "servers") {
      return Number.POSITIVE_INFINITY;
    }
    const level = hashUpgradeLevels[upgrade] ?? N.zero;
    if ("cost" in meta) {
      return meta.cost * count;
    }
    return (
      meta.costPerLevel *
      GAME_CONSTANTS.hashCost.collapsedSumFactor *
      count *
      (count + N.two * level + N.one)
    );
  };

  /**
   * `HacknetHelpers.tsx` → applyEffectOfHashUpgrade failure cases. The fake
   * player has no corporation and no Bladeburner membership.
   */
  const hashEffectFailure = (upgrade: HashUpgradeName, target: string): string | undefined => {
    switch (upgrade) {
      case "Sell for Corporation Funds":
      case "Exchange for Corporation Research":
        return "You have not created a corporation.";
      case "Exchange for Bladeburner Rank":
      case "Exchange for Bladeburner SP":
        return bladeburnerWorld.inspect().inBladeburner
          ? undefined
          : "You have not joined Bladeburner.";
      case "Reduce Minimum Security":
      case "Increase Maximum Money": {
        const host = servers.get(target);
        if (host === undefined) {
          return `'${target}' is not a server.`;
        }
        return host.hostname === HOME || host.purchasedByPlayer
          ? `'${target}' is not a valid target.`
          : undefined;
      }
      case "Company Favor":
        return COMPANY_NAMES.includes(target) ? undefined : `'${target}' is not a company.`;
      default:
        return undefined;
    }
  };

  const storeHashes = (amount: number): number => {
    hashes += amount;
    const capacity = hacknetHashCapacity();
    const wasted = Math.max(N.zero, hashes - capacity);
    hashes = Math.min(hashes, capacity);
    return wasted;
  };

  /*
   * Coding contracts (v3.0.1). The fake models the real gates: a bad answer
   * *format* throws before a try is consumed, a wrong answer returns "" and
   * increments tries, and reaching `maxTries` removes the file.
   */
  /**
   * Create a reachable synthetic server (linked from home) when a scenario
   * seeds a contract on a host the BN1 fixture does not carry, e.g. `cloud-0`.
   * An existing server is left untouched.
   */
  const ensureServer = (host: string): void => {
    if (servers.has(host)) {
      return;
    }
    addServer({
      hostname: host,
      maxMoney: N.zero,
      money: N.zero,
      growth: N.one,
      minSecurity: N.one,
      security: N.one,
      baseDifficulty: N.one,
      requiredHackingLevel: N.one,
      numOpenPortsRequired: N.zero,
      maxRam: N.zero,
      hackTime: N.zero,
      neighbors: [HOME],
      hasAdminRights: false,
      purchasedByPlayer: false,
    });
    server(HOME).neighbors.push(host);
  };

  const contractOn = (host: string, file: string): FakeContractState => {
    const found = server(host).contracts.get(file);
    if (found === undefined) {
      throw new Error(`Cannot find contract '${file}' on server '${host}'`);
    }
    return found;
  };

  const sameAnswer = (actual: unknown, expected: unknown): boolean => {
    if (typeof actual === "bigint" || typeof expected === "bigint") {
      return String(actual) === String(expected);
    }
    return JSON.stringify(actual) === JSON.stringify(expected);
  };

  const checkAnswerFormat = (contract: FakeContractState, answer: unknown): void => {
    if (contract.checkAnswer !== undefined) {
      return;
    }
    const expected = contract.answer;
    const formatMismatch =
      (typeof expected === "number" && typeof answer !== "number") ||
      (typeof expected === "string" && typeof answer !== "string") ||
      (Array.isArray(expected) && !Array.isArray(answer)) ||
      (expected !== null &&
        typeof expected === "object" &&
        !Array.isArray(expected) &&
        (answer === null || typeof answer !== "object" || Array.isArray(answer)));
    if (formatMismatch) {
      throw new Error(
        `The answer is not in the right format for contract '${contract.type}'. Got: ${String(answer)}`,
      );
    }
  };

  const contractRewardFor = (contract: FakeContractState): string => contract.reward;

  const hackPercent = (host: string): number => {
    const s = server(host);
    const skillShare = (player.hacking - (s.requiredHackingLevel - N.one)) / player.hacking;
    const share = (((N.hundred - s.security) / N.hundred) * skillShare) / N.hackBalanceFactor;
    return Math.max(N.zero, share * player.multipliers["hackingMoney"]!);
  };
  const growRate = (host: string): number =>
    Math.min(N.growRateCap, N.one + (N.growBaseRate - N.one) / server(host).security);
  const growExponent = (host: string): number =>
    (server(host).growth / N.hundred) * player.multipliers["hackingGrow"]!;
  const hackTime = (host: string): number => {
    const s = server(host);
    const difficulty = s.requiredHackingLevel * s.security;
    const skillFactor =
      (N.hackTimeDiffFactor * difficulty + N.hackTimeBaseDiff) /
      (player.hacking + N.hackTimeBaseSkill);
    const seconds = (N.hackTimeMultiplier * skillFactor) / player.multipliers["hackingSpeed"]!;
    return seconds * N.msPerSecond;
  };
  const hasRedPill = (): boolean => installedAugs.includes("The Red Pill");
  // v3.0.1 helpers.getServer rejects a server with serversOnNetwork.length === 0
  // (`Invalid host: '...'`) until The Red Pill links w0r1d_d43m0n into the network.
  const reachable = (host: string): ServerState => {
    if (host === "w0r1d_d43m0n" && !hasRedPill()) {
      throw new Error(`Invalid host: '${host}'`);
    }
    return server(host);
  };
  const assertHackable = (host: string): ServerState => {
    const s = reachable(host);
    if (!s.hasAdminRights) {
      throw new Error(`No root access on ${host}`);
    }
    if (player.hacking < s.requiredHackingLevel) {
      throw new Error(`Hacking level too low for ${host}`);
    }
    return s;
  };

  /**
   * Credit faction work up to the clock's current time. v3.0.1 awards
   * `hacking / 975` reputation per 200 ms work cycle (src/Faction/FactionWork),
   * i.e. `hacking / 195` per second. Reputation is accrued lazily on every
   * observation so no timer storm is needed while the clock leaps by a tick.
   */
  const settleWork = (): void => {
    if (!working) {
      return;
    }
    const now = clock.now();
    const elapsed = now - working.settledAt;
    const cycles = Math.floor(elapsed / N.workCycleMs);
    if (cycles <= 0) {
      return;
    }
    const gain = (player.hacking / N.workRepCycleDivisor) * cycles;
    faction(working.faction).rep += gain * (player.multipliers["repGain"] ?? N.one);
    working.settledAt += cycles * N.workCycleMs;
  };

  const stopWork = (): void => {
    settleWork();
    working = undefined;
  };

  const crimeConstant = (
    name: string,
  ): { readonly name: string; readonly timeMs: number; readonly kills: number } => {
    const crime = (
      SLEEVE_GAME_CONSTANTS.crimes as readonly {
        readonly name: string;
        readonly timeMs: number;
        readonly kills: number;
      }[]
    ).find((candidate) => candidate.name === name);
    if (crime === undefined) {
      throw new Error(`Invalid crime: '${name}'`);
    }
    return crime;
  };

  /**
   * Credit completed player crime attempts up to the clock's current time.
   * The fake treats every attempt as successful; only the duration and kill
   * count from the shared crime table matter for the Homicide objective.
   */
  const settleCrime = (): void => {
    if (crimeWork === undefined) {
      return;
    }
    const crime = crimeConstant(crimeWork.crimeType);
    const completions = Math.floor((clock.now() - crimeWork.startedAt) / crime.timeMs);
    if (completions <= 0) {
      return;
    }
    player.numPeopleKilled += crime.kills * completions;
    crimeWork.startedAt += completions * crime.timeMs;
  };

  const stopCrime = (): void => {
    settleCrime();
    crimeWork = undefined;
  };

  const launch = (
    script: string,
    host: string,
    threadsArg: number | { threads?: number } | undefined,
    args: unknown[],
  ): number => {
    const threads = typeof threadsArg === "number" ? threadsArg : (threadsArg?.threads ?? N.one);
    const target = server(host);
    if (!hasFile(host, script) || threads < N.one) {
      return N.zero;
    }
    if (usedRam(host) + ramOf(script, host) * threads > target.maxRam) {
      return N.zero;
    }
    const proc: FakeProcess = { pid: nextPid++, filename: script, host, threads, args };
    procs.push(proc);
    options.onExec?.(proc);
    return proc.pid;
  };

  const openPort = (program: string, host: string): boolean => {
    // Programs are files on home in v3.0.1; the fake models them there so
    // `fileExists` and observe.ts see exactly what the game would report.
    if (!hasFile(HOME, program)) {
      return false;
    }
    reachable(host).openPorts.add(program);
    return true;
  };

  const workerThreads = (opts?: WorkOptions): number => opts?.threads ?? N.one;
  const extra = (opts?: WorkOptions): number => opts?.additionalMsec ?? N.zero;

  const methods = {
    // --- topology and server queries ---
    // v3.0.1 initializes w0r1d_d43m0n with no network links; only installing
    // The Red Pill connects it to the network (Prestige.ts:175-181,
    // ServerHelpers.ts:312-315). Hide it from scan until then.
    scan: (host: string = HOME): string[] => {
      const neighbors = reachable(host).neighbors;
      if (hasRedPill()) {
        return [...neighbors];
      }
      return neighbors.filter((neighbor) => neighbor !== "w0r1d_d43m0n");
    },
    // v3.0.1 NetscriptFunctions.ls: contracts + files, sorted; the filter is
    // matched as ("/" + filename).includes(substring).
    ls: (host: string = HOME, filter: string = ""): string[] => {
      const target = server(host);
      const files = host === HOME ? [...fs.list()] : [...target.files.keys()];
      const all = [...new Set([...files, ...target.contracts.keys()])].sort();
      if (!filter) {
        return all;
      }
      return all.filter((filename) => `/${filename}`.includes(filter));
    },
    getServer: (host: string = HOME) => {
      const s = reachable(host);
      return {
        hostname: s.hostname,
        hasAdminRights: s.hasAdminRights,
        purchasedByPlayer: s.purchasedByPlayer,
        moneyAvailable: s.money,
        moneyMax: s.maxMoney,
        hackDifficulty: s.security,
        minDifficulty: s.minSecurity,
        requiredHackingSkill: s.requiredHackingLevel,
        numOpenPortsRequired: s.numOpenPortsRequired,
        openPortCount: s.openPorts.size,
        maxRam: s.maxRam,
        ramUsed: usedRam(host),
        cpuCores: host === HOME ? fixture.home.cpuCores : N.one,
        backdoorInstalled: s.backdoorInstalled,
      };
    },
    getServerMoneyAvailable: (host: string): number => reachable(host).money,
    getServerMaxMoney: (host: string): number => reachable(host).maxMoney,
    getServerSecurityLevel: (host: string): number => reachable(host).security,
    getServerMinSecurityLevel: (host: string): number => reachable(host).minSecurity,
    getServerRequiredHackingLevel: (host: string): number => reachable(host).requiredHackingLevel,
    getServerNumPortsRequired: (host: string): number => reachable(host).numOpenPortsRequired,
    getServerGrowth: (host: string): number => reachable(host).growth,
    hasRootAccess: (host: string): boolean => reachable(host).hasAdminRights,
    getServerMaxRam: (host: string): number => reachable(host).maxRam,
    getServerUsedRam: (host: string): number => {
      reachable(host);
      return usedRam(host);
    },
    getHackingLevel: (): number => player.hacking,
    getPlayer: () => {
      settleCrime();
      return {
        money: player.money,
        skills: { hacking: player.hacking },
        hacking: player.hacking,
        numPeopleKilled: player.numPeopleKilled,
        exp: { hacking: player.expHacking },
        mults: { ...player.multipliers },
        factions: sleeveWorld.memberFactions(),
        karma: sleeveWorld.karma(),
        hp: bladeburnerWorld.getHp(),
      };
    },
    /** v3.0.1 `ns.getResetInfo()` (1 GB): BitNode, reset timestamps and active SF levels. */
    getResetInfo: () => resetInfo(),
    /** v3.0.1 `ns.getFavorToDonate()`: favor required to unlock faction donations. */
    getFavorToDonate: (): number => favorToDonate(),
    /** v3.0.1 `ns.getBitNodeMultipliers()` (4 GB; Source-File 5 or BitNode 5). */
    getBitNodeMultipliers: (n?: number, lvl?: number): Record<string, number> => {
      const reset = resetInfo();
      if (reset.currentNode !== 5 && (reset.ownedSF.get(5) ?? N.zero) <= N.zero) {
        throw new Error("Requires Source-File 5 to run.");
      }
      const node = n ?? reset.currentNode;
      const level = lvl ?? ((reset.ownedSF.get(reset.currentNode) ?? N.zero) + N.one);
      return { ...bitNodeProfileMultipliers(node, level) };
    },

    // --- rooting ---
    nuke: (host: string): boolean => {
      const s = reachable(host);
      if (s.hasAdminRights) {
        return true;
      }
      if (s.openPorts.size < s.numOpenPortsRequired) {
        return false;
      }
      s.hasAdminRights = true;
      return true;
    },
    brutessh: (host: string): boolean => openPort(PORT_OPENERS.brutessh, host),
    ftpcrack: (host: string): boolean => openPort(PORT_OPENERS.ftpcrack, host),
    relaysmtp: (host: string): boolean => openPort(PORT_OPENERS.relaysmtp, host),
    httpworm: (host: string): boolean => openPort(PORT_OPENERS.httpworm, host),
    sqlinject: (host: string): boolean => openPort(PORT_OPENERS.sqlinject, host),

    // --- scripts and processes ---
    scp: (files: string | string[], destination: string, source: string = HOME): boolean => {
      const list = typeof files === "string" ? [files] : files;
      const dest = servers.get(destination);
      if (!dest || !servers.has(source)) {
        return false;
      }
      let noFailures = true;
      for (const path of list) {
        const content = readFile(source, path);
        if (content === undefined) {
          noFailures = false;
          continue;
        }
        if (destination === HOME) {
          fs.seed(path, content);
        } else {
          dest.files.set(path, content);
        }
      }
      return noFailures;
    },
    exec: (
      script: string,
      host: string,
      threads?: number | { threads?: number },
      ...args: unknown[]
    ): number => launch(script, host, threads, args),
    run: (script: string, threads?: number | { threads?: number }, ...args: unknown[]): number =>
      launch(script, HOME, threads, args),
    ps: (host: string = HOME) =>
      procs
        .filter((p) => p.host === host)
        .map((p) => ({ pid: p.pid, filename: p.filename, threads: p.threads, args: [...p.args] })),
    kill: (pid: number): boolean => {
      const index = procs.findIndex((p) => p.pid === pid);
      if (index < N.zero) {
        return false;
      }
      procs.splice(index, N.one);
      return true;
    },
    getScriptRam: (script: string, host: string = HOME): number => ramOf(script, host),

    // --- purchased servers ---
    getPurchasedServerCost: (ram: number): number => ram * N.purchasedServerCostPerGb,
    purchaseServer: (hostname: string, ram: number): string => {
      const cost = ram * N.purchasedServerCostPerGb;
      const owned = [...servers.values()].filter((s) => s.purchasedByPlayer).length;
      if (
        owned >= cloudServerLimit() ||
        !Number.isInteger(Math.log2(ram)) ||
        cost > player.money
      ) {
        return "";
      }
      // v3.0.1 safelyCreateUniqueServer auto-suffixes an occupied hostname.
      let resolved = hostname;
      if (servers.has(resolved)) {
        if (resolved.slice(-2) !== "-0") {
          resolved = `${resolved}-0`;
        }
        for (let i = 0; i < 200; i += 1) {
          resolved = resolved.replace(/-[0-9]+$/, `-${i}`);
          if (!servers.has(resolved)) {
            break;
          }
        }
      }
      player.money -= cost;
      addServer({
        hostname: resolved,
        maxMoney: N.zero,
        money: N.zero,
        growth: N.zero,
        minSecurity: N.one,
        security: N.one,
        baseDifficulty: N.one,
        requiredHackingLevel: N.one,
        numOpenPortsRequired: N.zero,
        maxRam: ram,
        hackTime: N.zero,
        neighbors: [HOME],
        hasAdminRights: true,
        purchasedByPlayer: true,
      });
      server(HOME).neighbors.push(resolved);
      recordPurchase("cloud.purchaseServer", resolved, cost);
      return resolved;
    },
    getPurchasedServers: (): string[] =>
      [...servers.values()].filter((s) => s.purchasedByPlayer).map((s) => s.hostname),
    deleteServer: (hostname: string): boolean => {
      const s = servers.get(hostname);
      if (
        hostname === HOME ||
        !s?.purchasedByPlayer ||
        procs.some((p) => p.host === hostname)
      ) {
        return false;
      }
      servers.delete(hostname);
      const home = server(HOME);
      home.neighbors = home.neighbors.filter((n) => n !== hostname);
      return true;
    },

    // --- hacking actions ---
    hack: async (host: string, opts?: WorkOptions): Promise<number> => {
      assertHackable(host);
      await delay(hackTime(host) + extra(opts));
      const s = server(host);
      const threads = workerThreads(opts);
      const stolen = Math.min(s.money, s.money * hackPercent(host) * threads);
      s.money -= stolen;
      player.money += stolen;
      s.security += N.hackSecurityPerThread * threads;
      gainHackingExp(
        calculateHackingExpGain(s.baseDifficulty, player.multipliers["hackingExp"] ?? N.one) *
          threads,
      );
      return stolen;
    },
    grow: async (host: string, opts?: WorkOptions): Promise<number> => {
      assertHackable(host);
      await delay(hackTime(host) * N.growTimeFactor + extra(opts));
      const s = server(host);
      const before = s.money;
      const threads = workerThreads(opts);
      s.money = Math.min(
        s.maxMoney,
        (before + threads) * growRate(host) ** (threads * growExponent(host)),
      );
      s.security += N.growSecurityPerThread * threads;
      gainHackingExp(
        calculateHackingExpGain(s.baseDifficulty, player.multipliers["hackingExp"] ?? N.one) *
          threads,
      );
      return s.money / Math.max(before, N.one);
    },
    weaken: async (host: string, opts?: WorkOptions): Promise<number> => {
      assertHackable(host);
      await delay(hackTime(host) * N.weakenTimeFactor + extra(opts));
      const s = server(host);
      const threads = workerThreads(opts);
      const reduced = Math.min(s.security - s.minSecurity, N.weakenPerThread * threads);
      s.security -= reduced;
      gainHackingExp(
        calculateHackingExpGain(s.baseDifficulty, player.multipliers["hackingExp"] ?? N.one) *
          threads,
      );
      return reduced;
    },
    getHackTime: (host: string): number => hackTime(host),
    getGrowTime: (host: string): number => hackTime(host) * N.growTimeFactor,
    getWeakenTime: (host: string): number => hackTime(host) * N.weakenTimeFactor,
    hackAnalyze: (host: string): number => hackPercent(host),
    hackAnalyzeSecurity: (threads: number): number => N.hackSecurityPerThread * threads,
    growthAnalyze: (host: string, multiplier: number): number => {
      if (!Number.isFinite(multiplier) || multiplier < N.one) {
        throw new Error(
          `Invalid argument: multiplier must be finite and >= 1, is ${String(multiplier)}.`,
        );
      }
      const s = server(host);
      if (!s.growth) {
        return Number.POSITIVE_INFINITY;
      }
      return Math.log(multiplier) / (Math.log(growRate(host)) * growExponent(host));
    },
    growthAnalyzeSecurity: (threads: number): number => N.growSecurityPerThread * threads,
    weakenAnalyze: (threads: number): number => N.weakenPerThread * threads,

    // --- files (home only) ---
    read: (path: string): string => fs.read(path),
    write: (path: string, data: string, mode?: "w" | "a"): void => {
      fs.write(path, data, mode);
    },
    rm: (path: string): boolean => fs.rm(path),
    fileExists: (path: string, host: string = HOME): boolean => hasFile(host, path),

    // --- output and time ---
    tprint: (...args: unknown[]): void => {
      logLine("tprint", args.map(String).join(" "));
    },
    print: (...args: unknown[]): void => {
      logLine("print", args.map(String).join(" "));
    },
    sleep: (ms: number): Promise<void> => delay(ms),
    asleep: (ms: number): Promise<void> => delay(ms),
  };

  // v3.0.1 namespaces the faction/augmentation API under ns.singularity.*.
  const singularity = {
    // v3.0.1 exposes owned augmentations only here; the top-level
    // ns.getOwnedAugmentations does not exist.
    getOwnedAugmentations: (purchased: boolean = false): string[] => {
      assertSingularityAccess("getOwnedAugmentations");
      return purchased ? [...installedAugs, ...purchasedAugs] : [...installedAugs];
    },
    // v3.0.1 `singularity.connect`: adjacent server, backdoored server or an
    // owned server (home/purchased) can be connected to directly.
    connect: (host: string): boolean => {
      assertSingularityAccess("connect");
      let target: ServerState;
      try {
        target = reachable(host);
      } catch {
        return false;
      }
      const current = server(currentServer);
      const adjacent = current.neighbors.includes(target.hostname);
      if (
        !adjacent &&
        !target.backdoorInstalled &&
        !target.purchasedByPlayer &&
        target.hostname !== HOME
      ) {
        return false;
      }
      currentServer = target.hostname;
      return true;
    },
    // v3.0.1 `singularity.installBackdoor`: root + hacking level required, the
    // delay is a quarter of the hacking time, and success sets the server flag.
    installBackdoor: async (): Promise<void> => {
      assertSingularityAccess("installBackdoor");
      const target = reachable(currentServer);
      if (target.purchasedByPlayer || target.hostname === HOME) {
        throw new Error(`Cannot backdoor ${target.hostname} server because it is your server`);
      }
      if (!target.hasAdminRights) {
        throw new Error(
          `Cannot backdoor ${target.hostname} server because you do not have root access`,
        );
      }
      if (target.requiredHackingLevel > player.hacking) {
        throw new Error(
          `Cannot hack ${target.hostname} server because your hacking skill is not high enough`,
        );
      }
      await delay(hackTime(target.hostname) / N.four);
      target.backdoorInstalled = true;
      refreshInvites();
    },
    // v3.0.1 PlayerObjectServerMethods.getUpgradeHomeRamCost:
    // maxRam * 32000 * 1.58^log2(maxRam), HomeComputerRamCost multiplier 1 in BN1.
    getUpgradeHomeRamCost: (): number => {
      assertSingularityAccess("getUpgradeHomeRamCost");
      return homeRamUpgradeCost(server(HOME).maxRam);
    },
    upgradeHomeRam: (): boolean => {
      assertSingularityAccess("upgradeHomeRam");
      const home = server(HOME);
      const cost = homeRamUpgradeCost(home.maxRam);
      if (player.money < cost) {
        return false;
      }
      player.money -= cost;
      home.maxRam *= N.two;
      recordPurchase("singularity.upgradeHomeRam", "home RAM", cost);
      return true;
    },

    // Darkweb purchases. The fake models the TOR router as a prerequisite flag
    // (v3.0.1 `purchaseTor`); program prices are the fixture table, charged from
    // the player's money. Programs land on home as files, exactly as the game
    // installs them, so `fileExists` is the only ownership source.
    purchaseTor: (): boolean => {
      assertSingularityAccess("purchaseTor");
      if (torOwned || player.money < N.darkwebAccessFee) {
        return false;
      }
      player.money -= N.darkwebAccessFee;
      torOwned = true;
      recordPurchase("singularity.purchaseTor", "TOR router", N.darkwebAccessFee);
      return true;
    },
    purchaseProgram: (program: string): boolean => {
      assertSingularityAccess("purchaseProgram");
      const price = Object.hasOwn(N.programPrices, program)
        ? (N.programPrices as Record<string, number>)[program]
        : undefined;
      if (price === undefined || !torOwned || fs.exists(program) || player.money < price) {
        return false;
      }
      player.money -= price;
      fs.seed(program, `// ${program}`);
      recordPurchase("singularity.purchaseProgram", program, price);
      return true;
    },
    // v3.0.1 `checkFactionInvitations()` triggers the game's invitation check
    // and returns the outstanding, unjoined invitations. There is no
    // `getFactionInvitations` in v3.0.1.
    checkFactionInvitations: (): string[] => {
      assertSingularityAccess("checkFactionInvitations");
      refreshInvites();
      return [...factionState.values()].filter((f) => f.invited && !f.member).map((f) => f.name);
    },
    joinFaction: (name: string): boolean => {
      assertSingularityAccess("joinFaction");
      const f = faction(name);
      // v3.0.1 returns false (and logs) when the player is already a member.
      if (f.member) {
        return false;
      }
      if (!f.invited) {
        return false;
      }
      f.member = true;
      return true;
    },
    getFactionRep: (name: string): number => {
      assertSingularityAccess("getFactionRep");
      settleWork();
      return faction(name).rep;
    },
    getFactionFavor: (name: string): number => {
      assertSingularityAccess("getFactionFavor");
      return faction(name).favor;
    },
    donateToFaction: (name: string, amount: number): boolean => {
      assertSingularityAccess("donateToFaction");
      const f = faction(name);
      if (!f.member) {
        return false;
      }
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= N.zero) {
        return false;
      }
      if (player.money < amount) {
        return false;
      }
      if (f.favor < favorToDonate()) {
        return false;
      }
      const repMultiplier = bitNodeProfileMultipliers(
        resetInfo().currentNode,
        currentBitNodeLevel(),
      ).FactionWorkRepGain;
      const repGain =
        (amount / PROGRESSION_GAME_CONSTANTS.donateMoneyToRepDivisor) *
        (player.multipliers["faction_rep"] ?? N.one) *
        repMultiplier;
      player.money -= amount;
      f.rep += repGain;
      recordPurchase("singularity.donateToFaction", name, amount);
      return true;
    },
    getCurrentWork: () => {
      assertSingularityAccess("getCurrentWork");
      settleCrime();
      if (crimeWork !== undefined) {
        return {
          type: "CRIME",
          crimeType: crimeWork.crimeType,
        };
      }
      if (working === undefined) {
        return null;
      }
      return {
        type: "FACTION",
        factionWorkType: working.type,
        factionName: working.faction,
      };
    },
    commitCrime: (crimeType: string, _focus?: boolean): number => {
      assertSingularityAccess("commitCrime");
      const crime = crimeConstant(crimeType);
      settleCrime();
      stopWork();
      crimeWork = { crimeType: crime.name, startedAt: clock.now() };
      return crime.timeMs;
    },
    stopAction: (): boolean => {
      assertSingularityAccess("stopAction");
      const wasWorking = working !== undefined || crimeWork !== undefined;
      stopCrime();
      stopWork();
      return wasWorking;
    },
    workForFaction: (name: string, type: string): boolean => {
      assertSingularityAccess("workForFaction");
      const f = faction(name);
      if (!f.member) {
        return false;
      }
      stopCrime();
      stopWork();
      working = { faction: name, type, settledAt: clock.now() };
      return true;
    },
    getAugmentationsFromFaction: (name: string): string[] => {
      assertSingularityAccess("getAugmentationsFromFaction");
      return [...faction(name).augmentations];
    },
    getAugmentationRepReq: (name: string): number => {
      assertSingularityAccess("getAugmentationRepReq");
      return augmentation(name).repReq;
    },
    getAugmentationPrice: (name: string): number => {
      assertSingularityAccess("getAugmentationPrice");
      return augmentation(name).price;
    },
    getAugmentationPrereq: (name: string): string[] => {
      assertSingularityAccess("getAugmentationPrereq");
      return [...augmentation(name).prereqs];
    },
    purchaseAugmentation: (factionName: string, name: string): boolean => {
      assertSingularityAccess("purchaseAugmentation");
      const f = faction(factionName);
      const aug = augmentation(name);
      const owned = [...installedAugs, ...purchasedAugs];
      if (
        !f.member ||
        !f.augmentations.includes(name) ||
        owned.includes(name) ||
        f.rep < aug.repReq ||
        player.money < aug.price ||
        !aug.prereqs.every((p) => owned.includes(p))
      ) {
        return false;
      }
      player.money -= aug.price;
      purchasedAugs.push(name);
      recordPurchase("singularity.purchaseAugmentation", name, aug.price);
      return true;
    },
    installAugmentations: (callback?: string): void => {
      assertSingularityAccess("installAugmentations");
      settleWork();
      working = undefined;
      settleCrime();
      crimeWork = undefined;
      const installed = purchasedAugs.splice(N.zero);
      installedAugs.push(...installed);
      // v3.0.1 `reapplyAllAugmentations`: installed multipliers are permanent
      // until the next BitNode, so apply them as the aug joins the body.
      for (const name of installed) {
        const aug = fixture.augmentations.find((candidate) => candidate.name === name);
        if (aug === undefined) {
          continue;
        }
        player.multipliers["hacking"] =
          (player.multipliers["hacking"] ?? N.one) * (aug.hacking ?? N.one);
        player.multipliers["hackingExp"] =
          (player.multipliers["hackingExp"] ?? N.one) * (aug.hackingExp ?? N.one);
      }
      player.money = startMoney;
      player.numPeopleKilled = N.zero;
      player.expHacking = calculateExp(startHacking, player.multipliers["hacking"] ?? N.one);
      player.hacking = calculateSkill(player.expHacking, player.multipliers["hacking"] ?? N.one);
      procs.splice(N.zero);
      // v3.0.1 prestigeAugmentation: running scripts, purchased servers,
      // faction membership, invitations, reputation, foreign root/open ports,
      // Tor and programs all reset. Installed augmentations, their multipliers
      // and the home computer's maxRam/cores survive (`prestigeHomeComputer`
      // clears programs/serversOnNetwork/ramUsed/messages only), so home RAM
      // upgrades are a one-time purchase whose configured cap is a total cap.
      for (const f of factionState.values()) {
        f.rep = N.zero;
        f.invited = false;
        f.member = false;
      }
      for (const s of [...servers.values()]) {
        if (s.purchasedByPlayer) {
          servers.delete(s.hostname);
          continue;
        }
        s.hasAdminRights = false;
        s.openPorts.clear();
        s.backdoorInstalled = false;
      }
      currentServer = HOME;
      server(HOME).neighbors = [...fixture.home.neighbors];
      torOwned = false;
      for (const program of Object.keys(N.programPrices)) {
        fs.forget(program);
      }
      refreshInvites();
      if (callback !== undefined) {
        launch(callback, HOME, N.one, []);
      }
    },
    // v3.0.1 `destroyW0r1dD43m0n(nextBN, callbackScript?, bitNodeOptions?)`
    // returns void and calls `enterBitNode`, which resets the run. The fake
    // records the observable boundary effects (backdoor installed + BitNode
    // finished) and returns nothing. Unmet requirements are a no-op, exactly
    // like the game's `return` before `enterBitNode`.
    destroyW0r1dD43m0n: (
      nextBN: number,
      _callbackScript?: string,
      _bitNodeOptions?: unknown,
    ): void => {
      assertSingularityAccess("destroyW0r1dD43m0n");
      // v3.0.1 validates the target BitNode before any requirement check.
      if (!VALID_BIT_NODES.includes(nextBN)) {
        throw new Error(`Invalid BitNode: ${nextBN}.`);
      }
      // v3.0.1 requires hacking >= wd.requiredHackingSkill and admin rights (or
      // all Bladeburner black ops, which this fake does not model). It does
      // not check The Red Pill directly; the suite's completion guard does.
      const daemon = server("w0r1d_d43m0n");
      if (player.hacking < daemon.requiredHackingLevel || !daemon.hasAdminRights) {
        return;
      }
      daemon.backdoorInstalled = true;
      bitNodeFinished = true;
      recordPurchase("singularity.destroyW0r1dD43m0n", `BitNode ${nextBN}`, N.zero);
    },
  };

  // v3.0.1 `ns.hacknet`, restricted to the names the suite budgets for.
  const hacknet = {
    numNodes: (): number => hacknetNodes.length,
    maxNumNodes: (): number =>
      hacknetMode === "servers" ? GAME_CONSTANTS.server.maxServers : Number.POSITIVE_INFINITY,
    getPurchaseNodeCost: (): number => nodePurchaseCost() * inflation("node"),
    purchaseNode: (): number => {
      counters.writeCalls += N.one;
      const cost = nodePurchaseCost() * inflation("node");
      if (
        !Number.isFinite(cost) ||
        player.money < cost ||
        (hacknetMode === "servers" && hacknetNodes.length >= GAME_CONSTANTS.server.maxServers)
      ) {
        return -N.one;
      }
      player.money -= cost;
      const index = hacknetNodes.length;
      hacknetNodes.push({
        level: N.one,
        ram: N.one,
        cores: N.one,
        cache: N.one,
        ramUsed: N.zero,
      });
      hacknetWrites.push({ method: "purchaseNode", node: index, cost, balanceAfter: player.money });
      inflatedKinds.add("node");
      recordPurchase("hacknet.purchaseNode", `hacknet node ${index}`, cost);
      return index;
    },
    getNodeStats: (index: number): HacknetNodeStats => {
      const node = getHacknetNode(index);
      const serverMode = hacknetMode === "servers";
      const stats: HacknetNodeStats = {
        name: serverMode ? `hacknet-server-${index}` : `hacknet-node-${index}`,
        level: node.level,
        ram: node.ram,
        cores: node.cores,
        production: serverMode
          ? serverHashGain(node.level, node.ramUsed ?? N.zero, node.ram, node.cores)
          : nodeMoneyGain(node.level, node.ram, node.cores),
        timeOnline: N.zero,
        totalProduction: N.zero,
      };
      if (serverMode) {
        return {
          ...stats,
          cache: node.cache ?? N.one,
          hashCapacity:
            GAME_CONSTANTS.hashCapacity.base *
            Math.pow(GAME_CONSTANTS.hashCapacity.cacheFactor, node.cache ?? N.one),
          ramUsed: node.ramUsed ?? N.zero,
        };
      }
      return stats;
    },
    getLevelUpgradeCost: (index: number, n: number = N.one): number => {
      const node = getHacknetNode(index);
      return (
        (hacknetMode === "servers"
          ? serverLevelUpgradeCost(node.level, n)
          : nodeLevelUpgradeCost(node.level, n)) * inflation("level")
      );
    },
    getRamUpgradeCost: (index: number, n: number = N.one): number => {
      const node = getHacknetNode(index);
      return (
        (hacknetMode === "servers"
          ? serverRamUpgradeCost(node.ram, n)
          : nodeRamUpgradeCost(node.ram, n)) * inflation("ram")
      );
    },
    getCoreUpgradeCost: (index: number, n: number = N.one): number => {
      const node = getHacknetNode(index);
      return (
        (hacknetMode === "servers"
          ? serverCoreUpgradeCost(node.cores, n)
          : nodeCoreUpgradeCost(node.cores, n)) * inflation("core")
      );
    },
    getCacheUpgradeCost: (index: number, n: number = N.one): number => {
      if (hacknetMode !== "servers") {
        return Number.POSITIVE_INFINITY;
      }
      return serverCacheUpgradeCost(getHacknetNode(index).cache ?? N.one, n) * inflation("cache");
    },
    upgradeLevel: (index: number, n: number = N.one): boolean => {
      counters.writeCalls += N.one;
      const node = getHacknetNode(index);
      const cost =
        (hacknetMode === "servers"
          ? serverLevelUpgradeCost(node.level, n)
          : nodeLevelUpgradeCost(node.level, n)) * inflation("level");
      if (!Number.isFinite(cost) || player.money < cost) {
        return false;
      }
      player.money -= cost;
      node.level = Math.round(node.level + n);
      hacknetWrites.push({ method: "upgradeLevel", node: index, cost, balanceAfter: player.money });
      inflatedKinds.add("level");
      return true;
    },
    upgradeRam: (index: number, n: number = N.one): boolean => {
      counters.writeCalls += N.one;
      const node = getHacknetNode(index);
      const cost =
        (hacknetMode === "servers"
          ? serverRamUpgradeCost(node.ram, n)
          : nodeRamUpgradeCost(node.ram, n)) * inflation("ram");
      if (!Number.isFinite(cost) || player.money < cost) {
        return false;
      }
      player.money -= cost;
      node.ram = Math.round(node.ram * Math.pow(N.two, n));
      hacknetWrites.push({ method: "upgradeRam", node: index, cost, balanceAfter: player.money });
      inflatedKinds.add("ram");
      return true;
    },
    upgradeCore: (index: number, n: number = N.one): boolean => {
      counters.writeCalls += N.one;
      const node = getHacknetNode(index);
      const cost =
        (hacknetMode === "servers"
          ? serverCoreUpgradeCost(node.cores, n)
          : nodeCoreUpgradeCost(node.cores, n)) * inflation("core");
      if (!Number.isFinite(cost) || player.money < cost) {
        return false;
      }
      player.money -= cost;
      node.cores = Math.round(node.cores + n);
      hacknetWrites.push({ method: "upgradeCore", node: index, cost, balanceAfter: player.money });
      inflatedKinds.add("core");
      return true;
    },
    upgradeCache: (index: number, n: number = N.one): boolean => {
      counters.writeCalls += N.one;
      if (hacknetMode !== "servers") {
        return false;
      }
      const node = getHacknetNode(index);
      const cost = serverCacheUpgradeCost(node.cache ?? N.one, n) * inflation("cache");
      if (!Number.isFinite(cost) || player.money < cost) {
        return false;
      }
      player.money -= cost;
      node.cache = Math.round((node.cache ?? N.one) + n);
      hacknetWrites.push({ method: "upgradeCache", node: index, cost, balanceAfter: player.money });
      inflatedKinds.add("cache");
      return true;
    },
    numHashes: (): number => {
      counters.hashCalls += N.one;
      return hacknetMode === "servers" ? hashes : N.zero;
    },
    hashCapacity: (): number => {
      counters.hashCalls += N.one;
      return hacknetHashCapacity();
    },
    hashCost: (upgrade: HashUpgradeName, count: number = N.one): number =>
      hashUpgradeCost(upgrade, count),
    spendHashes: (
      upgrade: HashUpgradeName,
      target: string = "",
      count: number = N.one,
    ): boolean => {
      if (!Number.isInteger(count) || count < N.zero) {
        throw new Error("Count must be a non-negative integer.");
      }
      if (!HASH_UPGRADE_NAMES.includes(upgrade)) {
        throw new Error(`Invalid Hash Upgrade: ${String(upgrade)}`);
      }
      const cost = hashUpgradeCost(upgrade, count);
      if (!Number.isFinite(cost) || hashes < cost) {
        return false;
      }
      // v3.0.1 `purchaseHashUpgrade` refunds and returns false when the effect
      // cannot apply (bad target, no corporation, not in Bladeburner).
      if (hashEffectFailure(upgrade, target) !== undefined) {
        return false;
      }
      hashes -= cost;
      hashUpgradeLevels[upgrade] = (hashUpgradeLevels[upgrade] ?? N.zero) + count;
      if (upgrade === "Sell for Money") {
        player.money += GAME_CONSTANTS.hashMoney.value * count;
      }
      hashSpends.push(target === "" ? { upgrade, count } : { upgrade, target, count });
      return true;
    },
    getHashUpgradeLevel: (upgrade: HashUpgradeName): number => {
      counters.hashCalls += N.one;
      if (!HASH_UPGRADE_NAMES.includes(upgrade)) {
        throw new Error(`Invalid Hash Upgrade: ${String(upgrade)}`);
      }
      return hashUpgradeLevels[upgrade] ?? N.zero;
    },
  };

  // v3.0.1 `ns.codingcontract`.
  const codingcontract = {
    getContractType: (file: string, host: string = HOME): string => contractOn(host, file).type,
    getData: (file: string, host: string = HOME): unknown =>
      structuredClone(contractOn(host, file).data),
    getNumTriesRemaining: (file: string, host: string = HOME): number => {
      const contract = contractOn(host, file);
      return contract.maxTries - contract.tries;
    },
    attempt: (answer: unknown, file: string, host: string = HOME): string => {
      const contract = contractOn(host, file);
      checkAnswerFormat(contract, answer);
      const correct =
        contract.checkAnswer !== undefined
          ? contract.checkAnswer(answer)
          : sameAnswer(answer, contract.answer);
      if (correct) {
        server(host).contracts.delete(file);
        return contractRewardFor(contract);
      }
      contract.tries += N.one;
      if (contract.tries >= contract.maxTries) {
        server(host).contracts.delete(file);
      }
      return "";
    },
    getContractTypes: (): string[] => [...CONTRACT_TYPE_NAMES],
  };

  const mutate = {
    ...sleeveWorld.mutate,
    ...gangWorld.mutate,
    ...corporationWorld.mutate,
    ...bladeburnerWorld.mutate,
    setBladeburnerWorld: (
      patch: Parameters<typeof bladeburnerWorld.mutate.setBladeburnerWorld>[0],
    ): void => {
      bladeburnerWorld.mutate.setBladeburnerWorld(patch);
      if (patch.inBladeburner !== undefined || patch.contractCounts !== undefined) {
        sleeveWorld.mutate.setSleeveWorld({
          ...(patch.inBladeburner === undefined ? {} : { inBladeburner: patch.inBladeburner }),
          ...(patch.contractCounts === undefined
            ? {}
            : { contractCounts: patch.contractCounts as never }),
        });
      }
    },
    setSleeveWorld: (patch: Parameters<typeof sleeveWorld.mutate.setSleeveWorld>[0]): void => {
      sleeveWorld.mutate.setSleeveWorld(patch);
      if ("gangFaction" in patch) {
        gangWorld.mutate.setFaction(patch.gangFaction ?? null);
      }
      if (patch.inBladeburner !== undefined || "contractCounts" in patch) {
        bladeburnerWorld.mutate.setBladeburnerWorld({
          ...(patch.inBladeburner === undefined ? {} : { inBladeburner: patch.inBladeburner }),
          ...("contractCounts" in patch && patch.contractCounts !== undefined
            ? { contractCounts: patch.contractCounts }
            : {}),
        });
      }
    },
    setGangWorld: (patch: Parameters<typeof gangWorld.mutate.setGangWorld>[0]): void => {
      gangWorld.mutate.setGangWorld(patch);
      if ("faction" in patch) {
        sleeveWorld.mutate.setSleeveWorld({ gangFaction: patch.faction ?? null });
      }
    },
    injectSleeveFault: (fault: Parameters<typeof sleeveWorld.mutate.injectSleeveFault>[0]): void => {
      sleeveWorld.mutate.injectSleeveFault(fault);
      if (fault.method.startsWith("gang.")) {
        gangWorld.mutate.injectGangFault(fault);
      }
      if (fault.method.startsWith("bladeburner.")) {
        bladeburnerWorld.mutate.injectFault(fault);
      }
    },
    setHacking: (level: number): void => {
      player.expHacking = calculateExp(level, player.multipliers["hacking"] ?? N.one);
      player.hacking = calculateSkill(player.expHacking, player.multipliers["hacking"] ?? N.one);
      refreshInvites();
    },
    setMoney: (amount: number): void => {
      player.money = amount;
      refreshInvites();
    },
    /** Set the player's prestige kill counter (test setup for the Homicide objective). */
    setPeopleKilled: (kills: number): void => {
      player.numPeopleKilled = kills;
    },
    giveProgram: (program: string): void => {
      fs.seed(program, `// ${program}`);
    },
    setFaction: (
      name: string,
      patch: { rep?: number; favor?: number; invited?: boolean; member?: boolean },
    ): void => {
      Object.assign(faction(name), patch);
    },
    setServer: (
      host: string,
      patch: {
        money?: number;
        security?: number;
        hasAdminRights?: boolean;
        backdoorInstalled?: boolean;
      },
    ): void => {
      Object.assign(server(host), patch);
    },
    /** Seed augmentations as already installed (for Daedalus-gate fixtures). */
    setInstalled: (names: readonly string[]): void => {
      for (const name of names) {
        installedAugs.push(name);
        const aug = fixture.augmentations.find((candidate) => candidate.name === name);
        if (aug === undefined) {
          continue;
        }
        player.multipliers["hacking"] =
          (player.multipliers["hacking"] ?? N.one) * (aug.hacking ?? N.one);
        player.multipliers["hackingExp"] =
          (player.multipliers["hackingExp"] ?? N.one) * (aug.hackingExp ?? N.one);
      }
      refreshInvites();
    },
    /** Stop faction work without losing the reputation already earned. */
    stopWork: (): void => {
      stopWork();
    },
    /** Select node mode (the default, `maxNumNodes` Infinity) or server mode (20). */
    setHacknetMode: (mode: "nodes" | "servers"): void => {
      hacknetMode = mode;
      if (mode === "nodes") {
        hashes = N.zero;
        hashCapacityOverride = undefined;
      }
    },
    /** Replace the owned Hacknet node/server set (test setup, no money charged). */
    setHacknetNodes: (nodes: readonly FakeHacknetNodeState[]): void => {
      hacknetNodes.splice(N.zero, hacknetNodes.length);
      for (const node of nodes) {
        hacknetNodes.push({
          level: node.level,
          ram: node.ram,
          cores: node.cores,
          cache: node.cache ?? N.one,
          ramUsed: node.ramUsed ?? N.zero,
        });
      }
    },
    /**
     * Multiply every later live cost of a kind by `factor` once that kind has
     * been bought once (reads and charges alike). 1 disables the overlay.
     */
    setLiveCostInflation: (factor: number): void => {
      liveCostInflation = factor;
    },
    /** Pin the hash bucket capacity (the game derives it from server caches). */
    setHashCapacity: (capacity: number): void => {
      hashCapacityOverride = capacity;
    },
    setHashes: (value: number): void => {
      hashes = value;
    },
    /** Accrue hashes from every server's hashRate for `seconds`, capped at capacity. */
    generateHashes: (seconds: number): number => {
      if (hacknetMode !== "servers") {
        return N.zero;
      }
      const produced = hacknetNodes.reduce(
        (total, node) =>
          total +
          serverHashGain(node.level, node.ramUsed ?? N.zero, node.ram, node.cores) * seconds,
        N.zero,
      );
      return storeHashes(produced);
    },
    setHashUpgradeLevel: (upgrade: HashUpgradeName, level: number): void => {
      hashUpgradeLevels[upgrade] = level;
    },
    /** Create a reachable synthetic server for a scenario that needs one. */
    addServer: (hostname: string): void => {
      ensureServer(hostname);
    },
    /** Seed a coding contract on any server (a missing host is created and linked from home). */
    addContract: (spec: FakeContractSpec): void => {
      ensureServer(spec.host);
      const target = server(spec.host);
      target.contracts.set(spec.file, {
        file: spec.file,
        type: spec.type,
        data: structuredClone(spec.data),
        answer: structuredClone(spec.answer),
        maxTries: spec.maxTries ?? N.fakeContractMaxTries,
        reward: spec.reward ?? N.fakeContractReward,
        ...(spec.checkAnswer === undefined ? {} : { checkAnswer: spec.checkAnswer }),
        tries: N.zero,
      });
    },
    /** Remove a contract the game would have deleted (e.g. after self-destruct). */
    removeContract: (host: string, file: string): void => {
      server(host).contracts.delete(file);
    },
    /** Set one player multiplier (e.g. `hacknet_node_money`) for a scenario. */
    setMultiplier: (name: string, value: number): void => {
      player.multipliers[name] = value;
    },
  };

  /**
   * Cheap test-only reads of live state that bypass the NS proxy, so a
   * scenario trace neither counts as a game call nor copies the whole world.
   */
  const peek = {
    money: (): number => player.money,
    hashes: (): number => hashes,
  };

  const inspect = () => {
    settleWork();
    settleCrime();
    return {
      money: player.money,
      hacking: player.hacking,
      numPeopleKilled: player.numPeopleKilled,
      expHacking: player.expHacking,
      bitNodeFinished,
      procs: procs.map((p) => ({ ...p, args: [...p.args] })),
      logs: [...logs],
      printLogs: [...printLogs],
      tprintLogs: [...tprintLogs],
      purchases: purchases.map((purchase) => ({ ...purchase })),
      purchasedAugmentations: [...purchasedAugs],
      installedAugmentations: [...installedAugs],
      hacknet: {
        mode: hacknetMode,
        nodes: hacknetNodes.map((node) => ({ ...node })),
        hashes,
        hashCapacity: hacknetHashCapacity(),
        hashUpgradeLevels: { ...hashUpgradeLevels },
        hashSpends: hashSpends.map((spend) => ({ ...spend })),
        writes: hacknetWrites.map((write) => ({ ...write })),
        hashCalls: counters.hashCalls,
        writeCalls: counters.writeCalls,
      },
      contracts: [...servers.values()].flatMap((s) =>
        [...s.contracts.values()].map((contract) => ({
          host: s.hostname,
          file: contract.file,
          type: contract.type,
          tries: contract.tries,
          triesRemaining: contract.maxTries - contract.tries,
        })),
      ),
      servers: [...servers.values()].map((s) => ({
        hostname: s.hostname,
        money: s.money,
        security: s.security,
        hasAdminRights: s.hasAdminRights,
        purchasedByPlayer: s.purchasedByPlayer,
        backdoorInstalled: s.backdoorInstalled,
        maxRam: s.maxRam,
        openPorts: [...s.openPorts].sort((a, b) => a.localeCompare(b)),
      })),
      factions: [...factionState.values()].map((f) => ({ ...f })),
      currentServer,
      torOwned,
      sleeves: sleeveWorld.inspect(),
      gang: gangWorld.inspect(),
      corporation: corporationWorld.inspect(),
      bladeburner: bladeburnerWorld.inspect(),
    };
  };

  const cloud = {
    getServerNames: (): string[] => methods.getPurchasedServers() as string[],
    getServerCost: (ram: number): number =>
      (methods.getPurchasedServerCost as (r: number) => number)(ram),
    purchaseServer: (hostname: string, ram: number): string =>
      (methods.purchaseServer as (h: string, r: number) => string)(hostname, ram),
    getServerLimit: (): number => cloudServerLimit(),
    getRamLimit: (): number => N.cloudRamLimit,
    deleteServer: (hostname: string): boolean =>
      (methods.deleteServer as (h: string) => boolean)(hostname),
  };

  return {
    methods,
    singularity,
    cloud,
    stock,
    hacknet,
    codingcontract,
    sleeve: sleeveWorld.sleeve,
    bladeburner: bladeburnerWorld.bladeburner,
    gang: gangWorld.gang,
    corporation: corporationWorld.corporation,
    advanceSleeves: (seconds: number): void => {
      sleeveWorld.advanceSleeves(seconds);
      const snapshot = sleeveWorld.inspect();
      if (snapshot.contractCounts !== null) {
        bladeburnerWorld.mutate.setBladeburnerWorld({ contractCounts: snapshot.contractCounts });
      }
    },
    advanceGang: gangWorld.advanceGang,
    advanceCorporation: corporationWorld.advanceCorporation,
    advanceBladeburner: bladeburnerWorld.advanceBladeburner,
    counters,
    mutate,
    inspect,
    peek,
    clock,
    fs,
    calls,
  };
}

export type FakeSingularity = ReturnType<typeof createMethods>["singularity"];
export type FakeHacknet = ReturnType<typeof createMethods>["hacknet"];
export type FakeCodingContract = ReturnType<typeof createMethods>["codingcontract"];
export type FakeSleeve = ReturnType<typeof createMethods>["sleeve"];
export type FakeBladeburner = ReturnType<typeof createMethods>["bladeburner"];
export type FakeGang = ReturnType<typeof createMethods>["gang"];
export type FakeCorporation = ReturnType<typeof createMethods>["corporation"];

export type FakeNs = ReturnType<typeof createMethods>["methods"] & {
  singularity: FakeSingularity;
  cloud: ReturnType<typeof createMethods>["cloud"];
  stock: StockPort;
  hacknet: FakeHacknet;
  codingcontract: FakeCodingContract;
  sleeve: FakeSleeve;
  bladeburner: FakeBladeburner;
  gang: FakeGang;
  corporation: FakeCorporation;
  args: readonly unknown[];
};

export interface FakeNsHandle {
  /** NS-shaped proxy. Any member not implemented throws UnmockedNsCall on access. */
  ns: FakeNs;
  clock: Clock;
  fs: HomeFileSystem;
  /** Every implemented call, in order, recorded before it executes. */
  calls: readonly CallRecord[];
  /** Live counters: hash API calls, hacknet buy/upgrade writes and the sleeve counters. */
  counters: FakeCounters;
  /** Test-only state setters (the game's own progression, which the fake does not simulate). */
  mutate: ReturnType<typeof createMethods>["mutate"];
  inspect: ReturnType<typeof createMethods>["inspect"];
  /** Uncounted live reads (money, hashes) for scenario traces. */
  peek: ReturnType<typeof createMethods>["peek"];
  /** The deterministic market behind `ns.stock`; inspect or advance it directly. */
  stock: StockMarket;
  /** Sleeve process model (sim only): advance every sleeve by whole simulated seconds. */
  advanceSleeves(seconds: number): void;
  /** Gang process model (sim only): advance gang cycles by whole simulated seconds. */
  advanceGang(seconds: number): void;
  /** Corporation process model (sim only): advance whole market cycles. */
  advanceCorporation(seconds: number): void;
  /** Bladeburner process model (sim only): advance whole simulated seconds. */
  advanceBladeburner(seconds: number): void;
}

/** Probed by promise resolution and test-runner pretty-printers; not NS members. */
const INTROSPECTION = new Set(["then", "toJSON", "asymmetricMatch", "nodeType", "$$typeof"]);

export function createFakeNs(options: FakeNsOptions): FakeNsHandle {
  const calls: CallRecord[] = [];
  const parts = createMethods(options, calls);
  const methods: Record<string, unknown> = parts.methods;
  const namespaces: Record<string, Record<string, unknown>> = {
    singularity: parts.singularity as unknown as Record<string, unknown>,
    cloud: parts.cloud as unknown as Record<string, unknown>,
    stock: parts.stock as unknown as Record<string, unknown>,
    hacknet: parts.hacknet as unknown as Record<string, unknown>,
    codingcontract: parts.codingcontract as unknown as Record<string, unknown>,
    sleeve: parts.sleeve as unknown as Record<string, unknown>,
    bladeburner: parts.bladeburner as unknown as Record<string, unknown>,
    gang: parts.gang as unknown as Record<string, unknown>,
    corporation: parts.corporation as unknown as Record<string, unknown>,
  };
  const reject = (prop: string | symbol): never => {
    throw new UnmockedNsCall(String(prop));
  };

  const wrapNamespace = (prefix: string, members: Record<string, unknown>): object =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (typeof prop === "symbol" || INTROSPECTION.has(prop)) {
            return undefined;
          }
          const member = Object.hasOwn(members, prop)
            ? members[prop]
            : reject(`${prefix}.${String(prop)}`);
          return (...args: unknown[]): unknown => {
            calls.push({ method: `${prefix}.${String(prop)}`, args });
            return Reflect.apply(member as (...a: unknown[]) => unknown, undefined, args);
          };
        },
        has: (_target, prop) => typeof prop === "string" && Object.hasOwn(members, prop),
        set: (_target, prop) => reject(`${prefix}.${String(prop)}`),
        deleteProperty: (_target, prop) => reject(`${prefix}.${String(prop)}`),
      },
    );

  const namespaceProxies = new Map<string, object>();

  const ns = new Proxy({} as FakeNs, {
    get(_target, prop) {
      if (typeof prop === "symbol" || INTROSPECTION.has(prop)) {
        return undefined;
      }
      if (prop === "args") {
        return options.args ?? [];
      }
      if (Object.hasOwn(namespaces, prop)) {
        const existing = namespaceProxies.get(prop);
        if (existing !== undefined) {
          return existing;
        }
        const created = wrapNamespace(prop, namespaces[prop] as Record<string, unknown>);
        namespaceProxies.set(prop, created);
        return created;
      }
      const member = Object.hasOwn(methods, prop) ? methods[prop] : reject(prop);
      return (...args: unknown[]): unknown => {
        calls.push({ method: prop, args });
        return Reflect.apply(member as (...a: unknown[]) => unknown, undefined, args);
      };
    },
    has: (_target, prop) =>
      typeof prop === "string" && (Object.hasOwn(methods, prop) || Object.hasOwn(namespaces, prop)),
    set: (_target, prop) => reject(prop),
    deleteProperty: (_target, prop) => reject(prop),
  });
  return {
    ns,
    clock: parts.clock,
    fs: parts.fs,
    calls,
    counters: parts.counters,
    mutate: parts.mutate,
    inspect: parts.inspect,
    peek: parts.peek,
    stock: parts.stock,
    advanceSleeves: parts.advanceSleeves,
    advanceGang: parts.advanceGang,
    advanceCorporation: parts.advanceCorporation,
    advanceBladeburner: parts.advanceBladeburner,
  };
}
