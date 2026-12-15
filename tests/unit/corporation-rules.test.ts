import { describe, expect, it } from "vitest";
import {
  corporationCreateCost,
  employeeProductionByJob,
  hasCorporationAccess,
  investmentOffer,
  jobTargets,
  officeProductivity,
  officeSizeUpgradeCost,
  privateValuation,
  warehouseUpgradeCost,
} from "../../packages/suite/src/corporation/rules.ts";
import { CORP_CONSTANTS } from "../../packages/suite/src/corporation/types.ts";
import type { ResetInfoView } from "../../packages/suite/src/orchestrator/ns.ts";

const view = (currentNode: number, sf3 = 0): ResetInfoView => ({
  currentNode,
  lastAugReset: 0,
  lastNodeReset: 0,
  ownedSF: sf3 > 0 ? new Map([[3, sf3]]) : new Map(),
});

describe("corporation rules", () => {
  it("requires BitNode 3 or Source-File 3", () => {
    expect(hasCorporationAccess(view(3))).toBe(true);
    expect(hasCorporationAccess(view(1, 1))).toBe(true);
    expect(hasCorporationAccess(view(1))).toBe(false);
  });

  it("computes corporation creation and office/warehouse upgrade costs", () => {
    expect(corporationCreateCost()).toBe(150e9);
    expect(officeSizeUpgradeCost(3, 3)).toBeCloseTo(4_360_000_000, 0);
    expect(officeSizeUpgradeCost(3, 0)).toBe(0);
    expect(warehouseUpgradeCost(1, 1)).toBeCloseTo(1e9 * Math.pow(1.07, 2), 0);
  });

  it("distributes every employee across productive jobs by the policy mix", () => {
    expect(jobTargets(0)).toEqual({
      Operations: 0,
      Engineer: 0,
      Business: 0,
      Management: 0,
      "Research & Development": 0,
    });
    const targets = jobTargets(6);
    expect(targets.Operations + targets.Engineer + targets.Business + targets.Management + targets["Research & Development"]).toBe(6);
    expect(targets).toEqual({
      Operations: 3,
      Engineer: 1,
      Business: 1,
      Management: 1,
      "Research & Development": 0,
    });
  });

  it("values private corporations and produces four investment rounds", () => {
    expect(privateValuation(0, 0, 0)).toBeGreaterThanOrEqual(10e9);
    const offer = investmentOffer(1, 60e9);
    expect(offer.funds).toBeCloseTo(18e9, 6);
    expect(offer.shares).toBe(100_000_000);
    expect(investmentOffer(5, 60e9)).toEqual({ funds: 0, shares: 0, round: 5 });
  });

  it("computes employee productivity from jobs and stats", () => {
    const jobs = {
      Operations: 3,
      Engineer: 1,
      Business: 1,
      Management: 1,
      "Research & Development": 0,
      Intern: 0,
      Unassigned: 0,
    };
    const production = employeeProductionByJob(
      { employeeJobs: jobs },
      {
        avgIntelligence: CORP_CONSTANTS.employeeDefaultStat,
        avgCharisma: CORP_CONSTANTS.employeeDefaultStat,
        avgCreativity: CORP_CONSTANTS.employeeDefaultStat,
        avgEfficiency: CORP_CONSTANTS.employeeDefaultStat,
        avgMorale: CORP_CONSTANTS.employeeDefaultStat,
        avgEnergy: CORP_CONSTANTS.employeeDefaultStat,
        totalExperience: 0,
        numEmployees: 6,
      },
    );
    expect(production.Operations).toBeGreaterThan(0);
    expect(production.Engineer).toBeGreaterThan(0);
    expect(officeProductivity(production)).toBeGreaterThan(0);
    expect(officeProductivity(jobTargets(0) as never)).toBe(0);
  });
});
