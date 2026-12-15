import { describe, expect, it } from "vitest";
import type { FixtureCorporationWorld } from "../../packages/suite/src/testing/fixtures.ts";
import { createFakeNs, UnmockedNsCall, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withCorporationWorld } from "../../packages/suite/src/testing/fixtures.ts";

function setup(world: FixtureCorporationWorld = { bitNode: 3, sourceFile3: 3 }): FakeNsHandle {
  const fixture = withCorporationWorld(loadBn1Fixture("fresh"), world);
  const fake = createFakeNs({ fixture });
  fake.mutate.setMoney(1e12);
  return fake;
}

describe("fake corporation world", () => {
  it("reports no corporation, checks access, and creates a self-funded corporation", () => {
    const fake = setup();
    expect(fake.ns.corporation.hasCorporation()).toBe(false);
    expect(fake.ns.corporation.canCreateCorporation(true)).toBe("Success");
    expect(() => fake.ns.corporation.getCorporation()).toThrow(/Must own a corporation/);
    const before = fake.peek.money();
    expect(fake.ns.corporation.createCorporation("TestCorp", true)).toBe(true);
    expect(fake.peek.money()).toBe(before - 150e9);
    expect(fake.ns.corporation.hasCorporation()).toBe(true);
    expect(fake.ns.corporation.getCorporation()).toMatchObject({
      name: "TestCorp",
      funds: 150e9,
      divisions: [],
      public: false,
    });
    expect(fake.ns.corporation.createCorporation("Again", true)).toBe(false);
  });

  it("denies creation without SF3/BN3 access", () => {
    const fake = setup({ bitNode: 1, sourceFile3: 0 });
    expect(fake.ns.corporation.canCreateCorporation(true)).toBe("NoSf3OrDisabled");
    expect(fake.ns.corporation.createCorporation("No", true)).toBe(false);
  });

  it("founds divisions, gates office/warehouse APIs on unlocks, and manages staff and materials", () => {
    const fake = setup();
    fake.ns.corporation.createCorporation("TestCorp", true);
    fake.ns.corporation.expandIndustry("Agriculture", "Agriculture");
    expect(fake.ns.corporation.getCorporation().divisions).toEqual(["Agriculture"]);
    expect(fake.ns.corporation.getDivision("Agriculture").industry).toBe("Agriculture");
    expect(() => fake.ns.corporation.getOffice("Agriculture", "Sector-12")).toThrow(/access/);
    expect(() => fake.ns.corporation.getWarehouse("Agriculture", "Sector-12")).toThrow(/access/);
    expect(() => fake.ns.corporation.purchaseUnlock("Office API")).not.toThrow();
    expect(() => fake.ns.corporation.purchaseUnlock("Warehouse API")).not.toThrow();
    expect(fake.ns.corporation.hasUnlock("Office API")).toBe(true);

    const office0 = fake.ns.corporation.getOffice("Agriculture", "Sector-12");
    expect(office0.size).toBe(3);
    const cost = fake.ns.corporation.getOfficeSizeUpgradeCost("Agriculture", "Sector-12", 3);
    expect(cost).toBeCloseTo(4.36e9, 0);
    fake.ns.corporation.upgradeOfficeSize("Agriculture", "Sector-12", 3);
    for (let i = 0; i < 6; i += 1) {
      expect(fake.ns.corporation.hireEmployee("Agriculture", "Sector-12")).toBe(true);
    }
    expect(fake.ns.corporation.hireEmployee("Agriculture", "Sector-12")).toBe(false);
    expect(fake.ns.corporation.setJobAssignment("Agriculture", "Sector-12", "Operations", 3)).toBe(true);
    expect(fake.ns.corporation.setJobAssignment("Agriculture", "Sector-12", "Engineer", 1)).toBe(true);
    expect(fake.ns.corporation.setJobAssignment("Agriculture", "Sector-12", "Business", 1)).toBe(true);
    expect(fake.ns.corporation.setJobAssignment("Agriculture", "Sector-12", "Management", 1)).toBe(true);
    expect(fake.ns.corporation.getOffice("Agriculture", "Sector-12").numEmployees).toBe(6);

    const warehouse = fake.ns.corporation.getWarehouse("Agriculture", "Sector-12");
    expect(warehouse.size).toBe(100);
    expect(warehouse.city).toBe("Sector-12");
    const water = fake.ns.corporation.getMaterial("Agriculture", "Sector-12", "Water");
    expect(water.marketPrice).toBe(1500);
    const fundsBefore = fake.ns.corporation.getCorporation().funds;
    fake.ns.corporation.bulkPurchase("Agriculture", "Sector-12", "Water", 100);
    fake.ns.corporation.bulkPurchase("Agriculture", "Sector-12", "Chemicals", 100);
    expect(fake.ns.corporation.getMaterial("Agriculture", "Sector-12", "Water").stored).toBe(100);
    expect(fake.ns.corporation.getCorporation().funds).toBeLessThan(fundsBefore);
    fake.ns.corporation.sellMaterial("Agriculture", "Sector-12", "Plants", "MAX", "MP");
    fake.ns.corporation.sellMaterial("Agriculture", "Sector-12", "Food", "MAX", "MP");
    const materials = fake.ns.corporation.getMaterial("Agriculture", "Sector-12", "Plants");
    expect(materials.desiredSellAmount).toBe("MAX");
    expect(materials.desiredSellPrice).toBe("MP");

    fake.advanceCorporation(60);
    const division = fake.ns.corporation.getDivision("Agriculture");
    expect(division.lastCycleRevenue).toBeGreaterThan(0);
    expect(division.lastCycleRevenue).toBeGreaterThan(division.lastCycleExpenses);
  });

  it("computes funding offers and accepts configured rounds", () => {
    const fake = setup();
    fake.ns.corporation.createCorporation("TestCorp", true);
    const offer = fake.ns.corporation.getInvestmentOffer();
    expect(offer.round).toBe(1);
    expect(offer.funds).toBeGreaterThan(0);
    const before = fake.ns.corporation.getCorporation().funds;
    expect(fake.ns.corporation.acceptInvestmentOffer()).toBe(true);
    expect(fake.ns.corporation.getCorporation().funds).toBeGreaterThan(before);
    expect(fake.ns.corporation.getInvestmentOffer().round).toBe(2);
  });

  it("still rejects methods outside the implemented surface", () => {
    const fake = setup();
    const corp = fake.ns.corporation as unknown as Record<string, unknown>;
    expect("goPublic" in corp).toBe(false);
    expect(() => corp["goPublic"]).toThrow(UnmockedNsCall);
  });
});
