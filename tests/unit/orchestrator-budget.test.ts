import { describe, expect, it } from "vitest";
import { evaluateSpend } from "../../packages/suite/src/orchestrator/budget";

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
});
