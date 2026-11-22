/**
 * S9: the stock scenario simulation.
 *
 * These tests drive the public `runStockScenario` entry point — the production
 * observe → decide → act tick path — and assert observable outcomes: the same
 * fixture produces byte-identical results twice, the result exposes real
 * trades/positions/P&L, and a restart resumes the durable fallback flags
 * without probing the refused capability again.
 */
import { describe, expect, it } from "vitest";
import { runStockScenario } from "../../packages/suite/src/simulation/runStockScenario.ts";
import { loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";

const FIXTURES = [
  "rally-one",
  "rally-five",
  "crash",
  "flat",
  "thin-liquidity",
  "short-refusing",
] as const;

describe("stock scenario simulation", () => {
  it.each(FIXTURES)("%s is deterministic across two runs", async (name) => {
    const first = await runStockScenario(name);
    const second = await runStockScenario(name);

    // No Math.random, no wall clock: the whole result (including the ledger,
    // observations, logs and call counts) must serialise identically.
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("exposes the rally entry as a real trade and a durable ledger", async () => {
    const result = await runStockScenario("rally-one");

    expect(result.name).toBe("rally-one");
    expect(result.access).toBe("4s");
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ kind: "enterLong", symbol: "ECP" });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({ symbol: "ECP", side: "buy" });
    expect(result.positions.find((position) => position.symbol === "ECP")?.longShares).toBe(
      result.trades[0]?.shares,
    );
    expect(result.ledger.stocks?.portfolio?.realizedPnl ?? 0).toBe(0);
    expect(result.logs.some((line) => /stocks: enterLong symbol=ECP .*cap=1/.test(line))).toBe(
      true,
    );
    expect(result.updates).toBeGreaterThan(0);
    expect(result.cycles).toHaveLength(result.updates);
    expect(result.halted).toBe(false);
  });

  it("keeps the crash exit and portfolio halt visible in the trace", async () => {
    const result = await runStockScenario("crash");

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ kind: "exitLong", symbol: "ECP" });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({ symbol: "ECP", side: "sell", price: 7 });
    expect(result.ledger.stocks?.portfolio?.realizedPnl).toBe(-3_000_000_000);
    expect(result.halted).toBe(true);
    // The series is consumed past the halt update to prove entries stay stopped.
    expect(result.updates).toBeGreaterThan(1);
    expect(result.actions.some((action) => action.kind === "enterLong")).toBe(false);
  });

  it("resumes a refused-shorts run from its ledger without probing again", async () => {
    const first = await runStockScenario("short-refusing");
    expect(first.calls.buyShort).toBe(1);
    expect(first.shortsDisabled).toBe(true);
    expect(first.actions.filter((action) => action.kind === "enterLong")).toHaveLength(1);

    const resumed = await runStockScenario("short-refusing", {
      resumeLedger: first.ledger,
    });
    expect(resumed.calls.buyShort ?? 0).toBe(0);
    expect(resumed.shortsDisabled).toBe(true);
    // The durable flag survives, so the negative-edge symbol is excluded and
    // the positive-edge long still trades.
    expect(resumed.actions.filter((action) => action.kind === "enterShort")).toEqual([]);
    expect(resumed.actions.filter((action) => action.kind === "enterLong")).toHaveLength(1);
  });

  it("drives the full fixture series when asked to", async () => {
    const result = await runStockScenario("flat", { runAllUpdates: true });
    const expected = Math.max(
      ...Object.values(loadStockFixture("flat").symbols).map((series) => series.ticks.length),
    );

    expect(result.updates).toBe(expected);
    expect(result.actions).toEqual([]);
    expect(result.trades).toEqual([]);
  });
});
