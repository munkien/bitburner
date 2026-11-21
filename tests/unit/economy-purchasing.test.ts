import { describe, expect, it } from "vitest";
import {
  planCloudServerPurchase,
  planHomeRamPurchase,
  purchaseHomeRam,
  purchaseNextCloudServer,
} from "../../packages/suite/src/economy/purchasing";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { makeConfig } from "./orchestrator-fixtures";

function configWith(options: { reserve?: number; homeCap?: number; cloudCap?: number } = {}) {
  const base = makeConfig({ augmentations: { keepReserve: 0 } });
  return {
    ...base,
    spending: {
      ...base.spending,
      reserve: options.reserve ?? 0,
      homeRam: { cap: options.homeCap ?? base.spending.homeRam.cap },
      cloudServers: { cap: options.cloudCap ?? base.spending.cloudServers.cap },
    },
  };
}

describe("economy purchasing", () => {
  it("buys a home RAM upgrade through the budget and doubles home RAM", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(1_000_000);
    const config = configWith({ reserve: 0, homeCap: 5 });

    const cost = fake.ns.getUpgradeHomeRamCost();
    expect(cost).toBe(400_000);
    const outcome = purchaseHomeRam(fake.ns, config, 0);

    expect(outcome.plan.allowed).toBe(true);
    expect(outcome.ok).toBe(true);
    expect(outcome.balance).toBe(1_000_000 - cost);
    expect(fake.ns.getServerMaxRam("home")).toBe(8);
    expect(fake.inspect().logs.join("\n")).toMatch(/homeRam rule=cap\+reserve/);
  });

  it("refuses below the configured reserve and touches no money", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(500_000);
    const config = configWith({ reserve: 200_000, homeCap: 5 });

    const outcome = purchaseHomeRam(fake.ns, config, 0);

    expect(outcome.plan.allowed).toBe(false);
    expect(outcome.plan.balanceAfter).toBe(100_000);
    expect(outcome.plan.reason).toMatch(/below reserve/i);
    expect(outcome.ok).toBe(false);
    expect(fake.inspect().money).toBe(500_000);
    expect(fake.ns.getServerMaxRam("home")).toBe(4);
  });

  it("refuses once the configured home RAM step cap is reached", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(10_000_000);
    const config = configWith({ reserve: 0, homeCap: 2 });

    const second = purchaseHomeRam(fake.ns, config, 1);
    expect(second.plan.allowed).toBe(true);
    const third = purchaseHomeRam(fake.ns, config, 2);
    expect(third.plan.allowed).toBe(false);
    expect(third.plan.reason).toMatch(/cap 2/);
    expect(third.ok).toBe(false);
  });

  it("a cap change changes the number of upgrades without a code edit", () => {
    function upgradesFor(homeCap: number): number {
      const fixture = loadBn1Fixture("fresh");
      const fake = createFakeNs({ fixture, scriptRam: {} });
      fake.mutate.setMoney(100_000_000);
      const config = configWith({ reserve: 0, homeCap });
      let count = 0;
      for (let index = 0; index < 10; index += 1) {
        const outcome = purchaseHomeRam(fake.ns, config, count);
        if (!outcome.ok) {
          break;
        }
        count += 1;
      }
      return count;
    }

    expect(upgradesFor(1)).toBe(1);
    expect(upgradesFor(3)).toBe(3);
    expect(upgradesFor(3)).toBeGreaterThan(upgradesFor(1));
  });

  it("buys cloud servers until the configured cap and re-derives the count", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(10_000_000);
    const config = configWith({ reserve: 0, cloudCap: 1 });

    const first = purchaseNextCloudServer(fake.ns, config);
    expect(first.ok).toBe(true);
    expect(first.plan).toMatchObject({ targetRam: 8, hostname: "pserv-0" });
    expect(fake.ns.getPurchasedServers()).toEqual(["pserv-0"]);

    const second = purchaseNextCloudServer(fake.ns, config);
    expect(second.ok).toBe(false);
    expect(second.plan.reason).toMatch(/cap 1/);
    expect(fake.ns.getPurchasedServers()).toEqual(["pserv-0"]);
  });

  it("refuses a cloud server that would breach the reserve", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(500_000);
    const config = configWith({ reserve: 100_000, cloudCap: 3 });

    const outcome = purchaseNextCloudServer(fake.ns, config);

    expect(outcome.plan.allowed).toBe(false);
    expect(outcome.plan.reason).toMatch(/below reserve/i);
    expect(fake.ns.getPurchasedServers()).toEqual([]);
    expect(fake.inspect().money).toBe(500_000);
  });

  it("plans home RAM and cloud servers through the same budget function", () => {
    const config = configWith({ reserve: 1_000_000, homeCap: 5, cloudCap: 3 });
    const home = planHomeRamPurchase({
      balance: 1_500_000,
      upgradesPurchased: 0,
      cost: 400_000,
      config,
    });
    const cloud = planCloudServerPurchase({
      balance: 1_500_000,
      purchasedCount: 0,
      cost: 440_000,
      ram: 8,
      config,
    });
    expect(home.allowed).toBe(true);
    expect(home.balanceAfter).toBe(1_100_000);
    expect(cloud.allowed).toBe(true);
    expect(cloud.balanceAfter).toBe(1_060_000);
  });
});
