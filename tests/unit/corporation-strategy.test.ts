import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import { decideCorporation } from "../../packages/suite/src/corporation/strategy.ts";
import type {
  CorporationObservation,
  CorporationDivisionObservation,
} from "../../packages/suite/src/corporation/types.ts";

function divisionObservation(overrides: Partial<CorporationDivisionObservation> = {}): CorporationDivisionObservation {
  return {
    info: {
      name: "Agriculture",
      industry: "Agriculture",
      awareness: 0,
      popularity: 0,
      productionMult: 1,
      researchPoints: 0,
      lastCycleRevenue: 0,
      lastCycleExpenses: 0,
      thisCycleRevenue: 0,
      thisCycleExpenses: 0,
      numAdVerts: 0,
      cities: ["Sector-12"],
      products: [],
      makesProducts: false,
      maxProducts: 3,
    },
    office: {
      city: "Sector-12",
      size: 3,
      maxEnergy: 100,
      maxMorale: 100,
      numEmployees: 0,
      avgEnergy: 75,
      avgMorale: 75,
      totalExperience: 0,
      employeeProductionByJob: {
        Operations: 0,
        Engineer: 0,
        Business: 0,
        Management: 0,
        "Research & Development": 0,
        Intern: 0,
        Unassigned: 0,
      },
      employeeJobs: {
        Operations: 0,
        Engineer: 0,
        Business: 0,
        Management: 0,
        "Research & Development": 0,
        Intern: 0,
        Unassigned: 0,
      },
    },
    warehouse: { level: 1, city: "Sector-12", size: 100, sizeUsed: 0, smartSupplyEnabled: false },
    materials: {
      Water: { name: "Water", stored: 0, quality: 1, marketPrice: 1500, desiredSellPrice: "", desiredSellAmount: 0, buyAmount: 0, productionAmount: 0, importAmount: 0, actualSellAmount: 0, productionLimit: null },
      Chemicals: { name: "Chemicals", stored: 0, quality: 1, marketPrice: 9000, desiredSellPrice: "", desiredSellAmount: 0, buyAmount: 0, productionAmount: 0, importAmount: 0, actualSellAmount: 0, productionLimit: null },
      Plants: { name: "Plants", stored: 0, quality: 1, marketPrice: 3000, desiredSellPrice: "", desiredSellAmount: 0, buyAmount: 0, productionAmount: 0, importAmount: 0, actualSellAmount: 0, productionLimit: null },
      Food: { name: "Food", stored: 0, quality: 1, marketPrice: 5000, desiredSellPrice: "", desiredSellAmount: 0, buyAmount: 0, productionAmount: 0, importAmount: 0, actualSellAmount: 0, productionLimit: null },
    },
    ...overrides,
  };
}

function available(overrides: Partial<Extract<CorporationObservation, { kind: "available" }>> = {}): Extract<CorporationObservation, { kind: "available" }> {
  return {
    kind: "available",
    at: 0,
    playerMoney: 1e12,
    bitNode: 3,
    hasAccess: true,
    corporation: {
      name: "BitburnerCorp",
      funds: 100e9,
      revenue: 0,
      expenses: 0,
      public: false,
      totalShares: 1e9,
      numShares: 1e9,
      issuedShares: 0,
      investorShares: 0,
      sharePrice: 0,
      dividendRate: 0,
      nextState: "START",
      prevState: "SALE",
      divisions: ["Agriculture"],
      valuation: 50e9,
    },
    investmentOffer: { funds: 0, shares: 0, round: 1 },
    unlocks: {
      "Office API": { owned: false, cost: 50e9 },
      "Warehouse API": { owned: false, cost: 50e9 },
    },
    divisions: [divisionObservation()],
    ...overrides,
  };
}

describe("corporation strategy", () => {
  it("creates a corporation only with access and enough player money above playerReserve", () => {
    const ok = decideCorporation(
      { kind: "no-corporation", at: 0, playerMoney: 200e9, bitNode: 3, hasAccess: true },
      DEFAULTS.corporation,
    );
    expect(ok.actions[0]).toMatchObject({ type: "createCorporation", name: "BitburnerCorp", cost: 150e9 });

    const poor = decideCorporation(
      { kind: "no-corporation", at: 0, playerMoney: 151e9, bitNode: 3, hasAccess: true },
      DEFAULTS.corporation,
    );
    expect(poor.actions).toEqual([]);
    expect(poor.reason).toMatch(/waiting to create/);

    const noAccess = decideCorporation(
      { kind: "no-corporation", at: 0, playerMoney: 1e12, bitNode: 1, hasAccess: false },
      DEFAULTS.corporation,
    );
    expect(noAccess.actions).toEqual([]);
    expect(noAccess.reason).toMatch(/no access/);
  });

  it("accepts investment rounds up to the configured limit before other actions", () => {
    const accepted = decideCorporation(
      available({ investmentOffer: { funds: 18e9, shares: 1e8, round: 1 } }),
      { ...DEFAULTS.corporation, fundingRounds: 1 },
    );
    expect(accepted.actions.map((a) => a.type)).toEqual(["acceptInvestmentOffer"]);
    const declined = decideCorporation(
      available({ investmentOffer: { funds: 18e9, shares: 1e8, round: 2 } }),
      { ...DEFAULTS.corporation, fundingRounds: 1 },
    );
    expect(declined.actions.map((a) => a.type)).not.toContain("acceptInvestmentOffer");
  });

  it("founds the configured industry when the corporation has no division", () => {
    const obs = available({
      corporation: { ...available().corporation, funds: 100e9, divisions: [] },
      divisions: [],
    });
    const decision = decideCorporation(obs, DEFAULTS.corporation);
    expect(decision.actions).toHaveLength(1);
    expect(decision.actions[0]).toMatchObject({
      type: "expandIndustry",
      industry: "Agriculture",
      divisionName: "Agriculture",
      cost: 40e9,
    });
  });

  it("buys missing Office and Warehouse APIs in order within the budget", () => {
    const decision = decideCorporation(
      available({ corporation: { ...available().corporation, funds: 120e9 } }),
      DEFAULTS.corporation,
    );
    expect(decision.actions.map((a) => a.type)).toEqual(["purchaseUnlock", "purchaseUnlock"]);
    expect(decision.actions.map((a) => (a.type === "purchaseUnlock" ? a.unlock : ""))).toEqual([
      "Office API",
      "Warehouse API",
    ]);
  });

  it("upgrades the office, hires, assigns jobs, stocks inputs and sells outputs", () => {
    const obs = available({
      corporation: { ...available().corporation, funds: 20e9 },
      unlocks: {
        "Office API": { owned: true, cost: 50e9 },
        "Warehouse API": { owned: true, cost: 50e9 },
      },
    });
    const decision = decideCorporation(obs, {
      ...DEFAULTS.corporation,
      officeSizeTarget: 6,
      maxEmployees: 3,
      materialStockTarget: 100,
      reserve: 1e9,
    });
    const types = decision.actions.map((a) => a.type);
    expect(types).toContain("upgradeOfficeSize");
    expect(types.filter((t) => t === "hireEmployee")).toHaveLength(3);
    expect(types).toContain("bulkPurchase");
    expect(types).toContain("sellMaterial");
    const purchases = decision.actions.filter((a) => a.type === "bulkPurchase");
    expect(purchases.map((a) => (a.type === "bulkPurchase" ? a.material : ""))).toEqual([
      "Water",
      "Chemicals",
    ]);
    const sells = decision.actions.filter((a) => a.type === "sellMaterial");
    expect(sells.map((a) => (a.type === "sellMaterial" ? a.material : "")).sort()).toEqual(["Food", "Plants"]);
    expect(sells.every((a) => a.type === "sellMaterial" && a.amount === "MAX" && a.price === "MP")).toBe(true);
  });

  it("respects the reserve/cap and emits nothing when the next spend cannot fit", () => {
    const obs = available({
      corporation: { ...available().corporation, funds: 1_000_000_000 },
      unlocks: {
        "Office API": { owned: true, cost: 50e9 },
        "Warehouse API": { owned: true, cost: 50e9 },
      },
    });
    const decision = decideCorporation(obs, {
      ...DEFAULTS.corporation,
      reserve: 1_000_000_000,
      materialStockTarget: 100,
    });
    expect(decision.actions.filter((a) => a.type === "bulkPurchase" || a.type === "upgradeOfficeSize")).toEqual([]);
  });

  it("reports unavailable/failed observations as no-action decisions", () => {
    const failed = decideCorporation({ kind: "failed", at: 0, reason: "boom" }, DEFAULTS.corporation);
    expect(failed.actions).toEqual([]);
    expect(failed.reason).toBe("boom");
    const noCorp = decideCorporation(
      { kind: "no-corporation", at: 0, playerMoney: 1e12, bitNode: 3, hasAccess: true },
      { ...DEFAULTS.corporation, autoCreate: false },
    );
    expect(noCorp.actions).toEqual([]);
  });
});
