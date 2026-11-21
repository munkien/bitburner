/**
 * The narrow `NS` surface the orchestrator uses.
 *
 * Both the real game `NS` and the mock harness satisfy this structurally, so
 * the same code runs in a simulated day and in the game. Adding a member here
 * is the only way to widen the orchestrator's access to the game.
 */

export interface PlayerInfo {
  readonly money: number;
  readonly skills: { readonly hacking: number };
  readonly programs: readonly string[];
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
}

export interface HackOptions {
  readonly threads?: number;
  readonly additionalMsec?: number;
}

export interface NsPort {
  // Reads. Only observe.ts may call these in the decision path.
  getPlayer(): PlayerInfo;
  getHackingLevel(): number;
  getServer(host: string): ServerInfo;
  scan(host?: string): string[];
  getFactionInvitations(): string[];
  getFactionRep(name: string): number;
  getFactionFavor(name: string): number;
  getAugmentationsFromFaction(name: string): string[];
  getAugmentationPrice(name: string): number;
  getAugmentationRepReq(name: string): number;
  getAugmentationPrereq(name: string): string[];
  getOwnedAugmentations(purchased?: boolean): string[];

  // Files. The suite writes only /data/*.json on home.
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;

  // Output.
  print(...args: unknown[]): void;
  tprint(...args: unknown[]): void;

  // Writes. Only act.ts may call these.
  workForFaction(name: string, type: string): boolean;
  purchaseAugmentation(faction: string, name: string): boolean;
  installAugmentations(callback?: string): void;
  nuke(host: string): boolean;
  brutessh(host: string): boolean;
  ftpcrack(host: string): boolean;
  relaysmtp(host: string): boolean;
  httpworm(host: string): boolean;
  sqlinject(host: string): boolean;
  hack(host: string, options?: HackOptions): Promise<number>;
  sleep(ms: number): Promise<void>;
}

/** The subset needed to load and persist the ledger. */
export interface LedgerIo {
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
}
