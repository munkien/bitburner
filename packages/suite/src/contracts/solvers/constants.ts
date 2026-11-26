/**
 * Problem-definition constants for the coding-contract solvers.
 *
 * These are not tunables: they are part of each contract's statement (for
 * example, an IPv4 octet is 0–255 and Hamming parity bits sit at powers of
 * two). Every entry H4 adds must carry a citation to the pinned v3.0.1 source
 * file and line/function.
 *
 * Kept empty-but-typed so H1 can pin the file and its C1 pragma before the
 * solver implementations land.
 *
 * @c1-allow-thresholds — intentionally holds problem-definition constants.
 */
export interface ProblemConstants {
  readonly [name: string]: number;
}

export const PROBLEM_CONSTANTS: ProblemConstants = {};
