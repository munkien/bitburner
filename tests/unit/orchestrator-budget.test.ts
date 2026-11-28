import { describe, expect, it } from "vitest";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { effectiveReserve, evaluateSpend } from "../../packages/suite/src/orchestrator/budget";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { GEN1, makeConfig, makeObservation } from "./orchestrator-fixtures";

const PRICE = 70_000_000;
const RESERVE = 50_000_000;

function setupPurchase(balance: number) {
  const fixture = loadBn1Fixture("sf4");
  const fake = createFakeNs({ fixture, scriptRam: {} });
  fake.mutate.setMoney(balance);
  fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
  const config = makeConfig({ spending: { reserve: RESERVE }, augmentations: { keepReserve: 0 } });
  const executor = createActionExecutor(fake.ns, { config });
  return { fake, config, executor, balance };
}

function purchaseDecision() {
  return {
    phase: "augments" as const,
    target: GEN1,
    nextGoal: `buy ${GEN1}`,
    reason: "budget invariant",
    actions: [
      {
        type: "purchaseAugmentation" as const,
        faction: "CyberSec",
        name: GEN1,
        price: PRICE,
        reason: "affordable",
      },
    ],
    warnings: [],
    thresholds: {},
    parked: false,
  };
}

describe("orchestrator budget", () => {
  it("allows a purchase that keeps the reserve", () => {
    expect(evaluateSpend({ label: "aug", balance: 1_000, cost: 400, reserve: 500 })).toMatchObject({
      allowed: true,
      balanceAfter: 600,
    });
  });

  it("refuses a purchase that would breach the reserve", () => {
    const decision = evaluateSpend({ label: "aug", balance: 1_000, cost: 600, reserve: 500 });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/below reserve/i);
  });

  it("refuses a negative or non-finite cost", () => {
    expect(evaluateSpend({ label: "aug", balance: 1, cost: -1, reserve: 0 }).allowed).toBe(false);
    expect(
      evaluateSpend({ label: "aug", balance: 1, cost: Number.POSITIVE_INFINITY, reserve: 0 })
        .allowed,
    ).toBe(false);
  });

  it("allows a $0 purchase even when the balance is already below the reserve", () => {
    const decision = evaluateSpend({
      label: "The Red Pill",
      balance: 12_000_000,
      cost: 0,
      reserve: 1e12,
    });
    expect(decision).toEqual({
      allowed: true,
      balanceAfter: 12_000_000,
      reason: "allow The Red Pill: zero cost",
    });
  });

  it("allows a $0 purchase with a zero balance", () => {
    expect(evaluateSpend({ label: "aug", balance: 0, cost: 0, reserve: 500 })).toMatchObject({
      allowed: true,
      balanceAfter: 0,
    });
  });

  it("still refuses negative, NaN and infinite costs below the reserve, leaving the balance untouched", () => {
    for (const cost of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const decision = evaluateSpend({ label: "aug", balance: 100, cost, reserve: 500 });
      expect(decision.allowed).toBe(false);
      expect(decision.balanceAfter).toBe(100);
      expect(decision.reason).toMatch(/invalid cost/);
    }
  });

  it("still refuses a tiny positive cost when the balance is below the reserve", () => {
    const decision = evaluateSpend({ label: "aug", balance: 100, cost: 1e-9, reserve: 500 });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/below reserve/i);
  });

  it("leaves the balance at or above max(spending.reserve, keepReserve) on an allowed purchase", async () => {
    const { fake, config, executor, balance } = setupPurchase(PRICE + RESERVE + 10_000_000);
    expect(effectiveReserve(config)).toBe(RESERVE);

    const result = await executor.execute(purchaseDecision(), {
      observation: makeObservation({
        player: { money: balance, hackingLevel: 1, portOpeners: [] },
      }),
      ledger: createLedger("run", 0),
      now: 1,
    });

    const floor = Math.max(config.spending.reserve, config.augmentations.keepReserve);
    expect(result.results[0]?.ok).toBe(true);
    expect(fake.inspect().money).toBe(60_000_000);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(floor);
    expect(fake.inspect().purchasedAugmentations).toEqual([GEN1]);
  });

  it("allows the boundary case where the balance after spending equals the reserve", async () => {
    const { fake, config, executor, balance } = setupPurchase(PRICE + RESERVE);

    const result = await executor.execute(purchaseDecision(), {
      observation: makeObservation({
        player: { money: balance, hackingLevel: 1, portOpeners: [] },
      }),
      ledger: createLedger("run", 0),
      now: 2,
    });

    expect(result.results[0]?.ok).toBe(true);
    expect(fake.inspect().money).toBe(RESERVE);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(effectiveReserve(config));
    expect(fake.inspect().purchasedAugmentations).toEqual([GEN1]);
  });

  it("refuses a purchase that would leave the balance below the configured reserve", async () => {
    const { fake, config, executor, balance } = setupPurchase(PRICE + RESERVE - 1);

    const result = await executor.execute(purchaseDecision(), {
      observation: makeObservation({
        player: { money: balance, hackingLevel: 1, portOpeners: [] },
      }),
      ledger: createLedger("run", 0),
      now: 3,
    });

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/below reserve/i);
    expect(fake.inspect().money).toBe(balance);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(
      Math.max(config.spending.reserve, config.augmentations.keepReserve),
    );
    expect(fake.inspect().purchasedAugmentations).toEqual([]);
  });
});
