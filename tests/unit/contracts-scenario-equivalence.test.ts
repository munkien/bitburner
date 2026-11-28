/**
 * H5 (spec § 13): the scenario driver's game-side checker for the types with
 * more than one correct answer. Order-insensitive set equality for Sanitize
 * Parentheses, Find All Valid Math Expressions and Generate IP Addresses; a
 * validity check for Proper 2-Coloring (transcribed from the v3.0.1 solver).
 * The positive half runs the production worker over fixture data; the
 * negative half feeds the checker answers our solvers would never produce.
 */
import { describe, expect, it } from "vitest";
import {
  equivalenceCheck,
  runContractsScenario,
} from "../../packages/suite/src/simulation/runContractsScenario";
import fixtureJson from "../../packages/suite/src/testing/data/contracts-v3.0.1.json";

interface FixtureType {
  instances: { data: unknown; answer: unknown }[];
}
const FIXTURE = fixtureJson.types as unknown as Record<string, FixtureType>;

const SANITIZE = "Sanitize Parentheses in Expression";
const MATH = "Find All Valid Math Expressions";
const IP = "Generate IP Addresses";
const COLORING = "Proper 2-Coloring of a Graph";

/** Index of the first fixture instance whose reference set has at least `size` answers. */
function multiAnswerInstance(type: string, size = 3): number {
  const index = FIXTURE[type]!.instances.findIndex(
    (instance) => Array.isArray(instance.answer) && instance.answer.length >= size,
  );
  expect(index).toBeGreaterThanOrEqual(0);
  return index;
}

function checker(type: string, data: unknown, reference: unknown): (answer: unknown) => boolean {
  const check = equivalenceCheck(type, data, reference);
  if (check === undefined) {
    throw new Error(`no equivalence check for ${type}`);
  }
  return check;
}

describe("equivalence types through the worker", () => {
  it("solves one each of the set types and a colorable and an uncolorable 2-coloring", async () => {
    const uncolorable = FIXTURE[COLORING]!.instances.findIndex((i) => Array.isArray(i.answer));
    const colorable = FIXTURE[COLORING]!.instances.findIndex((i) => i.answer === null);
    expect(uncolorable).toBeGreaterThanOrEqual(0);
    expect(colorable).toBeGreaterThanOrEqual(0);

    const result = await runContractsScenario({
      contracts: [
        {
          host: "n00dles",
          file: "a.cct",
          type: SANITIZE,
          rooted: true,
          instance: multiAnswerInstance(SANITIZE),
        },
        {
          host: "n00dles",
          file: "b.cct",
          type: MATH,
          rooted: true,
          instance: multiAnswerInstance(MATH),
        },
        {
          host: "n00dles",
          file: "c.cct",
          type: IP,
          rooted: true,
          instance: multiAnswerInstance(IP),
        },
        { host: "n00dles", file: "d.cct", type: COLORING, rooted: true, instance: colorable },
        { host: "n00dles", file: "e.cct", type: COLORING, rooted: true, instance: uncolorable },
      ],
      cycles: 1,
    });

    expect(result.contractsFile.lastCycle).toMatchObject({
      scanned: 5,
      attempted: 5,
      solved: 5,
      failed: 0,
    });
    expect(result.contractsFile.skipped).toEqual([]);
    expect(result.attempts.map((attempt) => attempt.result.length > 0)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });
});

describe("set equality rejects wrong sets regardless of order", () => {
  const index = multiAnswerInstance(SANITIZE, 4);
  const { data, answer } = FIXTURE[SANITIZE]!.instances[index]!;
  const reference = answer as string[];
  const check = checker(SANITIZE, data, reference);

  it("accepts the reference set reordered", () => {
    expect(check([...reference].reverse())).toBe(true);
  });

  it("rejects a reordered set with one member replaced, missing or duplicated", () => {
    const reordered = [...reference].reverse();
    expect(check([...reordered.slice(1), "x"])).toBe(false);
    expect(check(reordered.slice(1))).toBe(false);
    expect(check([...reordered.slice(1), reordered[1]])).toBe(false);
    expect(check([...reordered, reordered[0]])).toBe(false);
  });

  it("applies to the math-expression and IP types too", () => {
    for (const type of [MATH, IP]) {
      const instance = FIXTURE[type]!.instances[multiAnswerInstance(type)]!;
      const set = [...(instance.answer as string[])].reverse();
      const typeCheck = checker(type, instance.data, instance.answer);
      expect(typeCheck(set)).toBe(true);
      expect(typeCheck([...set.slice(1), "0.0.0.0+1"])).toBe(false);
    }
  });

  it("throws a format error on a non-array answer, as the game does", () => {
    expect(() => check(reference.join(","))).toThrow(/not in the right format/);
  });
});

describe("2-coloring validity check", () => {
  const path: [number, [number, number][]] = [
    3,
    [
      [0, 1],
      [1, 2],
    ],
  ];
  const triangle: [number, [number, number][]] = [
    3,
    [
      [0, 1],
      [1, 2],
      [0, 2],
    ],
  ];

  it("accepts any proper coloring of a colorable graph", () => {
    const check = checker(COLORING, path, null);
    expect(check([0, 1, 0])).toBe(true);
    expect(check([1, 0, 1])).toBe(true);
  });

  it("rejects a coloring where the two ends of an edge share a colour", () => {
    const check = checker(COLORING, path, null);
    expect(check([0, 0, 1])).toBe(false);
    expect(check([])).toBe(false);
  });

  it("requires an empty answer for an uncolorable graph", () => {
    const check = checker(COLORING, triangle, []);
    expect(check([])).toBe(true);
    expect(check([0, 1, 0])).toBe(false);
  });

  it("throws a format error on colours other than 0 and 1", () => {
    expect(() => checker(COLORING, path, null)([0, 2, 0])).toThrow(/not in the right format/);
  });
});
