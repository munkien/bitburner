/**
 * A9 stock-market acceptance (red by design until job S9).
 *
 * Oracles come from spec § 13 (`Fixture Oracles`), not from the implementation:
 * expected shares are computed from the pinned formulas and constants below.
 */
import { describe, expect, it } from "vitest";
import { runStockScenario } from "../../packages/suite/src/simulation/runStockScenario.ts";

const COMMISSION = 100_000;
const RESERVE = 1_000_000_000;
const START_BALANCE = 100_000_000_000;
const ALLOCATABLE = START_BALANCE - RESERVE;
const ASK = 10.01;
const EXPECTED_ONE_SHARES = Math.floor((ALLOCATABLE - COMMISSION) / ASK);
const FIVE_BUDGET = 0.2 * ALLOCATABLE;
const EXPECTED_FIVE_SHARES = Math.floor((FIVE_BUDGET - COMMISSION) / ASK);

describe("A9 fixture oracles", () => {
  it("rally-one: one viable symbol takes all allocatable capital", async () => {
    const result = await runStockScenario("rally-one");
    const entries = result.actions.filter((action) => action.kind === "enterLong");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ symbol: "ECP", shares: EXPECTED_ONE_SHARES });
    const buy = result.trades.find((trade) => trade.side === "buy");
    expect(buy).toMatchObject({ symbol: "ECP", shares: EXPECTED_ONE_SHARES });
    expect(result.balance).toBe(START_BALANCE - EXPECTED_ONE_SHARES * ASK - COMMISSION);
    expect(result.balance).toBeGreaterThanOrEqual(RESERVE);
  });

  it("rally-five: five candidates split evenly, none above 1/5", async () => {
    const result = await runStockScenario("rally-five");
    const entries = result.actions.filter((action) => action.kind === "enterLong");
    expect(entries).toHaveLength(5);
    for (const entry of entries) {
      expect(entry).toMatchObject({ shares: EXPECTED_FIVE_SHARES });
      const value = entry.shares * ASK;
      expect(value).toBeLessThanOrEqual(FIVE_BUDGET);
    }
    const symbols = new Set(entries.map((entry) => entry.symbol));
    expect(symbols.size).toBe(5);
  });

  it("crash: loss exit fires and the portfolio halt trips at 20%", async () => {
    const result = await runStockScenario("crash");
    const exits = result.actions.filter((action) => action.kind === "exitLong");
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ symbol: "ECP", shares: 1_000_000_000 });
    const sell = result.trades.find((trade) => trade.side === "sell");
    expect(sell).toMatchObject({ symbol: "ECP", shares: 1_000_000_000, price: 7 });
    expect(result.ledger.stocks?.portfolio?.realizedPnl).toBe(-3_000_000_000);
    expect(result.ledger.stocks?.portfolio?.haltedAt).not.toBeNull();
    expect(result.actions.some((action) => action.kind === "enterLong")).toBe(false);
  });

  it("flat: the module does nothing", async () => {
    const result = await runStockScenario("flat");
    expect(result.actions).toHaveLength(0);
    expect(result.trades).toHaveLength(0);
    expect(result.ledger.stocks?.portfolio?.realizedPnl ?? 0).toBe(0);
  });

  it("thin-liquidity: clipped to getMaxShares without error", async () => {
    const result = await runStockScenario("thin-liquidity");
    const entries = result.actions.filter((action) => action.kind === "enterLong");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ symbol: "ECP", shares: 100 });
    expect(result.logs.some((line) => /maxShares/i.test(line))).toBe(true);
  });

  it("short-refusing: one probe disables shorts durably, longs still trade", async () => {
    const result = await runStockScenario("short-refusing");
    expect(result.calls.buyShort ?? 0).toBeLessThanOrEqual(1);
    expect(result.ledger.stocks?.shortsDisabled).toBeTruthy();
    const longs = result.actions.filter((action) => action.kind === "enterLong");
    expect(longs).toHaveLength(1);
    expect(longs[0]).toMatchObject({ symbol: "MGCP" });

    const resumed = await runStockScenario("short-refusing", {
      resumeLedger: result.ledger,
    });
    expect(resumed.calls.buyShort ?? 0).toBe(0);
  });
});
