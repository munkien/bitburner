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

describe("C1: no bare threshold literals in suite code", () => {
  it("suite .ts sources contain no numeric literals", () => {
    const numericLiteral = /\b\d+(\.\d+)?\b/;
    const violations: string[] = [];
    for (const file of walkTsFiles(suiteDir)) {
      const text = readFileSync(file, "utf8");
      if (numericLiteral.test(text)) {
        violations.push(file);
      }
    }
    expect(violations).toEqual([]);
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
    ];
    const re = new RegExp(`\\b(${names.join("|")})\\s*[<>]=?\\s*-?\\d+(\\.\\d+)?\\b`);
    for (const file of walkTsFiles(suiteDir)) {
      const text = readFileSync(file, "utf8");
      expect(text.match(re), file).toBeNull();
    }
  });
});
