import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  planCloudServerPurchase,
  planHomeRamPurchase,
} from "../../packages/suite/src/economy/purchasing";
import { makeConfig } from "../unit/orchestrator-fixtures";

function configWithReserve(reserve: number) {
  const base = makeConfig({ augmentations: { keepReserve: 0 } });
  return { ...base, spending: { ...base.spending, reserve } };
}

const finite = (min: number, max: number) =>
  fc.double({ min, max, noNaN: true }).filter((value) => Number.isFinite(value));

describe("economy purchasing properties", () => {
  it("over any balance, the home-RAM purchase is allowed exactly when the reserve survives", () => {
    const COST = 400_000;
    const RESERVE = 1_000_000;
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5_000_000 }), (balance) => {
        const plan = planHomeRamPurchase({
          balance,
          upgradesPurchased: 0,
          cost: COST,
          config: configWithReserve(RESERVE),
        });
        expect(plan.allowed).toBe(balance - COST >= RESERVE);
        if (plan.allowed) {
          expect(plan.balanceAfter).toBeGreaterThanOrEqual(RESERVE);
        } else {
          expect(plan.reason).toMatch(/below reserve/i);
          expect(plan.balanceAfter).toBe(balance - COST);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("over any balance and cost, no plan spends past the reserve", () => {
    fc.assert(
      fc.property(
        finite(0, 1_000_000_000_000),
        finite(0, 1_000_000_000_000),
        finite(0, 1_000_000_000_000),
        (balance, cost, reserve) => {
          const config = configWithReserve(reserve);
          const home = planHomeRamPurchase({
            balance,
            upgradesPurchased: 0,
            cost,
            config,
          });
          const cloud = planCloudServerPurchase({
            balance,
            purchasedCount: 0,
            cost,
            ram: 8,
            config,
          });
          for (const plan of [home, cloud]) {
            // A $0 purchase is always allowed and spends nothing; every
            // positive cost must leave the reserve intact.
            if (cost === 0) {
              expect(plan.allowed).toBe(true);
              expect(plan.balanceAfter).toBe(balance);
            } else if (plan.allowed) {
              expect(plan.balanceAfter).toBeGreaterThanOrEqual(reserve);
              expect(plan.balanceAfter).toBe(balance - cost);
            } else {
              expect(balance - cost).toBeLessThan(reserve);
            }
          }
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("never allows a purchase at the configured cap, whatever the balance", () => {
    const base = makeConfig({ augmentations: { keepReserve: 0 } });
    const config = {
      ...base,
      spending: {
        ...base.spending,
        reserve: 0,
        homeRam: { ...base.spending.homeRam, cap: 2 },
        cloudServers: { cap: 2 },
      },
    };
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000_000 }), (balance) => {
        const home = planHomeRamPurchase({
          balance,
          upgradesPurchased: 2,
          cost: 1,
          config,
        });
        const cloud = planCloudServerPurchase({
          balance,
          purchasedCount: 2,
          cost: 1,
          ram: 8,
          config,
        });
        expect(home.allowed).toBe(false);
        expect(cloud.allowed).toBe(false);
        expect(home.reason).toMatch(/cap 2/);
        expect(cloud.reason).toMatch(/cap 2/);
      }),
      { numRuns: 1000 },
    );
  });
});
