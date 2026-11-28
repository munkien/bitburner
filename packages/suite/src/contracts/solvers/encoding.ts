/**
 * Encoding contracts: HammingCodes (both directions), Compression I–III, and
 * Proper 2-Coloring of a Graph.
 */
import { PROBLEM_CONSTANTS } from "./constants";
import { asInteger, asMatrix, asPair, asString, ContractDataError } from "./input";

const isPowerOfTwo = (i: number): boolean => (i & (i - 1)) === 0;

/**
 * Extended Hamming encoding as the game defines it: data bits most-significant
 * first at every non-power-of-two index from 1, parity bits at powers of two so
 * the XOR of set indices is 0, and an overall-parity bit at index 0.
 */
export function hammingIntegerToEncodedBinary(data: unknown): string {
  const value = asInteger(data);
  if (value < 0) throw new ContractDataError("a non-negative integer", data);
  const dataBits = value.toString(PROBLEM_CONSTANTS.binaryRadix).split("").map(Number);
  const bits: number[] = [0];
  for (let i = 1, next = 0; next < dataBits.length; i++) {
    bits[i] = isPowerOfTwo(i) ? 0 : dataBits[next++];
  }
  let syndrome = 0;
  bits.forEach((bit, i) => {
    if (bit) syndrome ^= i;
  });
  for (let p = 1; p < bits.length; p <<= 1) {
    bits[p] = syndrome & p ? 1 : 0;
  }
  bits[0] = bits.reduce((sum, bit) => sum + bit, 0) % PROBLEM_CONSTANTS.binaryRadix;
  return bits.join("");
}

/** Corrects at most one flipped bit and returns the decimal value of the data bits. */
export function hammingEncodedBinaryToInteger(data: unknown): number {
  const encoded = asString(data);
  if (!/^[01]+$/.test(encoded)) throw new ContractDataError("a bit string", data);
  const bits = encoded.split("").map(Number);
  let syndrome = 0;
  bits.forEach((bit, i) => {
    if (bit) syndrome ^= i;
  });
  if (syndrome > 0 && syndrome < bits.length) bits[syndrome] ^= 1;
  const dataBits = bits.filter((_, i) => i > 0 && !isPowerOfTwo(i)).join("");
  return parseInt(dataBits, PROBLEM_CONSTANTS.binaryRadix);
}

/** Run-length encoding with runs capped at 9 ("aaa" → "3a"). */
export function compressionIRLECompression(data: unknown): string {
  const plain = asString(data);
  let out = "";
  for (let i = 0; i < plain.length;) {
    let run = 1;
    while (run < PROBLEM_CONSTANTS.rleMaxRun && plain[i + run] === plain[i]) run++;
    out += `${run}${plain[i]}`;
    i += run;
  }
  return out;
}

/** Decodes the game's LZ variant (alternating literal and back-reference chunks). */
export function compressionIILZDecompression(data: unknown): string {
  const compressed = asString(data);
  let plain = "";
  let literal = true;
  for (let i = 0; i < compressed.length; literal = !literal) {
    const length = Number(compressed[i]);
    if (!Number.isInteger(length)) throw new ContractDataError("an LZ-encoded string", data);
    if (literal) {
      plain += compressed.slice(i + 1, i + 1 + length);
      i += 1 + length;
    } else if (length === 0) {
      i += 1;
    } else {
      const offset = Number(compressed[i + 1]);
      if (!Number.isInteger(offset) || offset < 1 || offset > plain.length) {
        throw new ContractDataError("an LZ-encoded string", data);
      }
      for (let j = 0; j < length; j++) plain += plain[plain.length - offset];
      i += 2;
    }
  }
  return plain;
}

/**
 * Shortest encoding in the game's LZ variant. Dynamic programme over positions:
 * `lit[i]` is the best length having produced `plain[0, i)` with a literal chunk
 * next, `ref[i]` the same with a back-reference chunk next.
 */
export function compressionIIILZCompression(data: unknown): string {
  const plain = asString(data);
  const n = plain.length;
  const max = PROBLEM_CONSTANTS.lzMaxChunk;
  type Step = { readonly prev: number; readonly prevKind: "lit" | "ref"; readonly chunk: string };
  const lit = new Array<number>(n + 1).fill(Infinity);
  const ref = new Array<number>(n + 1).fill(Infinity);
  const litStep = new Array<Step | undefined>(n + 1);
  const refStep = new Array<Step | undefined>(n + 1);
  lit[0] = 0;

  for (let i = 0; i <= n; i++) {
    // Zero-length chunks switch the next chunk kind without consuming input.
    if (ref[i] + 1 < lit[i]) {
      lit[i] = ref[i] + 1;
      litStep[i] = { prev: i, prevKind: "ref", chunk: "0" };
    }
    if (lit[i] + 1 < ref[i]) {
      ref[i] = lit[i] + 1;
      refStep[i] = { prev: i, prevKind: "lit", chunk: "0" };
    }
    for (let len = 1; len <= max && i + len <= n; len++) {
      if (lit[i] + 1 + len < ref[i + len]) {
        ref[i + len] = lit[i] + 1 + len;
        refStep[i + len] = { prev: i, prevKind: "lit", chunk: `${len}${plain.slice(i, i + len)}` };
      }
    }
    for (let offset = 1; offset <= Math.min(max, i); offset++) {
      for (let len = 1; len <= max && i + len <= n; len++) {
        if (plain[i + len - 1] !== plain[i + len - 1 - offset]) break;
        if (ref[i] + 2 < lit[i + len]) {
          lit[i + len] = ref[i] + 2;
          litStep[i + len] = { prev: i, prevKind: "ref", chunk: `${len}${offset}` };
        }
      }
    }
  }

  const chunks: string[] = [];
  let kind: "lit" | "ref" = lit[n] <= ref[n] ? "lit" : "ref";
  for (let i = n; !(i === 0 && kind === "lit");) {
    const step = kind === "lit" ? litStep[i] : refStep[i];
    if (step === undefined) throw new Error("LZ compression: broken back-pointer chain");
    chunks.push(step.chunk);
    i = step.prev;
    kind = step.prevKind;
  }
  return chunks.reverse().join("");
}

/** `[vertexCount, edges]` → a 0/1 colouring with no edge inside one colour, or [] if none exists. */
export function proper2ColoringOfAGraph(data: unknown): (0 | 1)[] {
  const [countRaw, edgesRaw] = asPair(data);
  const count = asInteger(countRaw);
  const edges = Array.isArray(edgesRaw) && edgesRaw.length === 0 ? [] : asMatrix(edgesRaw);
  const neighbours = Array.from({ length: count }, () => [] as number[]);
  for (const edge of edges) {
    const [a, b] = edge;
    if (edge.length !== 2 || !(a >= 0 && a < count && b >= 0 && b < count)) {
      throw new ContractDataError("edges between existing vertices", edgesRaw);
    }
    neighbours[a].push(b);
    neighbours[b].push(a);
  }
  const colour = new Array<0 | 1 | undefined>(count).fill(undefined);
  for (let start = 0; start < count; start++) {
    if (colour[start] !== undefined) continue;
    colour[start] = 0;
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      for (const u of neighbours[v]) {
        if (colour[u] === undefined) {
          colour[u] = colour[v] === 0 ? 1 : 0;
          queue.push(u);
        } else if (colour[u] === colour[v]) {
          return [];
        }
      }
    }
  }
  return colour as (0 | 1)[];
}
