import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { planRooting, rootWithPlan } from "../../packages/suite/src/economy/rooting";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { makeServer } from "../unit/orchestrator-fixtures";

describe("economy rooting properties", () => {
  it("never spends past the plan budget or below the configured reserve", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2_000_000_000 }),
        fc.integer({ min: 0, max: 2_000_000_000 }),
        (reserve, extra) => {
          const balance = reserve + extra;
          const budget = balance - reserve;
          const fixture = loadBn1Fixture("fresh");
          const fake = createFakeNs({ fixture, scriptRam: {} });
          fake.mutate.setMoney(balance);
          const target = makeServer({
            hostname: "CSEC",
            requiredHackingSkill: 1,
            numOpenPortsRequired: 3,
            openPortCount: 0,
          });
          const plan = planRooting({
            target,
            hackingLevel: 1,
            owned: [],
            budget,
            reserve,
          });

          const result = rootWithPlan(fake.ns, plan);

          expect(result.spent).toBeLessThanOrEqual(plan.portPlan.budget);
          // Every darkweb spend is re-checked against live money, so the
          // reserve floor survives even a stale or over-generous plan.
          expect(fake.inspect().money).toBeGreaterThanOrEqual(reserve);
          expect(fake.inspect().money).toBeLessThanOrEqual(balance);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
