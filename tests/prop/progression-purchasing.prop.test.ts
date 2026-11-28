import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  capReached,
  planAugmentationPurchase,
} from "../../packages/suite/src/progression/augmentations";
import { planProgression } from "../../packages/suite/src/progression/planner";
import {
  createLedger,
  recordAugmentationPurchase,
} from "../../packages/suite/src/orchestrator/ledger";
import {
  GEN1,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "../unit/orchestrator-fixtures";

const finite = (min: number, max: number) =>
  fc.double({ min, max, noNaN: true }).filter((value) => Number.isFinite(value));

const configWithReserve = (reserve: number, keepReserve: number) =>
  makeConfig({
    spending: { ...makeConfig().spending, reserve },
    augmentations: { priority: [GEN1], keepReserve },
  });

describe("progression augmentation properties", () => {
  it("over any balance, cost and reserves, a purchase is allowed exactly when the reserve survives", () => {
    fc.assert(
      fc.property(
        finite(0, 1_000_000_000_000),
        finite(0, 1_000_000_000_000),
        finite(0, 1_000_000_000_000),
        finite(0, 1_000_000_000_000),
        (balance, cost, reserve, keepReserve) => {
          const plan = planAugmentationPurchase({
            name: GEN1,
            faction: "CyberSec",
            price: cost,
            balance,
            config: configWithReserve(reserve, keepReserve),
          });
          const effectiveReserve = Math.max(reserve, keepReserve);

          // A $0 purchase is always allowed regardless of the reserve.
          expect(plan.allowed).toBe(cost === 0 || balance - cost >= effectiveReserve);
          if (plan.allowed) {
            expect(plan.balanceAfter).toBe(balance - cost);
            if (cost > 0) {
              expect(plan.balanceAfter).toBeGreaterThanOrEqual(effectiveReserve);
            }
          } else {
            expect(plan.reason).toMatch(/below reserve/i);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("never routes to a purchase once the configured augmentation cap is reached", () => {
    const observation = makeObservation({
      player: { money: 1_000_000_000_000, hackingLevel: 10, portOpeners: [] },
      factions: [makeFaction({ name: "CyberSec", rep: 10_000, augmentations: [GEN1] })],
      augmentations: [
        makeAugmentation({
          name: GEN1,
          price: 1,
          repRequirement: 10_000,
          factions: ["CyberSec"],
        }),
      ],
      ownedAugmentations: [GEN1],
    });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), GEN1, "CyberSec", 1);
    const config = makeConfig({
      spending: {
        ...makeConfig().spending,
        reserve: 0,
        augmentations: { cap: 1 },
      },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });

    expect(capReached(observation, ledger, config)).toBe(true);

    fc.assert(
      fc.property(finite(0, 1_000_000_000_000_000), (balance) => {
        const plan = planProgression(
          { ...observation, player: { money: balance, hackingLevel: 10, portOpeners: [] } },
          config,
          ledger,
        );
        expect(plan.intent.kind).toBe("install");
        expect(plan.intent.kind).not.toBe("purchase");
      }),
      { numRuns: 1000 },
    );
  });
});
