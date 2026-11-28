/**
 * Solver registry: one pure solver per v3.0.1 coding-contract type (spec § 4.3).
 *
 * Each solver takes the contract's raw `getData` value and returns an answer in
 * the type's native format (number, string, string[], number[][] …), which
 * `attempt` accepts as-is. A solver throws on data of the wrong shape so the
 * runtime skips the contract instead of guessing. Every solver is proven
 * against the game-generated fixture `testing/data/contracts-v3.0.1.json`.
 */
import type { ContractTypeName } from "../types";
import {
  algorithmicStockTraderI,
  algorithmicStockTraderII,
  algorithmicStockTraderIII,
  algorithmicStockTraderIV,
  arrayJumpingGame,
  arrayJumpingGameII,
  mergeOverlappingIntervals,
  minimumPathSumInATriangle,
  subarrayWithMaximumSum,
} from "./arrays";
import {
  compressionIILZDecompression,
  compressionIIILZCompression,
  compressionIRLECompression,
  hammingEncodedBinaryToInteger,
  hammingIntegerToEncodedBinary,
  proper2ColoringOfAGraph,
} from "./encoding";
import {
  largestRectangleInAMatrix,
  shortestPathInAGrid,
  spiralizeMatrix,
  uniquePathsInAGridI,
  uniquePathsInAGridII,
} from "./grids";
import {
  findLargestPrimeFactor,
  squareRoot,
  totalPrimesInRange,
  totalWaysToSum,
  totalWaysToSumII,
} from "./numbers";
import {
  encryptionICaesarCipher,
  encryptionIIVigenereCipher,
  findAllValidMathExpressions,
  generateIPAddresses,
  sanitizeParenthesesInExpression,
} from "./strings";

export type { ContractTypeName } from "../types";

export type Solver = (data: unknown) => unknown;

export const SOLVERS: Readonly<Record<ContractTypeName, Solver>> = Object.freeze({
  "Find Largest Prime Factor": findLargestPrimeFactor,
  "Subarray with Maximum Sum": subarrayWithMaximumSum,
  "Total Ways to Sum": totalWaysToSum,
  "Total Ways to Sum II": totalWaysToSumII,
  "Spiralize Matrix": spiralizeMatrix,
  "Array Jumping Game": arrayJumpingGame,
  "Array Jumping Game II": arrayJumpingGameII,
  "Merge Overlapping Intervals": mergeOverlappingIntervals,
  "Generate IP Addresses": generateIPAddresses,
  "Algorithmic Stock Trader I": algorithmicStockTraderI,
  "Algorithmic Stock Trader II": algorithmicStockTraderII,
  "Algorithmic Stock Trader III": algorithmicStockTraderIII,
  "Algorithmic Stock Trader IV": algorithmicStockTraderIV,
  "Minimum Path Sum in a Triangle": minimumPathSumInATriangle,
  "Unique Paths in a Grid I": uniquePathsInAGridI,
  "Unique Paths in a Grid II": uniquePathsInAGridII,
  "Shortest Path in a Grid": shortestPathInAGrid,
  "Sanitize Parentheses in Expression": sanitizeParenthesesInExpression,
  "Find All Valid Math Expressions": findAllValidMathExpressions,
  "HammingCodes: Integer to Encoded Binary": hammingIntegerToEncodedBinary,
  "HammingCodes: Encoded Binary to Integer": hammingEncodedBinaryToInteger,
  "Proper 2-Coloring of a Graph": proper2ColoringOfAGraph,
  "Compression I: RLE Compression": compressionIRLECompression,
  "Compression II: LZ Decompression": compressionIILZDecompression,
  "Compression III: LZ Compression": compressionIIILZCompression,
  "Encryption I: Caesar Cipher": encryptionICaesarCipher,
  "Encryption II: Vigenère Cipher": encryptionIIVigenereCipher,
  "Square Root": squareRoot,
  "Total Number of Primes": totalPrimesInRange,
  "Largest Rectangle in a Matrix": largestRectangleInAMatrix,
});

/** The solver for a type name reported by the game, or undefined for an unknown type. */
export function solverFor(type: string): Solver | undefined {
  return Object.prototype.hasOwnProperty.call(SOLVERS, type)
    ? SOLVERS[type as ContractTypeName]
    : undefined;
}
