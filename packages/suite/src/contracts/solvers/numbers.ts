/**
 * Number-theory contracts: Find Largest Prime Factor, Total Ways to Sum (I/II),
 * Total Number of Primes, Square Root.
 */
import { PROBLEM_CONSTANTS } from "./constants";
import { asInteger, asNumberArray, asPair, ContractDataError } from "./input";

export function findLargestPrimeFactor(data: unknown): number {
  let n = asInteger(data);
  if (n < PROBLEM_CONSTANTS.smallestPrime) {
    throw new ContractDataError("an integer ≥ 2", data);
  }
  let largest = 1;
  for (let factor = PROBLEM_CONSTANTS.smallestPrime; factor * factor <= n; factor++) {
    while (n % factor === 0) {
      largest = factor;
      n /= factor;
    }
  }
  return n > 1 ? n : largest;
}

/** Ways to write `target` as a sum of at least two positive integers. */
export function totalWaysToSum(data: unknown): number {
  const target = asInteger(data);
  const parts = [];
  for (let part = 1; part < target; part++) parts.push(part);
  return countCoinWays(target, parts);
}

/** Ways to write `[target, parts]`'s target as a sum of the given parts (unbounded). */
export function totalWaysToSumII(data: unknown): number {
  const [targetRaw, partsRaw] = asPair(data);
  return countCoinWays(asInteger(targetRaw), asNumberArray(partsRaw));
}

function countCoinWays(target: number, parts: readonly number[]): number {
  const ways = new Array<number>(target + 1).fill(0);
  ways[0] = 1;
  for (const part of parts) {
    for (let sum = part; sum <= target; sum++) {
      ways[sum] += ways[sum - part];
    }
  }
  return ways[target];
}

/** Count of primes in the inclusive range `[low, high]` (segmented sieve). */
export function totalPrimesInRange(data: unknown): number {
  const [lowRaw, highRaw] = asPair(data);
  const low = Math.max(PROBLEM_CONSTANTS.smallestPrime, asInteger(lowRaw));
  const high = asInteger(highRaw);
  if (high < low) return 0;

  const root = Math.floor(Math.sqrt(high));
  const smallComposite = new Uint8Array(root + 1);
  const composite = new Uint8Array(high - low + 1);
  for (let p = PROBLEM_CONSTANTS.smallestPrime; p <= root; p++) {
    if (smallComposite[p]) continue;
    for (let m = p * p; m <= root; m += p) smallComposite[m] = 1;
    const first = Math.max(p * p, Math.ceil(low / p) * p);
    for (let m = first; m <= high; m += p) composite[m - low] = 1;
  }
  let count = 0;
  for (const flag of composite) if (!flag) count++;
  return count;
}

/**
 * The integer nearest to √n for a ~200-digit BigInt. Data arrives as a bigint
 * in game (or its decimal string in fixtures); the answer is the decimal string,
 * which `attempt` converts with `BigInt()` (SquareRoot.ts convertAnswer).
 */
export function squareRoot(data: unknown): string {
  let n: bigint;
  if (typeof data === "bigint") {
    n = data;
  } else if (typeof data === "string" && /^\d+$/.test(data)) {
    n = BigInt(data);
  } else {
    throw new ContractDataError("a non-negative BigInt", data);
  }
  if (n < 2n) return n.toString();

  // Newton's method from an upper bound converges to ⌊√n⌋.
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const next = (x + n / x) >> 1n;
    if (next >= x) break;
    x = next;
  }
  // round(√n) = x for n ∈ [x² − x + 1, x² + x + 1); here n ≥ x², so round up iff n > x² + x.
  return (n > x * x + x ? x + 1n : x).toString();
}
