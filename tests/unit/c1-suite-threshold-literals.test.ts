import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const suiteDir = fileURLToPath(new URL("../../packages/suite", import.meta.url));

function walkTsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Quantity names whose numeric thresholds must come from config. A literal is a
 * C1 violation only when it is compared with, or assigned to, one of these
 * quantities — array indices and string keys such as `bitnodes["1"]` are fine.
 */
const QUANTITY_TERMS =
  "money|ram|time|msec|security|rep|favor|cost|price|cap|reserve|thread|balance|hackinglevel|hp|chaos|population|communit|skillpoint|kill|signalm";
const QUANTITY = String.raw`[A-Za-z0-9_.$]*(?:${QUANTITY_TERMS})[A-Za-z0-9_.$]*`;
const NUMBER = String.raw`-?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?`;
const PATTERNS = [
  // quantity <op> literal, quantity = literal, quantity += literal
  new RegExp(String.raw`\b${QUANTITY}\s*(?:[<>]=?|===?|!==?|[+\-*/]?=)\s*(${NUMBER})`, "gi"),
  // literal <op> quantity
  new RegExp(String.raw`(${NUMBER})\s*(?:[<>]=?|===?|!==?)\s*${QUANTITY}\b`, "gi"),
  // object literal assignment: { reserve: 5000 }
  new RegExp(String.raw`\b${QUANTITY}\s*:\s*(${NUMBER})`, "gi"),
];
const ALLOWED = new Set(["0", "1", "100"]);
/**
 * A file may opt out only for values that are game rules rather than tunables
 * (e.g. the Daedalus gate numbers). The pragma is deliberately explicit, and a
 * test below pins exactly which file uses it.
 */
const ALLOW_PRAGMA = "@c1-allow-thresholds";

/** Returns the numeric literals in `source` that violate the C1 threshold rule. */
export function findThresholdLiterals(source: string): string[] {
  const found: string[] = [];
  for (const pattern of PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      const value = match[1];
      if (value !== undefined && !ALLOWED.has(value)) {
        found.push(value);
      }
    }
  }
  return found;
}

describe("C1: no bare threshold literals in suite code", () => {
  it("suite .ts sources contain no threshold numeric literals", () => {
    const violations: string[] = [];
    for (const file of walkTsFiles(suiteDir)) {
      const text = readFileSync(file, "utf8");
      if (text.includes(ALLOW_PRAGMA)) {
        continue;
      }
      for (const value of findThresholdLiterals(text)) {
        violations.push(`${file}: ${value}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("only the declared game-rule file opts out of the threshold rule", () => {
    const optedOut = walkTsFiles(suiteDir)
      .filter((file) => readFileSync(file, "utf8").includes(ALLOW_PRAGMA))
      .map((file) => path.relative(suiteDir, file))
      .sort();

    expect(optedOut).toEqual([
      path.join("src", "bladeburner", "types.ts"),
      path.join("src", "campaign", "profiles.ts"),
      path.join("src", "completion", "data", "gates.ts"),
      path.join("src", "config", "defaults.ts"),
      path.join("src", "contracts", "solvers", "constants.ts"),
      path.join("src", "corporation", "types.ts"),
      path.join("src", "fresh", "data.ts"),
      path.join("src", "gang", "types.ts"),
      path.join("src", "hacknet", "types.ts"),
      path.join("src", "progression", "gameConstants.ts"),
      path.join("src", "sleeves", "types.ts"),
    ]);
  });

  it("scans the new hacknet, contracts and sleeves module trees", () => {
    const scanned = walkTsFiles(suiteDir).map((file) => path.relative(suiteDir, file));
    expect(scanned).toContain(path.join("src", "hacknet", "types.ts"));
    expect(scanned).toContain(path.join("src", "contracts", "types.ts"));
    expect(scanned).toContain(path.join("src", "contracts", "solvers", "constants.ts"));
    expect(scanned).toContain(path.join("src", "sleeves", "types.ts"));
    expect(scanned).toContain(path.join("src", "gang", "types.ts"));
    expect(scanned).toContain(path.join("src", "gang", "strategy.ts"));
    expect(scanned).toContain(path.join("src", "testing", "gangWorld.ts"));
    expect(scanned).toContain(path.join("src", "corporation", "types.ts"));
    expect(scanned).toContain(path.join("src", "corporation", "strategy.ts"));
    expect(scanned).toContain(path.join("src", "testing", "corporationWorld.ts"));
    expect(scanned).toContain(path.join("src", "bladeburner", "types.ts"));
    expect(scanned).toContain(path.join("src", "bladeburner", "strategy.ts"));
    expect(scanned).toContain(path.join("src", "testing", "bladeburnerWorld.ts"));
    for (const file of ["strategy.ts", "config.ts", "crime.ts", "tasks.ts", "coordination.ts"]) {
      expect(scanned).toContain(path.join("src", "sleeves", file));
    }
    // The fake sleeve world lives in the harness tree and is scanned without a pragma.
    expect(scanned).toContain(path.join("src", "testing", "sleeveWorld.ts"));
  });

  it("fires on a synthetic threshold and ignores ledger keys, indices and allowed constants", () => {
    expect(findThresholdLiterals("if (config.spending.reserve > 5000) {}")).toEqual(["5000"]);
    expect(findThresholdLiterals("const ramCap = 32;")).toEqual(["32"]);
    expect(findThresholdLiterals("if (hackingLevel >= 2500) {}")).toEqual(["2500"]);
    expect(findThresholdLiterals("if (hpSafetyPercent > 10) {}")).toEqual(["10"]);
    expect(findThresholdLiterals("if (config.maxCityChaos < 50) {}")).toEqual(["50"]);
    expect(findThresholdLiterals("if (city.chaos > 75) {}")).toEqual(["75"]);
    expect(findThresholdLiterals("if (city.populationEstimate < 1e9) {}")).toEqual(["1e9"]);
    expect(findThresholdLiterals("if (city.communities < 3) {}")).toEqual(["3"]);
    expect(findThresholdLiterals("threads += 4;")).toEqual(["4"]);
    expect(findThresholdLiterals("const plan = { reserve: 12 };")).toEqual(["12"]);
    // Exponent and numeric-separator forms are thresholds too.
    expect(findThresholdLiterals("if (money > 1e9) {}")).toEqual(["1e9"]);
    expect(findThresholdLiterals("const ramCap = 1_000;")).toEqual(["1_000"]);
    expect(findThresholdLiterals("if (config.spending.reserve > 1e12) {}")).toEqual(["1e12"]);
    expect(findThresholdLiterals("if (money > 100e9) {}")).toEqual(["100e9"]);
    expect(findThresholdLiterals("if (config.crime.targetKills > 30) {}")).toEqual(["30"]);
    expect(findThresholdLiterals("if (config.crime.signalMaxAgeMs > 60000) {}")).toEqual([
      "60000",
    ]);
    expect(findThresholdLiterals("const target = { targetKills: 30 };")).toEqual(["30"]);

    expect(findThresholdLiterals('ledger.bitnodes["1"].status = "complete";')).toEqual([]);
    expect(findThresholdLiterals("const first = augmentations[1];")).toEqual([]);
    expect(findThresholdLiterals("if (money > 0) {}")).toEqual([]);
    expect(findThresholdLiterals("if (items.length > 1) {}")).toEqual([]);
    expect(findThresholdLiterals("const batchSize = 100;")).toEqual([]);
    expect(findThresholdLiterals("const index = 2;")).toEqual([]);
  });

  it("no comparison of a threshold name against a bare numeric literal", () => {
    const names = [
      "preset",
      "spending",
      "targeting",
      "batching",
      "factions",
      "augmentations",
      "watchdog",
      "logging",
      "homeRam",
      "cloudServers",
      "augmentations",
      "reserve",
      "cap",
      "minMoneyRatio",
      "maxSecurityRatio",
      "scoreWeights",
      "money",
      "security",
      "batchType",
      "safetyMarginMs",
      "maxBatches",
      "ratioTolerance",
      "priority",
      "repTargets",
      "keepReserve",
      "crashWindowMs",
      "maxCrashes",
      "restartDelayMs",
      "level",
      "tprintDecisions",
      "cityPolicy",
      "minCityPopulation",
      "maxCityChaos",
      "minCityCommunities",
      "chaosReductionThreshold",
      "chaosReductionTarget",
      "hpLowPercent",
      "hpHighPercent",
      "hpSafetyPercent",
      "crime",
      "targetKills",
      "signalMaxAgeMs",
    ];
    const re = new RegExp(`\\b(${names.join("|")})\\s*[<>]=?\\s*-?(?:[1-9]\\d*|\\d+\\.\\d+)\\b`);
    for (const file of walkTsFiles(suiteDir)) {
      const text = readFileSync(file, "utf8");
      if (text.includes(ALLOW_PRAGMA)) {
        continue;
      }
      expect(text.match(re), file).toBeNull();
    }
  });
});
