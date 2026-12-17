import { describe, expect, it } from "vitest";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const SCRIPT_RAM = { "hack.ts": 1.75, "grow.ts": 1.75, "weaken.ts": 1.75 };
const GEN1 = "Cranial Signal Processors - Gen I";
const GEN2 = "Cranial Signal Processors - Gen II";

function setup() {
  return createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: SCRIPT_RAM });
}

describe("fake NS: implemented method coverage", () => {
  it("implements every method the suite depends on", () => {
    const { ns } = setup();
    const required = [
      "ps",
      "kill",
      "scp",
      "sleep",
      "asleep",
      "tprint",
      "print",
      "hackAnalyze",
      "hackAnalyzeSecurity",
      "growthAnalyzeSecurity",
      "weakenAnalyze",
      "fileExists",
      "getScriptRam",
      "run",
    ];
    for (const method of required) {
      expect(typeof (ns as unknown as Record<string, unknown>)[method], method).toBe("function");
    }
    const singularity = [
      "getOwnedAugmentations",
      "checkFactionInvitations",
      "getFactionRep",
      "getFactionFavor",
      "workForFaction",
      "getCurrentWork",
      "getAugmentationsFromFaction",
      "getAugmentationRepReq",
      "getAugmentationPrice",
      "getAugmentationPrereq",
      "joinFaction",
      "workForFaction",
      "commitCrime",
      "stopAction",
      "purchaseAugmentation",
      "installAugmentations",
      "purchaseTor",
      "purchaseProgram",
      "getUpgradeHomeRamCost",
      "upgradeHomeRam",
      "destroyW0r1dD43m0n",
    ];
    for (const method of singularity) {
      expect(
        typeof (ns.singularity as unknown as Record<string, unknown>)[method],
        `singularity.${method}`,
      ).toBe("function");
    }
    // The v3.0.1-absent names must be gone from the fake, not silently aliased.
    const renamedAway = ["getFactionInvitations", "destroyW0r1dD43mN"];
    for (const method of renamedAway) {
      expect(method in ns.singularity, `singularity.${method} must not exist`).toBe(false);
      expect(
        () =>
          (ns.singularity as unknown as Record<string, (...args: unknown[]) => unknown>)[method]!(
            2,
          ),
        `singularity.${method} must throw UnmockedNsCall`,
      ).toThrow(/UnmockedNsCall/);
    }
    const topLevelGone = [
      "getOwnedAugmentations",
      "getFactionRep",
      "getFactionFavor",
      "checkFactionInvitations",
      "getFactionInvitations",
      "getAugmentationsFromFaction",
      "getAugmentationRepReq",
      "getAugmentationPrice",
      "getAugmentationPrereq",
      "purchaseAugmentation",
      "installAugmentations",
      "workForFaction",
    ];
    for (const method of topLevelGone) {
      expect(method in ns, `${method} must not be top-level`).toBe(false);
    }
  });

  it("implements exactly the sleeve/bladeburner/gang worker surfaces and getResetInfo", () => {
    const { ns } = setup();
    expect(typeof ns.getResetInfo).toBe("function");
    const surface: Record<string, readonly string[]> = {
      sleeve: [
        "getNumSleeves",
        "getSleeve",
        "getTask",
        "setToShockRecovery",
        "setToSynchronize",
        "setToCommitCrime",
        "setToFactionWork",
        "setToGymWorkout",
        "travel",
        "setToBladeburnerAction",
        "getSleevePurchasableAugs",
        "purchaseSleeveAug",
        "getSleeveCost",
        "purchaseSleeve",
        "getMemoryUpgradeCost",
        "upgradeMemory",
      ],
      bladeburner: [
        "inBladeburner",
        "joinBladeburnerDivision",
        "joinBladeburnerFaction",
        "getContractNames",
        "getOperationNames",
        "getBlackOpNames",
        "getNextBlackOp",
        "getGeneralActionNames",
        "getSkillNames",
        "startAction",
        "stopBladeburnerAction",
        "getCurrentAction",
        "getActionTime",
        "getActionCurrentTime",
        "getActionEstimatedSuccessChance",
        "getActionRepGain",
        "getActionRankGain",
        "getActionRankLoss",
        "getActionCountRemaining",
        "getActionMaxLevel",
        "getActionCurrentLevel",
        "getActionAutolevel",
        "setActionAutolevel",
        "setActionLevel",
        "getRank",
        "getSkillPoints",
        "getSkillLevel",
        "getSkillUpgradeCost",
        "upgradeSkill",
        "getTeamSize",
        "setTeamSize",
        "getCity",
        "switchCity",
        "getCityEstimatedPopulation",
        "getCityCommunities",
        "getCityChaos",
        "getStamina",
        "getBonusTime",
      ],
      corporation: [
        "hasCorporation",
        "canCreateCorporation",
        "createCorporation",
        "getCorporation",
        "getInvestmentOffer",
        "acceptInvestmentOffer",
        "expandIndustry",
        "expandCity",
        "getDivision",
        "hasUnlock",
        "getUnlockCost",
        "purchaseUnlock",
        "getOffice",
        "getOfficeSizeUpgradeCost",
        "upgradeOfficeSize",
        "hireEmployee",
        "setJobAssignment",
        "getWarehouse",
        "purchaseWarehouse",
        "getMaterial",
        "buyMaterial",
        "bulkPurchase",
        "sellMaterial",
      ],
      gang: [
        "inGang",
        "getGangInformation",
        "getMemberNames",
        "getMemberInformation",
        "canRecruitMember",
        "getRecruitsAvailable",
        "respectForNextRecruit",
        "recruitMember",
        "getTaskNames",
        "setMemberTask",
        "getTaskStats",
        "getEquipmentNames",
        "getEquipmentCost",
        "getEquipmentType",
        "getEquipmentStats",
        "purchaseEquipment",
        "ascendMember",
        "getAscensionResult",
        "setTerritoryWarfare",
      ],
    };
    const namespaces = ns as unknown as Record<string, Record<string, unknown>>;
    for (const [namespace, members] of Object.entries(surface)) {
      for (const member of members) {
        expect(typeof namespaces[namespace]![member], `${namespace}.${member}`).toBe("function");
      }
    }
    // Neighbours outside the surface must fail loudly, not be aliased.
    for (const [namespace, member] of [
      ["sleeve", "setToIdle"],
      ["sleeve", "setToCompanyWork"],
      ["sleeve", "getSleeveAugmentations"],
      ["bladeburner", "nextUpdate"],
      ["gang", "createGang"],
    ] as const) {
      expect(member in namespaces[namespace]!, `${namespace}.${member}`).toBe(false);
      expect(() => namespaces[namespace]![member], `${namespace}.${member}`).toThrow(
        /UnmockedNsCall/,
      );
    }
  });

  it("ps lists launched processes and kill removes them", () => {
    const { ns, fs } = setup();
    fs.seed("hack.ts", "// worker");
    const pid = ns.exec("hack.ts", "home", 2, "n00dles");
    expect(pid).toBeGreaterThan(0);
    expect(ns.ps("home")).toEqual([{ pid, filename: "hack.ts", threads: 2, args: ["n00dles"] }]);
    expect(ns.kill(pid)).toBe(true);
    expect(ns.ps("home")).toEqual([]);
    expect(ns.kill(pid)).toBe(false);
    expect(ns.kill(999_999)).toBe(false);
  });

  it("scp copies a script to another server and returns false for the game's failure cases", () => {
    const { ns, fs } = setup();
    fs.seed("grow.ts", "// grow");
    expect(ns.scp("grow.ts", "n00dles")).toBe(true);
    expect(ns.fileExists("grow.ts", "n00dles")).toBe(true);
    expect(ns.fileExists("grow.ts", "home")).toBe(true);
    // v3.0.1 scp returns false, it does not throw, for an unknown server or missing file.
    expect(ns.scp("grow.ts", "nowhere")).toBe(false);
    expect(ns.scp("missing.ts", "n00dles")).toBe(false);
  });

  it("sleep and asleep wait for simulated clock time only", async () => {
    const { ns, clock } = setup();
    const order: string[] = [];
    void ns.sleep(100).then(() => order.push("sleep"));
    void ns.asleep(50).then(() => order.push("asleep"));
    await clock.advance(49);
    expect(order).toEqual([]);
    await clock.advance(1);
    expect(order).toEqual(["asleep"]);
    await clock.advance(50);
    expect(order).toEqual(["asleep", "sleep"]);
  });

  it("tprint and print append one line each to the fake log", () => {
    const { ns, inspect } = setup();
    ns.tprint("decision", 42);
    ns.print("detail");
    expect(inspect().logs).toEqual(["decision 42", "detail"]);
  });

  it("hackAnalyze and the security analyzers use the documented formulas", () => {
    const { ns, mutate } = setup();
    // skillShare = (1 - (1 - 1)) / 1 = 1; share = ((100 - 1) / 100) / 240.
    expect(ns.hackAnalyze("n00dles")).toBeCloseTo(0.004125, 12);
    expect(ns.hackAnalyzeSecurity(4)).toBeCloseTo(0.008, 12);
    expect(ns.growthAnalyzeSecurity(3)).toBeCloseTo(0.012, 12);
    expect(ns.weakenAnalyze(5)).toBeCloseTo(0.25, 12);

    // foodnstuff starts at security 10, growth 5 -> rate min(1.0035, 1 + 0.03/10) = 1.003, exponent 0.05.
    const rate = Math.min(1.0035, 1 + (1.03 - 1) / 10);
    const expected = Math.log(2) / (Math.log(rate) * 0.05);
    expect(ns.growthAnalyze("foodnstuff", 2)).toBeCloseTo(expected, 12);

    // At hacking 50 against joesguns (req 10, starting security 15):
    // skillShare = (50 - 9) / 50 = 0.82; share = (85/100 * 0.82) / 240.
    mutate.setHacking(50);
    expect(ns.hackAnalyze("joesguns")).toBeCloseTo((0.85 * 0.82) / 240, 12);
  });

  it("getHackTime/growTime/weakenTime use the v3.0.1 calculateHackingTime formula", () => {
    const { ns } = setup();
    for (const s of loadBn1Fixture("sf4").servers) {
      const difficulty = s.requiredHackingLevel * s.security;
      const skillFactor = (2.5 * difficulty + 500) / (1 + 50);
      const hackMs = ((5 * skillFactor) / 1) * 1000;
      expect(ns.getHackTime(s.hostname), `${s.hostname} hack`).toBeCloseTo(hackMs, 9);
      expect(ns.getGrowTime(s.hostname), `${s.hostname} grow`).toBeCloseTo(3.2 * hackMs, 9);
      expect(ns.getWeakenTime(s.hostname), `${s.hostname} weaken`).toBeCloseTo(4 * hackMs, 9);
    }
  });

  it("growthAnalyze matches the game's Infinity and errorMessage contracts", () => {
    const { ns } = setup();
    // v3.0.1: multiplier < 1 throws helpers.errorMessage(...), not a fake zero.
    expect(() => ns.growthAnalyze("foodnstuff", 0.5)).toThrow(/multiplier must be finite and >= 1/);
    // numCycleForGrowth returns Infinity for a zero-growth server (home has growth 0).
    expect(ns.growthAnalyze("home", 2)).toBe(Number.POSITIVE_INFINITY);
    expect(ns.growthAnalyze("CSEC", 2)).toBeGreaterThan(0); // source growth falls back to 1
  });

  it("reports faction favor and the augmentation catalogue exactly", () => {
    const { ns, mutate } = setup();
    expect(ns.singularity.getFactionFavor("CyberSec")).toBe(0);
    mutate.setFaction("CyberSec", { favor: 25 });
    expect(ns.singularity.getFactionFavor("CyberSec")).toBe(25);

    expect(ns.singularity.getAugmentationsFromFaction("CyberSec")).toEqual([
      "Neurotrainer I",
      "BitWire",
      GEN1,
      GEN2,
    ]);
    expect(ns.singularity.getAugmentationRepReq(GEN2)).toBe(18_750);
    expect(ns.singularity.getAugmentationRepReq("The Red Pill")).toBe(2_500_000);
    expect(ns.singularity.getAugmentationPrice(GEN2)).toBe(125_000_000);
    expect(ns.singularity.getAugmentationPrice("The Red Pill")).toBe(0);
    expect(ns.singularity.getAugmentationPrereq(GEN2)).toEqual([GEN1]);
    expect(ns.singularity.getAugmentationPrereq(GEN1)).toEqual([]);
  });

  it("getScriptRam and run use the RAM table and start a process", () => {
    const { ns, fs } = setup();
    fs.seed("hack.ts", "// worker");
    expect(ns.getScriptRam("hack.ts")).toBe(1.75);
    expect(() => ns.getScriptRam("missing.ts")).toThrow(/no RAM cost/);

    const pid = ns.run("hack.ts", 2, "n00dles");
    expect(pid).toBeGreaterThan(0);
    expect(ns.ps("home")).toEqual([{ pid, filename: "hack.ts", threads: 2, args: ["n00dles"] }]);
  });

  it("negative paths return the documented sentinel or throw loudly", async () => {
    const { ns, mutate } = setup();
    // exec/run return 0 for a missing script or zero threads, as the game does.
    expect(ns.exec("missing.ts", "home", 1)).toBe(0);
    expect(ns.run("missing.ts")).toBe(0);
    expect(ns.exec("hack.ts", "home", 0)).toBe(0);

    // Fund the player first so the non-power-of-two RAM check is actually exercised.
    mutate.setMoney(1e9);
    expect(ns.purchaseServer("pserv-invalid", 3)).toBe("");
    expect(ns.purchaseServer("pserv-invalid", 0)).toBe("");

    // kill of an unknown pid is false; scp of an unknown server is false.
    expect(ns.kill(12_345)).toBe(false);
    expect(ns.scp("hack.ts", "nowhere")).toBe(false);

    // Hacking an unrooted target rejects rather than stealing from it.
    expect(ns.getServerMoneyAvailable("n00dles")).toBe(70_000);
    await expect(ns.hack("n00dles")).rejects.toThrow(/No root access/);
    await expect(ns.hack("CSEC")).rejects.toThrow(/No root access/);
    expect(ns.getServerMoneyAvailable("n00dles")).toBe(70_000);
  });
});
