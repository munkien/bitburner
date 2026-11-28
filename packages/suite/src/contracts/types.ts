/**
 * Coding-contract (A5) types.
 *
 * `ContractPort` is the only `ns.codingcontract` surface the suite may use
 * (spec § 3, research note § Coding contracts). It is deliberately kept out of
 * `main.ts`'s import graph: contracts run in `contracts/worker.ts` so the
 * main script does not pay the 10 GB `attempt` RAM cost.
 */

/**
 * The 30 `CodingContractName` members in bitburner-src v3.0.1
 * (`src/CodingContract/Enums.ts`). A registry test pins this list against
 * `SOLVERS`, and the fake's `getContractTypes()` returns it.
 */
export const CONTRACT_TYPE_NAMES = [
  "Find Largest Prime Factor",
  "Subarray with Maximum Sum",
  "Total Ways to Sum",
  "Total Ways to Sum II",
  "Spiralize Matrix",
  "Array Jumping Game",
  "Array Jumping Game II",
  "Merge Overlapping Intervals",
  "Generate IP Addresses",
  "Algorithmic Stock Trader I",
  "Algorithmic Stock Trader II",
  "Algorithmic Stock Trader III",
  "Algorithmic Stock Trader IV",
  "Minimum Path Sum in a Triangle",
  "Unique Paths in a Grid I",
  "Unique Paths in a Grid II",
  "Shortest Path in a Grid",
  "Sanitize Parentheses in Expression",
  "Find All Valid Math Expressions",
  "HammingCodes: Integer to Encoded Binary",
  "HammingCodes: Encoded Binary to Integer",
  "Proper 2-Coloring of a Graph",
  "Compression I: RLE Compression",
  "Compression II: LZ Decompression",
  "Compression III: LZ Compression",
  "Encryption I: Caesar Cipher",
  "Encryption II: Vigenère Cipher",
  "Square Root",
  "Total Number of Primes",
  "Largest Rectangle in a Matrix",
] as const;

export type ContractTypeName = (typeof CONTRACT_TYPE_NAMES)[number];

/** One `.cct` file found on a host. */
export interface ContractFile {
  readonly host: string;
  readonly file: string;
  readonly type: string;
  readonly triesRemaining: number;
}

/** One per-contract result of a scan cycle. */
export type ContractOutcome =
  | {
      readonly status: "solved";
      readonly host: string;
      readonly file: string;
      readonly type: string;
      readonly reward: string;
    }
  | {
      readonly status: "failed";
      readonly host: string;
      readonly file: string;
      readonly type: string;
      readonly reason: string;
    }
  | {
      readonly status: "skipped";
      readonly host: string;
      readonly file: string;
      readonly type: string;
      readonly reason: string;
    };

/** One record in the durable `/data/contracts.json` skip set. */
export interface SkippedContract {
  readonly host: string;
  readonly file: string;
  readonly type: string;
  readonly reason: string;
  readonly at: number;
}

/** The summary of the most recent worker cycle. */
export interface ContractsCycleSummary {
  readonly at: number;
  readonly scanned: number;
  readonly attempted: number;
  readonly solved: number;
  readonly failed: number;
  readonly skippedUnknown: number;
  readonly rewards: readonly string[];
}

/** The complete `/data/contracts.json` shape (spec § 6). */
export interface ContractsStatus {
  readonly version: 1;
  readonly skipped: readonly SkippedContract[];
  readonly lastCycle: ContractsCycleSummary;
}

/**
 * The exact v3.0.1 `ns.codingcontract` subset the worker may call.
 *
 * `attempt` returns the reward string on success and `""` on a wrong answer;
 * an answer with the wrong format throws before a try is consumed. A contract
 * self-destructs when its tries reach the per-type maximum.
 */
export interface ContractPort {
  getContractType(file: string, host?: string): string;
  getData(file: string, host?: string): unknown;
  getNumTriesRemaining(file: string, host?: string): number;
  attempt(answer: unknown, file: string, host?: string): string;
  getContractTypes(): string[];
}

/** One `.cct` file location, before any contract read. */
export interface ContractLocation {
  readonly host: string;
  readonly file: string;
}

/**
 * The narrow NS surface the contracts worker uses. The real game `NS` and the
 * fake both satisfy it structurally; `main.ts` never sees `codingcontract`.
 */
export interface ContractsNs {
  scan(host?: string): string[];
  ls(host?: string, filter?: string): string[];
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  print(...args: unknown[]): void;
  codingcontract: ContractPort;
}

/** The worker's in-memory state between cycles: the durable skip set. */
export interface ContractsState {
  readonly skipped: readonly SkippedContract[];
}

/** Everything one worker cycle did (spec § 7.5). */
export interface ContractsCycle {
  readonly outcomes: readonly ContractOutcome[];
  readonly state: ContractsState;
  readonly summary: ContractsCycleSummary;
  /** Every line printed this cycle, in order. */
  readonly lines: readonly string[];
}
