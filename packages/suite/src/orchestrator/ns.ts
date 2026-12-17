/**
 * The narrow `NS` surface the orchestrator uses.
 *
 * Both the real game `NS` and the mock harness satisfy this structurally, so
 * the same code runs in a simulated day and in the game. Adding a member here
 * is the only way to widen the orchestrator's access to the game.
 *
 * Bitburner v3.0.1 namespaces the faction/augmentation API under
 * `ns.singularity.*`; there are no top-level equivalents.
 */

import type { StockPort } from "../stocks/types.ts";
import type { HacknetPort } from "../hacknet/types.ts";
import type { ContractPort } from "../contracts/types.ts";

export interface PlayerInfo {
  readonly money: number;
  /** v3.0.1 `getPlayer().numPeopleKilled`; resets on every prestige. */
  readonly numPeopleKilled?: number;
  readonly skills: { readonly hacking: number };
  /**
   * v3.0.1 `getPlayer().mults`: the player's current multipliers. Hacknet reads
   * `hacknet_node_money` to estimate a first node's production when no node is
   * owned yet; every other module ignores it.
   */
  readonly mults?: Readonly<Record<string, number>>;
  /**
   * v3.0.1 `getPlayer().factions`: factions the player has joined. Membership
   * is distinct from an invitation and survives until the next prestige.
   */
  readonly factions?: readonly string[];
}

export interface ServerInfo {
  readonly hostname: string;
  readonly hasAdminRights: boolean;
  readonly purchasedByPlayer: boolean;
  readonly moneyAvailable: number;
  readonly moneyMax: number;
  readonly hackDifficulty: number;
  readonly minDifficulty: number;
  readonly requiredHackingSkill: number;
  readonly numOpenPortsRequired: number;
  readonly openPortCount: number;
  readonly maxRam: number;
  readonly ramUsed: number;
  readonly cpuCores: number;
  /** v3.0.1 `ServerObject.backdoorInstalled`; set by `installBackdoor`. */
  readonly backdoorInstalled?: boolean;
}

export interface HackOptions {
  readonly threads?: number;
  readonly additionalMsec?: number;
}

/**
 * The fields of v3.0.1 `ns.getResetInfo()` (1 GB) the suite reads
 * (`ScriptEditor/NetscriptDefinitions.d.ts:86-107`). `ownedSF` holds the
 * **active** Source-File levels (BitNode overrides applied) and omits level 0,
 * so `currentNode === 10 || (ownedSF.get(10) ?? 0) > 0` is exactly the game's
 * `canAccessBitNodeFeature(10)` sleeve-access check. The reset timestamps let
 * the sleeves worker recognise a prestige.
 */
export interface ResetInfoView {
  readonly currentNode: number;
  /** `Date.now()` of the last augmentation install. */
  readonly lastAugReset: number;
  /** `Date.now()` of the last BitNode reset. */
  readonly lastNodeReset: number;
  readonly ownedSF: ReadonlyMap<number, number>;
  /**
   * v3.0.1 `getResetInfo().ownedAugs`: installed augmentations by name. The
   * Bladeburner exclusivity rule reads The Blade's Simulacrum from here, which
   * works in BitNode 6/7 without Source-File 4 (no singularity access needed).
   */
  readonly ownedAugs?: ReadonlyMap<string, number>;
}

/** One running script, as reported by `ns.ps`. */
export interface ProcessInfo {
  readonly pid: number;
  readonly filename: string;
  readonly threads: number;
  readonly args: readonly unknown[];
}

/** The fields of v3.0.1 `getCurrentWork()` the suite uses to avoid restarting work. */
export interface CurrentWorkView {
  readonly type: string;
  readonly factionName?: string;
  readonly factionWorkType?: string;
  readonly crimeType?: string;
}

/** The v3.0.1 Singularity API subset (requires Source-File 4 in the real game). */
export interface CloudPort {
  getServerNames(): string[];
  getServerCost(ram: number): number;
  purchaseServer(hostname: string, ram: number): string;
  getServerLimit(): number;
  getRamLimit(): number;
}

export interface SingularityPort {
  /**
   * v3.0.1 exposes this only as `ns.singularity.getOwnedAugmentations`.
   * There is no top-level `ns.getOwnedAugmentations`; calling one on the real
   * game is a TypeError. `purchased` includes installed plus purchased but not
   * yet installed augmentations.
   */
  getOwnedAugmentations(purchased?: boolean): string[];
  /**
   * v3.0.1 `checkFactionInvitations`: triggers the game's invitation check and
   * returns the factions whose invite requirements are currently met (an
   * outstanding, unjoined invitation). There is no `getFactionInvitations` in
   * v3.0.1.
   */
  checkFactionInvitations(): string[];
  getFactionRep(name: string): number;
  getFactionFavor(name: string): number;
  /** Donate money to a joined faction for reputation; false when the game refuses. */
  donateToFaction(name: string, amount: number): boolean;
  getAugmentationsFromFaction(name: string): string[];
  getAugmentationPrice(name: string): number;
  getAugmentationRepReq(name: string): number;
  getAugmentationPrereq(name: string): string[];
  /** Join an invited faction. v3.0.1 requires membership before work or purchase. */
  joinFaction(name: string): boolean;
  workForFaction(name: string, type: string): boolean;
  /** Commit a crime; cancels any current regular work. Returns its attempt time in ms. */
  commitCrime(crime: string, focus?: boolean): number;
  /** Stop the player's current action; returns false when idle. */
  stopAction(): boolean;
  purchaseAugmentation(faction: string, name: string): boolean;
  /** Current player work. Calling workForFaction again restarts progress, so the executor compares this first. */
  getCurrentWork(): CurrentWorkView | null;
  installAugmentations(callback?: string): void;
  /** Buy the TOR router so the darkweb can be reached. */
  purchaseTor(): boolean;
  /** Buy a program from the darkweb; it is installed on home as a file. */
  purchaseProgram(program: string): boolean;
  /** v3.0.1 moved the home-RAM upgrade here; it is Source-File 4 locked. */
  getUpgradeHomeRamCost(): number;
  upgradeHomeRam(): boolean;
  /**
   * Destroy the current BitNode. v3.0.1
   * `destroyW0r1dD43m0n(nextBN, callbackScript?, bitNodeOptions?)` returns
   * `void`: it marks `w0r1d_d43m0n` backdoored and calls `enterBitNode`, which
   * resets the run and can kill the calling script. Durable completion state
   * must therefore be written before the call, not after it. `nextBN` is the
   * BitNode to enter afterwards.
   */
  destroyW0r1dD43m0n(nextBN: number, callbackScript?: string, bitNodeOptions?: unknown): void;
}

export interface NsPort {
  /** Script arguments for the running script (the game calls main(ns) only). */
  readonly args: readonly unknown[];
  // Reads. Only observe.ts may call these in the decision path.
  getPlayer(): PlayerInfo;
  /** Favor a faction requires before donations are unlocked (v3.0.1 top-level API). */
  getFavorToDonate(): number;
  getHackingLevel(): number;
  /**
   * The only reset/BitNode read. `main.ts` uses it to decide sleeve access
   * before launching the sleeves worker, without touching `ns.sleeve`.
   */
  getResetInfo(): ResetInfoView;
  /**
   * v3.0.1 getBitNodeMultipliers() (4 GB; requires Source-File 5 or BN5).
   * Optional so callers can fall back to the campaign profile when locked.
   */
  getBitNodeMultipliers?(): Readonly<Record<string, number>>;
  getServer(host: string): ServerInfo;
  getServerMaxRam(host: string): number;
  scan(host?: string): string[];
  /**
   * v3.0.1 `ns.ls(host, substring?)`: every file name on the host, sorted.
   * The substring is matched as `("/" + filename).includes(substring)`, so
   * `.cct` finds coding contracts. The contracts module is the only caller.
   */
  ls(host?: string, filter?: string): string[];
  fileExists(path: string, host?: string): boolean;

  // Hacking analyzers. `formulas` is unavailable in BN1; these are the
  // documented cheap analyzers the economy sizes batches from.
  hackAnalyze(host: string): number;
  hackAnalyzeSecurity(threads: number): number;
  growthAnalyze(host: string, multiplier: number): number;
  growthAnalyzeSecurity(threads: number): number;
  weakenAnalyze(threads: number): number;
  getHackTime(host: string): number;
  getGrowTime(host: string): number;
  getWeakenTime(host: string): number;

  // Scripts. Workers are separate, tiny scripts.
  exec(
    script: string,
    host: string,
    threads?: number | { readonly threads?: number },
    ...args: unknown[]
  ): number;
  run(script: string, threads?: number | { readonly threads?: number }, ...args: unknown[]): number;
  scp(files: string | string[], destination: string, source?: string): boolean;
  ps(host?: string): ProcessInfo[];
  getScriptRam(script: string, host?: string): number;
  kill(pid: number): boolean;

  // Purchased capacity. v3.0.0 moved all cloud-server APIs under `ns.cloud`;
  // the old top-level getPurchasedServers/purchaseServer no longer exist.
  cloud: CloudPort;

  // Files. The suite writes only /data/*.json on home.
  read(path: string): string;
  /**
   * v3.0.1 `ns.write`: `mode` defaults to "a", so every overwrite site must
   * pass "w" explicitly. Appends are only for the run recorder.
   */
  write(path: string, data: string, mode?: "w" | "a"): void;

  // Output.
  print(...args: unknown[]): void;
  tprint(...args: unknown[]): void;

  // The faction/augmentation namespace (v3.0.1).
  singularity: SingularityPort;

  // The stock-market namespace (v3.0.1 `ns.stock`). The suite never touches
  // another stock surface: `stocks/observe.ts` is the only reader,
  // `stocks/execute.ts` the only trade writer and `stocks/access.ts` the only
  // access-ladder writer. A module without access no-ops.
  stock: StockPort;

  // The Hacknet namespace (v3.0.1 `ns.hacknet`). `hacknet/observe.ts` is the
  // observation reader and `hacknet/execute.ts` the only writer; execution
  // re-reads live costs and, on a refused hash entry, live hash state. A
  // disabled module makes zero calls.
  hacknet: HacknetPort;

  /**
   * The coding-contract namespace (v3.0.1 `ns.codingcontract`). It must never
   * be referenced from `main.ts`'s import graph: contracts run in the separate
   * worker so `main.ts` does not pay the `attempt` RAM cost.
   */
  codingcontract: ContractPort;

  // Writes. Only act.ts may call these.
  nuke(host: string): boolean;
  brutessh(host: string): boolean;
  ftpcrack(host: string): boolean;
  relaysmtp(host: string): boolean;
  httpworm(host: string): boolean;
  sqlinject(host: string): boolean;
  hack(host: string, options?: HackOptions): Promise<number>;
  grow(host: string, options?: HackOptions): Promise<number>;
  weaken(host: string, options?: HackOptions): Promise<number>;
  sleep(ms: number): Promise<void>;
}

/** The subset needed to load and persist the ledger. */
export interface LedgerIo {
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  /** Optional so tiny test IO objects can still load/persist ledgers. */
  fileExists?(path: string, host?: string): boolean;
}
