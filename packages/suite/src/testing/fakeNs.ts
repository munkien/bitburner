import { createClock, type Clock } from "./clock.ts";
import { createFileSystem, type HomeFileSystem } from "./fileSystem.ts";
import type { Bn1Fixture } from "./fixtures.ts";
import { calculateExp, calculateHackingExpGain, calculateSkill } from "./gameRules.ts";
import { N } from "./numbers.ts";
import { createStockMarket, type StockMarket } from "./stockMarket.ts";
import type { StockPort } from "../stocks/types.ts";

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
  /** v3.0.1 `ServerObject.backdoorInstalled`; set only by the BitNode finish. */
  backdoorInstalled: boolean;
  files: Map<string, string>;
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
  const addServer = (s: Omit<ServerState, "files" | "openPorts" | "backdoorInstalled">): void => {
    servers.set(s.hostname, {
      ...s,
      openPorts: new Set(),
      backdoorInstalled: false,
      files: new Map(),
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
  const logLine = (line: string): void => {
    logs.push(line);
    if (logs.length > N.maxLogLines) {
      logs.splice(N.zero, logs.length - N.maxLogLines);
    }
  };
  const purchasedAugs: string[] = [];
  const installedAugs: string[] = [];
  const factionState = new Map<string, FactionState>(
    fixture.factions.map((f) => [f.name, { ...f, member: false }]),
  );
  let working: WorkingState | undefined;
  let torOwned = false;
  let bitNodeFinished = false;
  const purchases: PurchaseRecord[] = [];

  const assertSingularityAccess = (method: string): void => {
    if (fixture.sourceFile4 !== true) {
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
  const assertHackable = (host: string): ServerState => {
    const s = server(host);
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
    server(host).openPorts.add(program);
    return true;
  };

  const workerThreads = (opts?: WorkOptions): number => opts?.threads ?? N.one;
  const extra = (opts?: WorkOptions): number => opts?.additionalMsec ?? N.zero;

  const methods = {
    // --- topology and server queries ---
    scan: (host: string = HOME): string[] => [...server(host).neighbors],
    getServer: (host: string = HOME) => {
      const s = server(host);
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
    getServerMoneyAvailable: (host: string): number => server(host).money,
    getServerMaxMoney: (host: string): number => server(host).maxMoney,
    getServerSecurityLevel: (host: string): number => server(host).security,
    getServerMinSecurityLevel: (host: string): number => server(host).minSecurity,
    getServerRequiredHackingLevel: (host: string): number => server(host).requiredHackingLevel,
    getServerMaxRam: (host: string): number => server(host).maxRam,
    getServerUsedRam: (host: string): number => usedRam(host),
    getHackingLevel: (): number => player.hacking,
    getPlayer: () => ({
      money: player.money,
      skills: { hacking: player.hacking },
      hacking: player.hacking,
      exp: { hacking: player.expHacking },
      mults: { ...player.multipliers },
      factions: [...factionState.values()].filter((f) => f.member).map((f) => f.name),
    }),

    // --- rooting ---
    nuke: (host: string): boolean => {
      const s = server(host);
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
        servers.has(hostname) ||
        owned >= N.maxPurchasedServers ||
        !Number.isInteger(Math.log2(ram)) ||
        cost > player.money
      ) {
        return "";
      }
      player.money -= cost;
      addServer({
        hostname,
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
      server(HOME).neighbors.push(hostname);
      recordPurchase("cloud.purchaseServer", hostname, cost);
      return hostname;
    },
    getPurchasedServers: (): string[] =>
      [...servers.values()].filter((s) => s.purchasedByPlayer).map((s) => s.hostname),
    deleteServer: (hostname: string): boolean => {
      const s = servers.get(hostname);
      if (!s?.purchasedByPlayer || procs.some((p) => p.host === hostname)) {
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
      logLine(args.map(String).join(" "));
    },
    print: (...args: unknown[]): void => {
      logLine(args.map(String).join(" "));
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
    workForFaction: (name: string, type: string): boolean => {
      assertSingularityAccess("workForFaction");
      const f = faction(name);
      if (!f.member) {
        return false;
      }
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
      }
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
      if (!installedAugs.includes("The Red Pill")) {
        return;
      }
      if (player.hacking < N.worldDaemonHackingFloor) {
        return;
      }
      const daemon = server("w0r1d_d43m0n");
      if (!daemon.hasAdminRights) {
        return;
      }
      daemon.backdoorInstalled = true;
      bitNodeFinished = true;
      recordPurchase("singularity.destroyW0r1dD43m0n", `BitNode ${nextBN}`, N.zero);
    },
  };

  const mutate = {
    setHacking: (level: number): void => {
      player.expHacking = calculateExp(level, player.multipliers["hacking"] ?? N.one);
      player.hacking = calculateSkill(player.expHacking, player.multipliers["hacking"] ?? N.one);
      refreshInvites();
    },
    setMoney: (amount: number): void => {
      player.money = amount;
      refreshInvites();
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
  };

  const inspect = () => (
    settleWork(),
    {
      money: player.money,
      hacking: player.hacking,
      expHacking: player.expHacking,
      bitNodeFinished,
      procs: procs.map((p) => ({ ...p, args: [...p.args] })),
      logs: [...logs],
      purchases: purchases.map((purchase) => ({ ...purchase })),
      purchasedAugmentations: [...purchasedAugs],
      installedAugmentations: [...installedAugs],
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
      torOwned,
    }
  );

  const cloud = {
    getServerNames: (): string[] => methods.getPurchasedServers() as string[],
    getServerCost: (ram: number): number =>
      (methods.getPurchasedServerCost as (r: number) => number)(ram),
    purchaseServer: (hostname: string, ram: number): string =>
      (methods.purchaseServer as (h: string, r: number) => string)(hostname, ram),
    getServerLimit: (): number => N.maxPurchasedServers,
    getRamLimit: (): number => N.cloudRamLimit,
  };

  return { methods, singularity, cloud, stock, mutate, inspect, clock, fs, calls };
}

export type FakeSingularity = ReturnType<typeof createMethods>["singularity"];

export type FakeNs = ReturnType<typeof createMethods>["methods"] & {
  singularity: FakeSingularity;
  cloud: ReturnType<typeof createMethods>["cloud"];
  stock: StockPort;
  args: readonly unknown[];
};

export interface FakeNsHandle {
  /** NS-shaped proxy. Any member not implemented throws UnmockedNsCall on access. */
  ns: FakeNs;
  clock: Clock;
  fs: HomeFileSystem;
  /** Every implemented call, in order, recorded before it executes. */
  calls: readonly CallRecord[];
  /** Test-only state setters (the game's own progression, which the fake does not simulate). */
  mutate: ReturnType<typeof createMethods>["mutate"];
  inspect: ReturnType<typeof createMethods>["inspect"];
  /** The deterministic market behind `ns.stock`; inspect or advance it directly. */
  stock: StockMarket;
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
    mutate: parts.mutate,
    inspect: parts.inspect,
    stock: parts.stock,
  };
}
