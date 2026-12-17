/**
 * SC9 (spec § 4.4, § 9.9) / anti-scenario 7: `main.ts` must not pay the
 * sleeve, Bladeburner or gang RAM cost (every sleeve function is 4 GB). The
 * game charges static RAM for every namespace member reference it finds, so
 * the bundled `main.ts` — exactly what `tools/push.mjs` uploads — must contain
 * none, while the worker bundle must. `main.ts` reaches `sleeves/` only
 * through `launch.ts`, `coordination.ts` and type-only `types.ts`.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const suiteSrc = path.join(root, "packages/suite/src");

/** The same esbuild options `tools/push.mjs` uses, plus a metafile for the import graph. */
async function bundle(entry: string): Promise<{ text: string; inputs: string[] }> {
  const result = await build({
    entryPoints: [path.join(suiteSrc, entry)],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    legalComments: "none",
    logLevel: "silent",
    metafile: true,
  });
  return {
    text: result.outputFiles[0]?.text ?? "",
    inputs: Object.keys(result.metafile.inputs).map((input) =>
      path.relative(suiteSrc, path.resolve(input)),
    ),
  };
}

/** Namespace references plus the sleeve-unique member names (spec § 9.9). */
const NAMESPACE_REFERENCE =
  /\.sleeve\b|\.bladeburner\.(?:inBladeburner|joinBladeburnerDivision|joinBladeburnerFaction|getContractNames|getOperationNames|getBlackOpNames|getNextBlackOp|getGeneralActionNames|getSkillNames|startAction|stopBladeburnerAction|getCurrentAction|getActionTime|getActionCurrentTime|getActionEstimatedSuccessChance|getActionRepGain|getActionRankGain|getActionRankLoss|getActionCountRemaining|getActionMaxLevel|getActionCurrentLevel|getActionAutolevel|setActionAutolevel|setActionLevel|getRank|getSkillPoints|getSkillLevel|getSkillUpgradeCost|upgradeSkill|getTeamSize|setTeamSize|getCity|switchCity|getCityEstimatedPopulation|getCityCommunities|getCityChaos|getStamina|getBonusTime)\b|\.gang\.(?:inGang|getGangInformation|getMemberNames|getMemberInformation|canRecruitMember|getRecruitsAvailable|respectForNextRecruit|recruitMember|getTaskNames|setMemberTask|getTaskStats|getEquipmentNames|getEquipmentCost|getEquipmentType|getEquipmentStats|purchaseEquipment|ascendMember|getAscensionResult|setTerritoryWarfare)\b/;
const MEMBER_NAMES = [
  "getSleeve",
  "setToShockRecovery",
  "setToSynchronize",
  "setToCommitCrime",
  "setToGymWorkout",
  "setToBladeburnerAction",
  "getSleevePurchasableAugs",
  "purchaseSleeveAug",
  "getSleeveCost",
  "purchaseSleeve",
  "getMemoryUpgradeCost",
  "upgradeMemory",
  "getActionCountRemaining",
  "getGangInformation",
  "getMemberNames",
  "getMemberInformation",
  "setMemberTask",
  "getTaskStats",
  "purchaseEquipment",
  "ascendMember",
  "setTerritoryWarfare",
];

/**
 * The only `sleeves/` modules that may be *bundled* into `main.ts`. `types.ts`
 * is deliberately absent: `main.ts` may import it type-only, which esbuild
 * erases, so it must never show up as a bundle input. A value import (say of
 * `GAME_CONSTANTS`) would make it one and fails below.
 */
const ALLOWED_FROM_MAIN = [
  path.join("sleeves", "launch.ts"),
  path.join("sleeves", "coordination.ts"),
];
const ALLOWED_GANG_FROM_MAIN = [path.join("gang", "launch.ts")];
const ALLOWED_CORP_FROM_MAIN = [path.join("corporation", "launch.ts")];
const ALLOWED_BB_FROM_MAIN = [path.join("bladeburner", "launch.ts")];

describe("RAM boundary: main.ts never reaches ns.sleeve / ns.bladeburner / ns.gang", () => {
  it("the slim main.ts contains no module launchers or sleeve/bladeburner/gang references; orchestration worker bundles the launchers", async () => {
    const main = await bundle("main.ts");
    expect(main.text).not.toMatch(NAMESPACE_REFERENCE);
    for (const name of MEMBER_NAMES) {
      expect(main.text, name).not.toContain(name);
    }
    expect([...main.inputs].sort()).toEqual(["bootstrap/router.ts", "main.ts"]);

    const worker = await bundle(path.join("orchestrator", "worker.ts"));
    expect(worker.text).not.toMatch(NAMESPACE_REFERENCE);
    expect(worker.inputs).toContain(path.join("sleeves", "launch.ts"));
    expect(worker.inputs).toContain(path.join("sleeves", "coordination.ts"));
    expect(worker.text).toContain("sleeves/worker.ts");
    const sleevesInputs = worker.inputs.filter((input) => input.startsWith(`sleeves${path.sep}`));
    expect([...sleevesInputs].sort()).toEqual([...ALLOWED_FROM_MAIN].sort());
    expect(worker.inputs).not.toContain(path.join("sleeves", "types.ts"));
    expect(worker.inputs).toContain(path.join("gang", "launch.ts"));
    expect(worker.text).toContain("gang/worker.ts");
    const gangInputs = worker.inputs.filter((input) => input.startsWith(`gang${path.sep}`));
    expect([...gangInputs].sort()).toEqual([...ALLOWED_GANG_FROM_MAIN].sort());
    expect(worker.inputs).not.toContain(path.join("gang", "types.ts"));
    expect(worker.inputs).toContain(path.join("corporation", "launch.ts"));
    expect(worker.text).toContain("corporation/worker.ts");
    const corpInputs = worker.inputs.filter((input) => input.startsWith(`corporation${path.sep}`));
    expect([...corpInputs].sort()).toEqual([...ALLOWED_CORP_FROM_MAIN].sort());
    expect(worker.inputs).not.toContain(path.join("corporation", "types.ts"));
    expect(worker.inputs).toContain(path.join("bladeburner", "launch.ts"));
    expect(worker.text).toContain("bladeburner/worker.ts");
    const bbInputs = worker.inputs.filter((input) => input.startsWith(`bladeburner${path.sep}`));
    expect([...bbInputs].sort()).toEqual([...ALLOWED_BB_FROM_MAIN].sort());
    expect(worker.inputs).not.toContain(path.join("bladeburner", "types.ts"));
  }, 30_000);

  it("the worker bundle does reference them (the check would catch a leak)", async () => {
    const worker = await bundle(path.join("sleeves", "worker.ts"));

    expect(worker.text).toMatch(NAMESPACE_REFERENCE);
    expect(worker.text).toMatch(/\.sleeve\.setToCommitCrime\(|setToCommitCrime/);
    expect(worker.text).toContain("getSleevePurchasableAugs");
    expect(worker.inputs).not.toContain("main.ts");
  }, 30_000);

  it("the gang worker bundle references ns.gang and is not in main", async () => {
    const worker = await bundle(path.join("gang", "worker.ts"));
    expect(worker.text).toMatch(/\.gang\./);
    expect(worker.text).toContain("getMemberInformation");
    expect(worker.inputs).not.toContain("main.ts");
    expect(worker.inputs).toContain(path.join("gang", "types.ts"));
  }, 30_000);

  it("the corporation worker bundle references ns.corporation and is not in main", async () => {
    const worker = await bundle(path.join("corporation", "worker.ts"));
    expect(worker.text).toMatch(/\.corporation\./);
    expect(worker.text).toContain("getCorporation");
    expect(worker.inputs).not.toContain("main.ts");
    expect(worker.inputs).toContain(path.join("corporation", "types.ts"));
  }, 30_000);

  it("the Bladeburner worker bundle references ns.bladeburner and is not in main", async () => {
    const worker = await bundle(path.join("bladeburner", "worker.ts"));
    expect(worker.text).toMatch(/\.bladeburner\./);
    expect(worker.text).toContain("getActionEstimatedSuccessChance");
    expect(worker.inputs).not.toContain("main.ts");
    expect(worker.inputs).toContain(path.join("bladeburner", "types.ts"));
  }, 30_000);

  it("push --dry-run bundles sleeves/worker.ts, gang/worker.ts, corporation/worker.ts and bladeburner/worker.ts as entrypoints", () => {
    const output = execFileSync(
      process.execPath,
      [path.join(root, "tools/push.mjs"), "--dry-run"],
      {
        cwd: root,
        encoding: "utf8",
      },
    );

    expect(output).toContain("sleeves/worker.ts");
    expect(output).toContain("gang/worker.ts");
    expect(output).toContain("corporation/worker.ts");
    expect(output).toContain("bladeburner/worker.ts");
    expect(output).toContain("orchestrator/worker.ts");
  }, 60_000);
});
