/**
 * Problem-definition constants for the coding-contract solvers.
 *
 * These are not tunables: they are part of each contract's statement (for
 * example, an IPv4 octet is 0–255 and an LZ chunk holds at most 9 symbols).
 * Every entry cites the pinned bitburner-src v3.0.1 file and function it is
 * transcribed from.
 *
 * @c1-allow-thresholds — intentionally holds problem-definition constants.
 */
export interface ProblemConstants {
  readonly [name: string]: number;
}

export const PROBLEM_CONSTANTS = {
  /** Highest IPv4 octet value — `contracts/GenerateIPAddresses.ts` getAnswer (`A <= 255`). */
  ipOctetMax: 255,
  /** Octets per IPv4 address — `contracts/GenerateIPAddresses.ts` getAnswer (four nested loops a,b,c,d). */
  ipOctetCount: 4,
  /** Most digits in one octet — `contracts/GenerateIPAddresses.ts` getAnswer (`a <= 3`). */
  ipOctetMaxDigits: 3,
  /** Longest run one RLE pair may encode — `contracts/Compression.ts` RLE getAnswer (`count < 9`). */
  rleMaxRun: 9,
  /** Longest literal/back-reference chunk and largest offset — `contracts/Compression.ts` comprLZEncode/comprLZDecode (`> 9`). */
  lzMaxChunk: 9,
  /** Letters in the cipher alphabet — `contracts/Encryption.ts` getAnswer (`% 26`). */
  alphabetSize: 26,
  /** Char code of "A" — `contracts/Encryption.ts` getAnswer (`- 65`). */
  upperA: 65,
  /** Transactions allowed in Stock Trader III — `contracts/AlgorithmicStockTrader.ts` III desc ("at most two transactions"). */
  stockTraderIIITransactions: 2,
  /** Number base of Hamming bit strings — `contracts/HammingCode.ts` HammingDecode (`parseInt(ans, 2)`). */
  binaryRadix: 2,
  /** Smallest prime — `contracts/TotalPrimesInRange.ts` primeSieve (`if (low < 2) low = 2`). */
  smallestPrime: 2,
} as const satisfies ProblemConstants;
