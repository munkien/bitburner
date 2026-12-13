/**
 * The `sleeves/worker.ts` RAM figure the harness uses (`N.sleevesWorkerRam`,
 * what the fake's `getScriptRam` reports in viaMain and the launcher compares
 * with free home RAM) is derived, not estimated: it is the v3.0.1 static RAM
 * of the bundled worker, summed from `RamCostGenerator.ts` (pinned source
 * `/home/munkien/.local/share/bitburner-src-3.0.1/src/Netscript/RamCostGenerator.ts`).
 *
 * The cost table below is transcribed with line citations. The test bundles the
 * worker exactly as `tools/push.mjs` does and requires that the set of NS API
 * members the bundle references is exactly the table's key set, so a new
 * worker call without a priced entry (or a stale entry) fails here, and that
 * the table's sum is the harness figure.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { N } from "../../packages/suite/src/testing/numbers";

const suiteSrc = fileURLToPath(new URL("../../packages/suite/src", import.meta.url));

// RamCostConstants, RamCostGenerator.ts.
const BASE = 1.6; // :11 Base
const SLEEVE_BASE = 4; // :51 SleeveBase
const BLADEBURNER_API_BASE = 4; // :61 BladeburnerApiBase
const GANG_API_BASE = 4; // :59 GangApiBase
const SINGULARITY_FN1 = 2; // :55 SingularityFn1
const FILE_EXISTS = 0.1; // :36 FileExists

/** v3.0.1 cost of every NS member the worker references. */
const COSTS: Readonly<Record<string, number>> = {
  // sleeve namespace, :396-419 (all SleeveBase)
  "sleeve.getNumSleeves": SLEEVE_BASE,
  "sleeve.getSleeve": SLEEVE_BASE,
  "sleeve.getTask": SLEEVE_BASE,
  "sleeve.setToShockRecovery": SLEEVE_BASE,
  "sleeve.setToSynchronize": SLEEVE_BASE,
  "sleeve.setToCommitCrime": SLEEVE_BASE,
  "sleeve.setToFactionWork": SLEEVE_BASE,
  "sleeve.setToGymWorkout": SLEEVE_BASE,
  "sleeve.travel": SLEEVE_BASE,
  "sleeve.setToBladeburnerAction": SLEEVE_BASE,
  "sleeve.getSleevePurchasableAugs": SLEEVE_BASE,
  "sleeve.purchaseSleeveAug": SLEEVE_BASE,
  "sleeve.getSleeveCost": SLEEVE_BASE,
  "sleeve.purchaseSleeve": SLEEVE_BASE,
  "sleeve.getMemoryUpgradeCost": SLEEVE_BASE,
  "sleeve.upgradeMemory": SLEEVE_BASE,
  "bladeburner.inBladeburner": 0, // :335
  "bladeburner.getActionCountRemaining": BLADEBURNER_API_BASE, // :352
  "gang.inGang": 0, // :273
  "gang.getGangInformation": GANG_API_BASE / 2, // :276
  getResetInfo: 1, // :653
  getPlayer: SINGULARITY_FN1 / 4, // :650
  fileExists: FILE_EXISTS, // :621
  read: 0, // :625
  write: 0, // :623
  sleep: 0, // :564
  print: 0, // :573
  tprint: 0, // :575
};

async function workerBundle(): Promise<string> {
  const result = await build({
    entryPoints: [path.join(suiteSrc, "sleeves/worker.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    legalComments: "none",
    logLevel: "silent",
  });
  return result.outputFiles[0]?.text ?? "";
}

/** `ns.<member>` and `ns.<namespace>.<member>` references in the bundle. */
function referencedMembers(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\bns\.(\w+)(?:\.(\w+))?/g)) {
    const [, first, second] = match;
    if (first === undefined) continue;
    const namespaced = first === "sleeve" || first === "bladeburner" || first === "gang";
    found.add(namespaced && second !== undefined ? `${first}.${second}` : first);
  }
  return [...found].sort();
}

describe("sleeves worker RAM figure (v3.0.1 RamCostGenerator)", () => {
  it("the worker bundle references exactly the priced members in the table", async () => {
    const members = referencedMembers(await workerBundle());
    expect(members).toEqual(Object.keys(COSTS).sort());
  });

  it("base + table sum is 73.2 GB and equals the harness figure", () => {
    const sum = BASE + Object.values(COSTS).reduce((total, cost) => total + cost, 0);
    const rounded = Math.round(sum * 100) / 100;
    expect(rounded).toBe(73.2);
    expect(N.sleevesWorkerRam).toBe(rounded);
    // The launcher's refusal text renders the same derived figure.
    expect(N.sleevesWorkerRam.toFixed(2)).toBe("73.20");
  });
});
