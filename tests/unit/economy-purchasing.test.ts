import { describe, expect, it } from "vitest";
import { effectiveReserve } from "../../packages/suite/src/orchestrator/budget";
import {
  effectiveCloudServerCap,
  homeRamUpgradeCount,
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
      homeRam: {
        ...base.spending.homeRam,
        cap: options.homeCap ?? base.spending.homeRam.cap,
      },
      cloudServers: { cap: options.cloudCap ?? base.spending.cloudServers.cap },
    },
  };
}

/** v3.0.1 getUpgradeHomeRamCost with HomeComputerRamCost = 1 in BN1. */
function gameHomeRamCost(maxRam: number): number {
  return maxRam * 32_000 * Math.pow(1.58, Math.log2(maxRam));
}

describe("economy purchasing", () => {
  it("buys a home RAM upgrade through the budget and doubles home RAM", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(1_000_000);
    const config = configWith({ reserve: 0, homeCap: 5 });

    const cost = fake.ns.singularity.getUpgradeHomeRamCost();
    // 4 GB pinned: 4 * 32000 * 1.58^log2(4) = 319539.2
    expect(cost).toBeCloseTo(319_539.2, 6);
    expect(cost).toBeCloseTo(gameHomeRamCost(4), 9);
    const outcome = purchaseHomeRam(fake.ns, config);

    expect(outcome.plan.allowed).toBe(true);
    expect(outcome.ok).toBe(true);
    expect(outcome.balance).toBeCloseTo(1_000_000 - cost, 6);
    expect(fake.ns.getServerMaxRam("home")).toBe(8);
    expect(fake.inspect().logs.join("\n")).toMatch(/homeRam rule=cap\+reserve/);
  });

  it("pins the v3.0.1 home RAM costs at 4, 8 and 16 GB", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(1_000_000_000);

    expect(fake.ns.getServerMaxRam("home")).toBe(4);
    expect(fake.ns.singularity.getUpgradeHomeRamCost()).toBeCloseTo(319_539.2, 6);
    fake.ns.singularity.upgradeHomeRam();
    expect(fake.ns.getServerMaxRam("home")).toBe(8);
    expect(fake.ns.singularity.getUpgradeHomeRamCost()).toBeCloseTo(1_009_743.872, 6);
    fake.ns.singularity.upgradeHomeRam();
    expect(fake.ns.getServerMaxRam("home")).toBe(16);
    expect(fake.ns.singularity.getUpgradeHomeRamCost()).toBeCloseTo(3_190_790.63552, 5);
  });

  it("re-derives the upgrade count from home maxRam, ignoring no caller counter", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const config = configWith({ reserve: 0 });
    expect(homeRamUpgradeCount(fake.ns, config)).toBe(0);
    fake.mutate.setMoney(10_000_000);
    fake.ns.singularity.upgradeHomeRam();
    expect(homeRamUpgradeCount(fake.ns, config)).toBe(1);
    fake.ns.singularity.upgradeHomeRam();
    expect(homeRamUpgradeCount(fake.ns, config)).toBe(2);
  });

  it("refuses below the configured reserve and touches no money", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(500_000);
    const config = configWith({ reserve: 200_000, homeCap: 5 });

    const cost = fake.ns.singularity.getUpgradeHomeRamCost();
    const outcome = purchaseHomeRam(fake.ns, config);

    expect(outcome.plan.allowed).toBe(false);
    expect(outcome.plan.balanceAfter).toBeCloseTo(500_000 - cost, 6);
    expect(outcome.plan.reason).toMatch(/below reserve/i);
    expect(outcome.ok).toBe(false);
    expect(fake.inspect().money).toBe(500_000);
    expect(fake.ns.getServerMaxRam("home")).toBe(4);
  });

  it("refuses once the configured home RAM step cap is reached", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(10_000_000);
    const config = configWith({ reserve: 0, homeCap: 2 });

    // The count is re-derived from home maxRam on every call; the caller never
    // supplies it, so a stale counter cannot bypass the cap.
    const second = purchaseHomeRam(fake.ns, config);
    expect(second.plan.allowed).toBe(true);
    expect(fake.ns.getServerMaxRam("home")).toBe(8);
    const third = purchaseHomeRam(fake.ns, config);
    expect(third.plan.allowed).toBe(true);
    expect(fake.ns.getServerMaxRam("home")).toBe(16);
    const fourth = purchaseHomeRam(fake.ns, config);
    expect(fourth.plan.allowed).toBe(false);
    expect(fourth.plan.reason).toMatch(/cap 2/);
    expect(fourth.ok).toBe(false);
  });

  it("a cap change changes the number of upgrades without a code edit", () => {
    function upgradesFor(homeCap: number): number {
      const fixture = loadBn1Fixture("sf4");
      const fake = createFakeNs({ fixture, scriptRam: {} });
      fake.mutate.setMoney(100_000_000);
      const config = configWith({ reserve: 0, homeCap });
      let count = 0;
      for (let index = 0; index < 10; index += 1) {
        const outcome = purchaseHomeRam(fake.ns, config);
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
    const fixture = loadBn1Fixture("sf4");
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

  it("buys into a free pserv hostname after a cloud server is deleted", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(10_000_000);
    const config = configWith({ reserve: 0, cloudCap: 2 });

    expect(purchaseNextCloudServer(fake.ns, config).ok).toBe(true);
    expect(purchaseNextCloudServer(fake.ns, config).ok).toBe(true);
    expect(fake.ns.getPurchasedServers()).toEqual(["pserv-0", "pserv-1"]);
    expect(fake.ns.cloud.deleteServer("pserv-0")).toBe(true);

    const third = purchaseNextCloudServer(fake.ns, config);
    expect(third.ok).toBe(true);
    expect(third.plan.hostname).toBe("pserv-0");
    expect(fake.ns.getPurchasedServers()).toContain("pserv-0");
    expect(fake.ns.getServerMaxRam("pserv-0")).toBe(16);
  });

  it("caps cloud purchases at the live game limit when it is below the configured cap", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(10_000_000);
    const config = configWith({ reserve: 0, cloudCap: 25 });
    expect(effectiveCloudServerCap(config, 2)).toBe(2);
    expect(effectiveCloudServerCap(config)).toBe(25);

    fake.mutate.setMoney(1_000_000_000_000);
    fake.mutate.setSleeveWorld({ bitNode: 10 });
    expect(fake.ns.cloud.getServerLimit()).toBe(15);
    for (let index = 0; index < 15; index += 1) {
      expect(purchaseNextCloudServer(fake.ns, config).ok).toBe(true);
    }
    const sixteenth = purchaseNextCloudServer(fake.ns, config);
    expect(sixteenth.ok).toBe(false);
    expect(sixteenth.plan.reason).toMatch(/cap 15/);
    expect(fake.ns.getPurchasedServers()).toHaveLength(15);
    const logs = fake.inspect().logs.join("\n");
    expect(logs).toContain("gameLimit=15");
    expect(logs).toContain("count=15/15");

    const zero = planCloudServerPurchase({
      balance: 1_000_000,
      purchasedCount: 0,
      cost: 440_000,
      ram: 8,
      serverLimit: 0,
      config,
    });
    expect(zero.allowed).toBe(false);
    expect(zero.reason).toMatch(/cap 0/);
  });

  it("refuses a cloud server that would breach the reserve", () => {
    const fixture = loadBn1Fixture("sf4");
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

  it("logs the configured cap and effective reserve for allowed and refused purchases", () => {
    // Allowed home RAM.
    const allowedFake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    allowedFake.mutate.setMoney(10_000_000);
    const allowedConfig = configWith({ reserve: 1_000_000, homeCap: 5, cloudCap: 3 });
    expect(purchaseHomeRam(allowedFake.ns, allowedConfig).ok).toBe(true);
    const allowedHomeLog = allowedFake.inspect().logs.join("\n");
    expect(allowedHomeLog).toContain(`cap=5`);
    expect(allowedHomeLog).toContain(`reserve=${effectiveReserve(allowedConfig)}`);

    // Refused home RAM.
    const refusedFake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    refusedFake.mutate.setMoney(500_000);
    const refusedConfig = configWith({ reserve: 200_000, homeCap: 5, cloudCap: 3 });
    expect(purchaseHomeRam(refusedFake.ns, refusedConfig).ok).toBe(false);
    const refusedHomeLog = refusedFake.inspect().logs.join("\n");
    expect(refusedHomeLog).toContain(`cap=5`);
    expect(refusedHomeLog).toContain(`reserve=${effectiveReserve(refusedConfig)}`);

    // Allowed and refused cloud servers.
    const cloudFake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    cloudFake.mutate.setMoney(10_000_000);
    const cloudConfig = configWith({ reserve: 1_000_000, cloudCap: 1 });
    expect(purchaseNextCloudServer(cloudFake.ns, cloudConfig).ok).toBe(true);
    expect(purchaseNextCloudServer(cloudFake.ns, cloudConfig).ok).toBe(false);
    const cloudLog = cloudFake.inspect().logs.join("\n");
    expect(cloudLog).toContain(`cap=1`);
    expect(cloudLog).toContain(`reserve=${effectiveReserve(cloudConfig)}`);
    expect(cloudLog.match(/cloudServer rule=cap\+reserve/g)).toHaveLength(2);
  });
});

describe("home RAM when singularity is locked (fresh BN1)", () => {
  it("refuses with a reason instead of throwing", () => {
    const printed: string[] = [];
    const ns = {
      getPlayer: () => ({ money: 1_000, skills: { hacking: 1 }, mults: {} }),
      getServerMaxRam: () => 8,
      print: (line: string) => printed.push(line),
      singularity: new Proxy(
        {},
        {
          get: () => () => {
            throw new Error("This singularity function requires Source-File 4");
          },
        },
      ),
    } as unknown as Parameters<typeof purchaseHomeRam>[0];

    const outcome = purchaseHomeRam(ns, makeConfig());

    expect(outcome.ok).toBe(false);
    expect(outcome.plan.allowed).toBe(false);
    expect(outcome.plan.reason).toMatch(/Source-File 4/);
    expect(printed.join(" ")).toMatch(/singularity is locked/);
  });
});
