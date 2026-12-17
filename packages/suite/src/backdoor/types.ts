/**
 * Automated backdoor installation types.
 *
 * The worker connects the game terminal from home along the shortest scanned
 * path to every eligible rooted server and calls `singularity.installBackdoor`.
 * The narrow NS surface below is the only game API it needs; `main.ts` and the
 * orchestrator only read process/RAM state for the launcher.
 */

/** The server fields the backdoor planner reads from `ns.getServer`. */
export interface BackdoorServerInfo {
  readonly hostname: string;
  readonly hasAdminRights: boolean;
  readonly purchasedByPlayer: boolean;
  readonly requiredHackingSkill: number;
  readonly backdoorInstalled?: boolean;
}

/** v3.0.1 singularity methods used to move the terminal and install a backdoor. */
export interface BackdoorSingularityPort {
  connect(host: string): boolean;
  installBackdoor(): Promise<void>;
}

/** One graph traversal step: a hop from the previous server (home for the first). */
export interface BackdoorTarget {
  readonly hostname: string;
  readonly requiredHackingSkill: number;
  /** Hops after home, in connection order: `["mid", "target"]`. */
  readonly route: readonly string[];
}

export interface BackdoorCycleSummary {
  readonly at: number;
  readonly scanned: number;
  readonly eligible: number;
  readonly installed: readonly string[];
  readonly failed: readonly string[];
  readonly remaining: readonly string[];
  readonly warnings: readonly string[];
}

export interface BackdoorStatusRecord {
  readonly state: "running" | "idle";
  readonly scanned: number;
  readonly eligible: number;
  readonly installed: readonly string[];
  readonly failed: readonly string[];
  readonly remaining: readonly string[];
  readonly lastCycleAt: number;
}

/** `/data/backdoor.json` (version 1). */
export interface BackdoorStatus {
  readonly version: 1;
  readonly status: BackdoorStatusRecord;
}

export interface BackdoorCycleNs {
  scan(host?: string): string[];
  getServer(host: string): BackdoorServerInfo;
  getHackingLevel(): number;
  singularity: BackdoorSingularityPort;
  print(...args: unknown[]): void;
}

export interface BackdoorCycleOptions {
  /** Called before each target; returning false stops the cycle (hot disable). */
  readonly isEnabled?: () => boolean;
}

export interface BackdoorWorkerNs extends BackdoorCycleNs {
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  sleep(ms: number): Promise<void>;
}
