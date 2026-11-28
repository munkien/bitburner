/**
 * Array contracts: Subarray with Maximum Sum, Array Jumping Game (I/II),
 * Merge Overlapping Intervals, the four Algorithmic Stock Traders, and
 * Minimum Path Sum in a Triangle.
 */
import { PROBLEM_CONSTANTS } from "./constants";
import { asInteger, asMatrix, asNumberArray, asPair, ContractDataError } from "./input";

export function subarrayWithMaximumSum(data: unknown): number {
  const values = asNumberArray(data);
  if (values.length === 0) throw new ContractDataError("a non-empty array", data);
  let best = values[0];
  let current = values[0];
  for (let i = 1; i < values.length; i++) {
    current = Math.max(values[i], current + values[i]);
    best = Math.max(best, current);
  }
  return best;
}

/** 1 if the last index is reachable from index 0, else 0. */
export function arrayJumpingGame(data: unknown): 0 | 1 {
  const jumps = asNumberArray(data);
  let reach = 0;
  for (let i = 0; i < jumps.length && i <= reach; i++) {
    reach = Math.max(reach, i + jumps[i]);
  }
  return reach >= jumps.length - 1 ? 1 : 0;
}

/** Fewest jumps to reach the last index, or 0 when it is unreachable. */
export function arrayJumpingGameII(data: unknown): number {
  const jumps = asNumberArray(data);
  const last = jumps.length - 1;
  let count = 0;
  let windowEnd = 0;
  let farthest = 0;
  for (let i = 0; i < last; i++) {
    farthest = Math.max(farthest, i + jumps[i]);
    if (i === windowEnd) {
      if (farthest <= i) return 0;
      count++;
      windowEnd = farthest;
      if (windowEnd >= last) break;
    }
  }
  return count;
}

export function mergeOverlappingIntervals(data: unknown): [number, number][] {
  const intervals = asMatrix(data).map((pair): [number, number] => {
    if (pair.length !== 2) throw new ContractDataError("[start, end] pairs", data);
    return [pair[0], pair[1]];
  });
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of intervals) {
    const top = merged[merged.length - 1];
    if (top !== undefined && start <= top[1]) {
      top[1] = Math.max(top[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** Best profit from at most `k` buy→sell transactions. */
function maxProfit(k: number, prices: readonly number[]): number {
  const days = prices.length;
  if (days <= 1 || k <= 0) return 0;
  // With at least one transaction per rising pair available, take every rise.
  if (2 * k >= days) {
    let total = 0;
    for (let i = 1; i < prices.length; i++) total += Math.max(0, prices[i] - prices[i - 1]);
    return total;
  }
  const hold = new Array<number>(k + 1).fill(-Infinity);
  const sold = new Array<number>(k + 1).fill(0);
  for (const p of prices) {
    for (let t = k; t > 0; t--) {
      sold[t] = Math.max(sold[t], hold[t] + p);
      hold[t] = Math.max(hold[t], sold[t - 1] - p);
    }
  }
  return sold[k];
}

export function algorithmicStockTraderI(data: unknown): number {
  return maxProfit(1, asNumberArray(data));
}

export function algorithmicStockTraderII(data: unknown): number {
  const prices = asNumberArray(data);
  return maxProfit(prices.length, prices);
}

export function algorithmicStockTraderIII(data: unknown): number {
  return maxProfit(PROBLEM_CONSTANTS.stockTraderIIITransactions, asNumberArray(data));
}

export function algorithmicStockTraderIV(data: unknown): number {
  const [k, prices] = asPair(data);
  return maxProfit(asInteger(k), asNumberArray(prices));
}

export function minimumPathSumInATriangle(data: unknown): number {
  const triangle = asMatrix(data);
  let below = triangle[triangle.length - 1].slice();
  for (let row = triangle.length - 2; row >= 0; row--) {
    const current = triangle[row];
    if (below.length !== current.length + 1) throw new ContractDataError("a triangle", data);
    below = current.map((value, i) => value + Math.min(below[i], below[i + 1]));
  }
  return below[0];
}
