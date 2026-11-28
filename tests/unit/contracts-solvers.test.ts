import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_TYPE_NAMES,
  type ContractTypeName,
} from "../../packages/suite/src/contracts/types";
import { SOLVERS, solverFor } from "../../packages/suite/src/contracts/solvers";

/**
 * Criterion 5: every solver's answer is accepted for every game-generated
 * fixture instance. The fixture comes from `tools/gen-contract-fixtures.mjs`,
 * which runs the game's own generate/getData/getAnswer (spec § 13).
 */

interface FixtureInstance {
  readonly data: unknown;
  readonly answer: unknown;
  readonly reference?: { readonly shortestLength?: number | null; readonly colorable?: boolean };
}
interface Fixture {
  readonly header: { readonly source: string; readonly seed: number; readonly generator: string };
  readonly types: Record<
    string,
    { readonly numTries: number; readonly instances: FixtureInstance[] }
  >;
}

const fixtureUrl = new URL(
  "../../packages/suite/src/testing/data/contracts-v3.0.1.json",
  import.meta.url,
);
const fixture = JSON.parse(readFileSync(fixtureUrl, "utf8")) as Fixture;
const generatorSource = readFileSync(
  new URL("../../tools/gen-contract-fixtures.mjs", import.meta.url),
  "utf8",
);

/** Transcribed verbatim from bitburner-src v3.0.1 `src/CodingContract/contracts/Compression.ts` comprLZDecode. */
function gameLZDecode(compr: string): string | null {
  let plain = "";
  for (let i = 0; i < compr.length;) {
    const literal_length = compr.charCodeAt(i) - 0x30;
    if (literal_length < 0 || literal_length > 9 || i + 1 + literal_length > compr.length) {
      return null;
    }
    plain += compr.substring(i + 1, i + 1 + literal_length);
    i += 1 + literal_length;
    if (i >= compr.length) {
      break;
    }
    const backref_length = compr.charCodeAt(i) - 0x30;
    if (backref_length < 0 || backref_length > 9) {
      return null;
    } else if (backref_length === 0) {
      ++i;
    } else {
      if (i + 1 >= compr.length) {
        return null;
      }
      const backref_offset = compr.charCodeAt(i + 1) - 0x30;
      if (
        (backref_length > 0 && (backref_offset < 1 || backref_offset > 9)) ||
        backref_offset > plain.length
      ) {
        return null;
      }
      for (let j = 0; j < backref_length; ++j) {
        plain += plain[plain.length - backref_offset];
      }
      i += 2;
    }
  }
  return plain;
}

const sameSet = (actual: unknown, expected: unknown): boolean =>
  Array.isArray(actual) &&
  Array.isArray(expected) &&
  actual.length === expected.length &&
  new Set(actual).size === actual.length &&
  expected.every((e) => actual.includes(e));

/** A UDLR path from top-left to bottom-right that never steps on a 1-cell or off the grid. */
function walksGrid(grid: number[][], path: string): boolean {
  let y = 0;
  let x = 0;
  for (const step of path) {
    y += step === "D" ? 1 : step === "U" ? -1 : 0;
    x += step === "R" ? 1 : step === "L" ? -1 : 0;
    if (!"UDLR".includes(step) || grid[y]?.[x] !== 0) return false;
  }
  return y === grid.length - 1 && x === grid[0].length - 1;
}

/** Rectangle `[[r1,c1],[r2,c2]]` area if in bounds and all zeros, else -1 (game solver rules). */
function zeroRectangleArea(grid: number[][], answer: unknown): number {
  if (!Array.isArray(answer) || answer.length !== 2) return -1;
  const [[r1, c1], [r2, c2]] = answer as [[number, number], [number, number]];
  const inRows = (r: number) => Number.isInteger(r) && r >= 0 && r < grid.length;
  const inCols = (c: number) => Number.isInteger(c) && c >= 0 && c < grid[0].length;
  if (![r1, r2].every(inRows) || ![c1, c2].every(inCols)) return -1;
  const [top, bottom] = [Math.min(r1, r2), Math.max(r1, r2)];
  const [left, right] = [Math.min(c1, c2), Math.max(c1, c2)];
  for (let r = top; r <= bottom; r++) {
    if (grid[r].slice(left, right + 1).includes(1)) return -1;
  }
  return (bottom - top + 1) * (right - left + 1);
}

/** Spec § 13 equivalence: does `answer` count as correct for this fixture instance? */
function accepted(type: ContractTypeName, instance: FixtureInstance, answer: unknown): boolean {
  switch (type) {
    case "Sanitize Parentheses in Expression":
    case "Find All Valid Math Expressions":
    case "Generate IP Addresses":
      return sameSet(answer, instance.answer);
    case "Proper 2-Coloring of a Graph": {
      const [count, edges] = instance.data as [number, [number, number][]];
      if (instance.reference?.colorable !== true)
        return Array.isArray(answer) && answer.length === 0;
      return (
        Array.isArray(answer) &&
        answer.length === count &&
        answer.every((c) => c === 0 || c === 1) &&
        edges.every(([a, b]) => answer[a] !== answer[b])
      );
    }
    case "Square Root":
      return typeof answer === "string" && BigInt(answer).toString() === instance.answer;
    case "Shortest Path in a Grid": {
      const shortest = instance.reference?.shortestLength;
      if (shortest === null) return answer === "";
      return (
        typeof answer === "string" &&
        answer.length === shortest &&
        walksGrid(instance.data as number[][], answer)
      );
    }
    case "Compression III: LZ Compression":
      // Many optimal encodings exist; the game accepts any no longer than its own that decodes back.
      return (
        typeof answer === "string" &&
        answer.length <= (instance.answer as string).length &&
        gameLZDecode(answer) === instance.data
      );
    case "Largest Rectangle in a Matrix": {
      // Ties are common; the game accepts any all-zero rectangle with the maximum area.
      const grid = instance.data as number[][];
      const expected = zeroRectangleArea(grid, instance.answer);
      return expected > 0 && zeroRectangleArea(grid, answer) === expected;
    }
    default:
      return JSON.stringify(answer) === JSON.stringify(instance.answer);
  }
}

describe("contract fixture provenance", () => {
  it("was produced from the game source with a recorded seed, ≥ 50 instances for each of the 30 types", () => {
    expect(fixture.header.source).toBe("bitburner-src v3.0.1");
    expect(fixture.header.generator).toBe("tools/gen-contract-fixtures.mjs");
    expect(Number.isInteger(fixture.header.seed)).toBe(true);
    expect(Object.keys(fixture.types).sort()).toEqual([...CONTRACT_TYPE_NAMES].sort());
    for (const [type, entry] of Object.entries(fixture.types)) {
      expect(entry.instances.length, type).toBeGreaterThanOrEqual(50);
      expect(entry.numTries, type).toBeGreaterThanOrEqual(1);
    }
  });

  it("records the game's per-type numTries (e.g. Array Jumping Game 1, Merge Intervals 15)", () => {
    expect(fixture.types["Array Jumping Game"].numTries).toBe(1);
    expect(fixture.types["Array Jumping Game II"].numTries).toBe(3);
    expect(fixture.types["Merge Overlapping Intervals"].numTries).toBe(15);
    expect(fixture.types["Total Ways to Sum"].numTries).toBe(10);
  });

  it("the generator imports no suite solver module (answers cannot come from our solvers)", () => {
    const specifiers = [
      ...generatorSource.matchAll(/\bfrom\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']/g),
    ].map((m) => m[1] ?? m[2]);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.every((s) => s !== undefined && /^(node:|esbuild$|prettier$)/.test(s))).toBe(
      true,
    );
    // No require(), and the only dynamic import loads the esbuild bundle of the game source.
    expect(generatorSource).not.toMatch(/\brequire\s*\(/);
    const dynamicImports = [...generatorSource.matchAll(/\bimport\s*\(\s*(\S+)/g)].map((m) => m[1]);
    expect(dynamicImports).toHaveLength(1);
    expect(dynamicImports[0]).toMatch(/^`data:text\/javascript;base64,/);
    // It calls the game's own functions on the bundled ContractTypes module.
    expect(generatorSource).toContain("CodingContract/ContractTypes.ts");
    expect(generatorSource).toMatch(/definition\.getAnswer\(data\)/);
  });
});

describe("solver registry", () => {
  it("has exactly one solver for each of the 30 pinned v3.0.1 type names", () => {
    expect(Object.keys(SOLVERS).sort()).toEqual([...CONTRACT_TYPE_NAMES].sort());
    expect(CONTRACT_TYPE_NAMES).toHaveLength(30);
  });

  it("returns no solver for an unknown type, so the runtime can skip instead of guessing", () => {
    expect(solverFor("Totally New Contract")).toBeUndefined();
    expect(solverFor("toString")).toBeUndefined();
    expect(solverFor("Square Root")).toBe(SOLVERS["Square Root"]);
  });

  it("solvers throw on data of the wrong shape rather than returning a guess", () => {
    expect(() => SOLVERS["Find Largest Prime Factor"]("12")).toThrow(/expected/);
    expect(() => SOLVERS["Spiralize Matrix"]([])).toThrow(/expected/);
    expect(() => SOLVERS["Square Root"](1.5)).toThrow(/expected/);
    expect(() => SOLVERS["Shortest Path in a Grid"]([[0, 2]])).toThrow(/expected/);
    expect(() => SOLVERS["Compression II: LZ Decompression"]("3ab")).not.toThrow();
    expect(() => SOLVERS["Compression II: LZ Decompression"]("1a59")).toThrow(/expected/);
  });

  it("square root accepts the game's bigint data and returns the rounded root as a decimal string", () => {
    const root = 10n ** 100n + 7n;
    expect(SOLVERS["Square Root"](root * root + root)).toBe(root.toString());
    expect(SOLVERS["Square Root"](root * root + root + 1n)).toBe((root + 1n).toString());
    expect(SOLVERS["Square Root"](root * root - root + 1n)).toBe(root.toString());
  });
});

describe("solvers agree with the game on every fixture instance (criterion 5)", () => {
  for (const type of CONTRACT_TYPE_NAMES) {
    it(type, () => {
      const solve = SOLVERS[type];
      const rejected = fixture.types[type].instances
        .map((instance, index) => ({ index, instance, answer: solve(instance.data) }))
        .filter(({ instance, answer }) => !accepted(type, instance, answer))
        .map(({ index, instance, answer }) => ({ index, data: instance.data, answer }));
      expect(rejected).toEqual([]);
    });
  }
});

describe("equivalence checks are not vacuous", () => {
  it("rejects a perturbed answer for every type", () => {
    const perturb = (answer: unknown): unknown => {
      if (typeof answer === "number") return answer + 1;
      if (typeof answer === "string") return answer.length > 0 ? answer.slice(1) : "U";
      if (Array.isArray(answer)) return answer.length > 0 ? answer.slice(1) : [0];
      return null;
    };
    for (const type of CONTRACT_TYPE_NAMES) {
      const instance = fixture.types[type].instances.find((i) => {
        const solved = SOLVERS[type](i.data);
        return !(Array.isArray(solved) && solved.length === 0) && solved !== "";
      });
      expect(instance, type).toBeDefined();
      const good = SOLVERS[type]((instance as FixtureInstance).data);
      const bad = type === "Square Root" ? (BigInt(good as string) + 1n).toString() : perturb(good);
      expect(accepted(type, instance as FixtureInstance, bad), type).toBe(false);
    }
  });
});
