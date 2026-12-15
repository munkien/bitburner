import { describe, expect, it } from "vitest";
import { executeCorporation } from "../../packages/suite/src/corporation/execute.ts";
import { observeCorporation } from "../../packages/suite/src/corporation/observe.ts";
import type { CorporationAction, CorporationDecision } from "../../packages/suite/src/corporation/types.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withCorporationWorld } from "../../packages/suite/src/testing/fixtures.ts";

function setup() {
  const base = loadBn1Fixture("fresh");
  const fixture = withCorporationWorld(base, {
    bitNode: 3,
    sourceFile3: 3,
    corporation: {
      name: "TestCorp",
      funds: 120e9,
      divisions: [
        {
          name: "Agriculture",
          industry: "Agriculture",
          city: "Sector-12",
          officeSize: 3,
          warehouseSize: 100,
        },
      ],
    },
  });
  const fake = createFakeNs({ fixture });
  fake.mutate.setMoney(1e12);
  return fake;
}

const decision = (actions: readonly CorporationAction[]): CorporationDecision => ({
  actions,
  reason: "test",
  nextGoal: "test",
});

describe("corporation executor guards", () => {
  it("uses live unlock costs and enforces the module reserve", () => {
    const fake = setup();
    const obs = observeCorporation(fake.ns, 0, "Sector-12");
    if (obs.kind !== "available") throw new Error("expected available");
    const line = (): void => undefined;
    const result = executeCorporation(
      decision([
        {
          type: "purchaseUnlock",
          unlock: "Office API",
          cost: 1,
          reason: "test hostile cost",
        },
      ]),
      fake.ns,
      { reserve: 1e9, maxSpendShare: 1, maxBuysPerCycle: 5 },
      { obs, log: line },
    );
    expect(result.results[0]).toMatchObject({ action: "purchaseUnlock", ok: true, cost: 50e9 });
    expect(fake.ns.corporation.hasUnlock("Office API")).toBe(true);

    const poor = setup();
    poor.mutate.setCorporationWorld({
      corporation: { name: "Poor", funds: 1_000_000_000, divisions: [] },
    });
    const poorObs = observeCorporation(poor.ns, 0, "Sector-12");
    if (poorObs.kind !== "available") throw new Error("expected available");
    const refused = executeCorporation(
      decision([
        {
          type: "purchaseUnlock",
          unlock: "Office API",
          cost: 1,
          reason: "test",
        },
      ]),
      poor.ns,
      { reserve: 1_000_000_000, maxSpendShare: 1, maxBuysPerCycle: 5 },
      { obs: poorObs, log: line },
    );
    expect(refused.results[0]).toMatchObject({ ok: false });
    expect(poor.ns.corporation.hasUnlock("Office API")).toBe(false);
  });

  it("guards corporation-fund spending by cap and maxBuysPerCycle", () => {
    const fake = setup();
    const obs = observeCorporation(fake.ns, 0, "Sector-12");
    if (obs.kind !== "available") throw new Error("expected available");
    const result = executeCorporation(
      decision([
        { type: "purchaseUnlock", unlock: "Office API", cost: 1, reason: "a" },
        { type: "purchaseUnlock", unlock: "Warehouse API", cost: 1, reason: "b" },
      ]),
      fake.ns,
      { reserve: 1_000_000_000, maxSpendShare: 1, maxBuysPerCycle: 1 },
      { obs, log: () => undefined },
    );
    expect(result.results.filter((r) => r.ok).length).toBe(1);
    expect(result.spendStop).toMatch(/maxBuysPerCycle|cap/);
  });

  it("guards creation against the player's wallet reserve", () => {
    const base = loadBn1Fixture("fresh");
    const fake = createFakeNs({
      fixture: withCorporationWorld(base, { bitNode: 3, sourceFile3: 3 }),
    });
    fake.mutate.setMoney(160e9);
    const obs = observeCorporation(fake.ns, 0, "Sector-12");
    if (obs.kind !== "no-corporation") throw new Error("expected no-corporation");
    const ok = executeCorporation(
      decision([{ type: "createCorporation", name: "Ok", selfFund: true, cost: 150e9, reason: "test" }]),
      fake.ns,
      { reserve: 0, maxSpendShare: 1, maxBuysPerCycle: 1, playerReserve: 10e9 },
      { obs, log: () => undefined },
    );
    expect(ok.results[0]).toMatchObject({ ok: true });
    expect(fake.ns.corporation.hasCorporation()).toBe(true);
    expect(fake.peek.money()).toBe(10e9);

    const poor = createFakeNs({
      fixture: withCorporationWorld(loadBn1Fixture("fresh"), { bitNode: 3, sourceFile3: 3 }),
    });
    poor.mutate.setMoney(151e9);
    const poorObs = observeCorporation(poor.ns, 0, "Sector-12");
    if (poorObs.kind !== "no-corporation") throw new Error("expected no-corporation");
    const refused = executeCorporation(
      decision([{ type: "createCorporation", name: "No", selfFund: true, cost: 1, reason: "test" }]),
      poor.ns,
      { reserve: 0, maxSpendShare: 1, maxBuysPerCycle: 1, playerReserve: 10e9 },
      { obs: poorObs, log: () => undefined },
    );
    expect(refused.results[0]).toMatchObject({ ok: false });
    expect(poor.ns.corporation.hasCorporation()).toBe(false);
  });
});
