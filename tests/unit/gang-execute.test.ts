import { describe, expect, it } from "vitest";
import { executeGang } from "../../packages/suite/src/gang/execute.ts";
import { observeGang } from "../../packages/suite/src/gang/observe.ts";
import type { GangDecision } from "../../packages/suite/src/gang/types.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withGangWorld } from "../../packages/suite/src/testing/fixtures.ts";

function setup(money: number) {
  const fixture = withGangWorld(loadBn1Fixture("fresh"), {
    faction: "Slum Snakes",
    isHacking: true,
    respect: 1000,
    wanted: 1,
    territory: 0.2,
    members: [{ name: "A", task: "Ransomware" }],
    bitNode: 2,
    sourceFile2: 2,
  });
  const fake = createFakeNs({ fixture });
  fake.mutate.setMoney(money);
  return fake;
}

const emptyDecision = (cost: number): GangDecision => ({
  profile: "balanced",
  recruit: [],
  taskChanges: [],
  equipmentPurchases: [
    {
      member: "A",
      equipment: "Baseball Bat",
      cost,
      reason: "test",
    },
  ],
  ascensions: [],
  warfare: null,
  reason: "test",
  nextGoal: "test",
});

describe("gang executor guards", () => {
  it("re-reads the live price and reserves money rather than trusting the decision cost", () => {
    const fake = setup(1_000_000);
    const obs = observeGang(fake.ns, 0);
    expect(obs.kind).toBe("available");
    if (obs.kind !== "available") throw new Error("expected available");
    const lines: string[] = [];
    const log = (line: string): void => {
      lines.push(line);
    };
    const result = executeGang(
      emptyDecision(1),
      fake.ns,
      { reserve: 0, maxSpendShare: 1, maxBuysPerCycle: 5 },
      { obs, log },
    );
    // Real Baseball Bat costs $1m / discount < $1m? It fits with reserve 0 here;
    // use reserve above the live balance instead to prove live spend refusal.
    expect(result.purchases).toHaveLength(1);
    expect(result.purchases[0]?.cost).toBeGreaterThan(1);

    const poor = setup(1_000_000);
    const poorObs = observeGang(poor.ns, 0);
    if (poorObs.kind !== "available") throw new Error("expected available");
    const refused = executeGang(
      emptyDecision(1),
      poor.ns,
      { reserve: 999_999_999, maxSpendShare: 1, maxBuysPerCycle: 5 },
      { obs: poorObs, log: () => undefined },
    );
    expect(refused.purchases).toEqual([]);
    expect(refused.spendStop).toMatch(/reserve|cap/);
    expect(poor.peek.money()).toBe(1_000_000);
  });

  it("enforces maxBuysPerCycle and the evaluation cap", () => {
    const fake = setup(100_000_000);
    const obs = observeGang(fake.ns, 0);
    if (obs.kind !== "available") throw new Error("expected available");
    const decision: GangDecision = {
      ...emptyDecision(1),
      equipmentPurchases: [
        { member: "A", equipment: "Baseball Bat", cost: 1, reason: "a" },
        { member: "A", equipment: "Bulletproof Vest", cost: 1, reason: "b" },
      ],
    };
    const result = executeGang(
      decision,
      fake.ns,
      { reserve: 10_000_000, maxSpendShare: 0.02, maxBuysPerCycle: 1 },
      { obs, log: () => undefined },
    );
    expect(result.purchases).toHaveLength(1);
    expect(result.budget.spent).toBeGreaterThan(0);
    expect(result.spendStop).toMatch(/maxBuysPerCycle|cap|reserve/);
  });
});
