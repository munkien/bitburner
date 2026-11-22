/**
 * S5: exits, per-position loss limits and the portfolio halt.
 *
 * Oracles are the pinned formulas from spec § 7.3/§ 7.4 and § 13, never the
 * implementation's own output:
 *
 * - realized long P&L = (exit price - entry price) × shares
 * - a position exit fires at the configured loss limit, never before it
 * - the portfolio halt trips when realized + unrealized ≤ -limit × startValue
 * - exits are allowed while entries are halted.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { decideStocks } from "../../packages/suite/src/stocks/strategy.ts";
import { executeStocks } from "../../packages/suite/src/stocks/execute.ts";
import { observeStocks } from "../../packages/suite/src/stocks/observe.ts";
import type {
  StockAction,
  StockObservation,
  StockPosition,
  StockQuote,
  StocksLedger,
} from "../../packages/suite/src/stocks/types.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";

const COMMISSION = 100_000;
const RESERVE = 1_000_000_000;
const START_BALANCE = 100_000_000_000;

function stockConfig(overrides: Partial<Config["stocks"]> = {}): Config {
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    augmentations: { ...base.augmentations, keepReserve: 0 },
    spending: { ...base.spending, reserve: RESERVE },
    stocks: { ...base.stocks, ...overrides },
  };
}

function ledger(overrides: Partial<StocksLedger> = {}): StocksLedger {
  return { tuning: {}, ...overrides };
}

function quote(overrides: Partial<StockQuote> = {}): StockQuote {
  return {
    symbol: "ECP",
    price: 10,
    ask: 10.01,
    bid: 9.99,
    maxShares: 5_000_000_000,
    forecast: 0.5,
    volatility: 0.02,
    ...overrides,
  };
}

function position(overrides: Partial<StockPosition> = {}): StockPosition {
  return {
    symbol: "ECP",
    longShares: 0,
    longAvgPrice: 0,
    shortShares: 0,
    shortAvgPrice: 0,
    ...overrides,
  };
}

function observation(overrides: Partial<StockObservation> = {}): StockObservation {
  return {
    now: 1_000,
    access: "4s",
    balance: START_BALANCE,
    costs: {
      wse: 200_000_000,
      tix: 5_200_000_000,
      fourS: 30_200_000_000,
      commission: COMMISSION,
    },
    costsValid: true,
    positionsValid: true,
    quotes: [quote()],
    positions: [],
    shortsDisabled: false,
    orderBookDisabled: true,
    openOrders: [],
    ...overrides,
  };
}

type ExitAction = Extract<StockAction, { kind: "exitLong" | "exitShort" }>;

function exits(actions: readonly StockAction[]): ExitAction[] {
  return actions.filter(
    (action): action is ExitAction => action.kind === "exitLong" || action.kind === "exitShort",
  );
}

function marketFor(name: string) {
  const fixture = loadStockFixture(name);
  const base = loadBn1Fixture("fresh");
  const handle = createFakeNs({
    fixture: {
      ...base,
      player: { ...base.player, money: fixture.balance },
      stock: fixture,
    },
  });
  return { handle, fixture };
}

describe("forecast-reversal exits", () => {
  it("closes a long when the forecast reverses past the tuned threshold", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 10.5, forecast: 0.2 })],
        positions: [position({ longShares: 1_000, longAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger(),
    );

    expect(exits(decision.actions)).toEqual([
      {
        kind: "exitLong",
        symbol: "ECP",
        shares: 1_000,
        reason: expect.stringMatching(/forecast reversed/),
      },
    ]);
  });

  it("closes a short when the forecast reverses upward past the threshold", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 9.5, forecast: 0.8 })],
        positions: [position({ shortShares: 500, shortAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger(),
    );

    expect(exits(decision.actions)).toEqual([
      {
        kind: "exitShort",
        symbol: "ECP",
        shares: 500,
        reason: expect.stringMatching(/forecast reversed/),
      },
    ]);
  });

  it("uses the symbol's tuned threshold for the exit gate too", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 10, forecast: 0.45 })],
        positions: [position({ longShares: 100, longAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger({
        tuning: {
          ECP: { edge: 0.05, threshold: 0.05, minFraction: 0.02, samples: 1, updatedAt: 1 },
        },
      }),
    );

    expect(exits(decision.actions)).toHaveLength(1);
    expect(exits(decision.actions)[0]?.reason).toMatch(/forecast reversed/);
  });

  it("does not exit while the forecast still agrees with the position", () => {
    const long = decideStocks(
      observation({
        quotes: [quote({ forecast: 0.8 })],
        positions: [position({ longShares: 100, longAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger(),
    );
    const short = decideStocks(
      observation({
        quotes: [quote({ forecast: 0.2 })],
        positions: [position({ shortShares: 100, shortAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger(),
    );

    expect(exits(long.actions)).toEqual([]);
    expect(exits(short.actions)).toEqual([]);
  });
});

describe("per-position loss limit", () => {
  it("does not fire before the configured limit", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 9.01, forecast: 0.5 })],
        positions: [position({ longShares: 1_000, longAvgPrice: 10 })],
      }),
      stockConfig({ perPositionLossLimit: 0.1 }),
      ledger(),
    );

    expect(exits(decision.actions)).toEqual([]);
  });

  it("fires exactly at the configured limit", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 9, forecast: 0.5 })],
        positions: [position({ longShares: 1_000, longAvgPrice: 10 })],
      }),
      stockConfig({ perPositionLossLimit: 0.1 }),
      ledger(),
    );

    expect(exits(decision.actions)).toEqual([
      {
        kind: "exitLong",
        symbol: "ECP",
        shares: 1_000,
        reason: expect.stringMatching(/per-position loss/),
      },
    ]);
  });

  it("moves an exited position's loss to realized without double-counting it", () => {
    const decision = decideStocks(
      observation({
        balance: 0,
        quotes: [quote({ price: 7, forecast: 0.5 })],
        positions: [position({ longShares: 1_000, longAvgPrice: 10 })],
      }),
      // 30% per-position stop fires; 30% is still below the 50% portfolio
      // halt. Counting the exited position as unrealized too would be 60% and
      // would wrongly halt the portfolio on the same tick.
      stockConfig({ perPositionLossLimit: 0.3, portfolioLossLimit: 0.5 }),
      ledger({
        portfolio: { startValue: 10_000, realizedPnl: 0, haltedAt: null },
      }),
    );

    expect(exits(decision.actions)).toEqual([
      { kind: "exitLong", symbol: "ECP", shares: 1_000, reason: expect.stringMatching(/loss/) },
    ]);
    expect(decision.portfolio?.realizedPnl).toBe(-3_000);
    expect(decision.halt).toBe("none");
  });

  it("applies symmetrically to a short", () => {
    const below = decideStocks(
      observation({
        quotes: [quote({ price: 10.99, forecast: 0.5 })],
        positions: [position({ shortShares: 1_000, shortAvgPrice: 10 })],
      }),
      stockConfig({ perPositionLossLimit: 0.1 }),
      ledger(),
    );
    const at = decideStocks(
      observation({
        quotes: [quote({ price: 11, forecast: 0.5 })],
        positions: [position({ shortShares: 1_000, shortAvgPrice: 10 })],
      }),
      stockConfig({ perPositionLossLimit: 0.1 }),
      ledger(),
    );

    expect(exits(below.actions)).toEqual([]);
    expect(exits(at.actions)).toMatchObject([{ kind: "exitShort", symbol: "ECP", shares: 1_000 }]);
  });
});

describe("portfolio halt", () => {
  it("realizes -$3b on the crash fixture and sets haltedAt", () => {
    const { handle, fixture } = marketFor("crash");
    expect(fixture.portfolioStartValue).toBe(15_000_000_000);

    // Tick 0: price 10, forecast 0.55. The baseline is taken, nothing trades.
    let state = ledger();
    let observed = observeStocks(handle.ns, { now: 1_000 });
    let decision = decideStocks(observed, stockConfig(), state);
    expect(decision.actions).toEqual([]);
    expect(decision.portfolio?.startValue).toBe(15_000_000_000);
    state = executeStocks(decision, handle.ns, stockConfig(), state, { now: 1_000 }).ledger;

    // Tick 1: price 7, forecast 0.20. The loss exit closes the whole position.
    handle.stock.advance(1);
    observed = observeStocks(handle.ns, { now: 6_000 });
    decision = decideStocks(observed, stockConfig(), state);
    expect(exits(decision.actions)).toEqual([
      { kind: "exitLong", symbol: "ECP", shares: 1_000_000_000, reason: expect.any(String) },
    ]);
    const executed = executeStocks(decision, handle.ns, stockConfig(), state, { now: 6_000 });
    state = executed.ledger;

    // The oracle: (7 - 10) × 1e9 = -3e9, which is exactly 20% of the $15b
    // startValue, so the halt trips on the same cycle as the exit.
    expect(state.portfolio?.realizedPnl).toBe(-3_000_000_000);
    expect(state.portfolio?.haltedAt).not.toBeNull();
    const sell = handle.stock.inspect().trades.find((trade) => trade.side === "sell");
    expect(sell).toMatchObject({ symbol: "ECP", shares: 1_000_000_000, price: 7 });
    expect(handle.stock.inspect().positions.find((p) => p.symbol === "ECP")?.longShares).toBe(0);

    // Tick 2: the halt persists and buys nothing new.
    handle.stock.advance(1);
    observed = observeStocks(handle.ns, { now: 12_000 });
    decision = decideStocks(observed, stockConfig(), state);
    expect(decision.actions).toEqual([]);
    expect(decision.halt).toBe("portfolio");
  });

  it("halted portfolios open nothing new but still exit a losing position", () => {
    const decision = decideStocks(
      observation({
        quotes: [
          quote({ symbol: "ECP", price: 9, forecast: 0.2 }),
          quote({ symbol: "BBB", price: 10, forecast: 0.8 }),
        ],
        positions: [position({ longShares: 1_000, longAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger({
        portfolio: {
          startValue: START_BALANCE,
          realizedPnl: -Math.floor(START_BALANCE * 0.2),
          haltedAt: 42,
        },
      }),
    );

    expect(decision.halt).toBe("portfolio");
    expect(exits(decision.actions)).toEqual([
      { kind: "exitLong", symbol: "ECP", shares: 1_000, reason: expect.any(String) },
    ]);
    expect(decision.actions.some((action) => action.kind === "enterLong")).toBe(false);
  });

  it("clears the halt once total P&L is back at or above zero", () => {
    const atZero = decideStocks(
      observation(),
      stockConfig(),
      ledger({
        portfolio: { startValue: START_BALANCE, realizedPnl: 0, haltedAt: 42 },
      }),
    );
    const profitable = decideStocks(
      observation(),
      stockConfig(),
      ledger({
        portfolio: { startValue: START_BALANCE, realizedPnl: 5_000_000_000, haltedAt: 42 },
      }),
    );

    expect(atZero.halt).toBe("none");
    expect(atZero.portfolio?.haltedAt).toBeNull();
    expect(profitable.halt).toBe("none");
    expect(profitable.portfolio?.haltedAt).toBeNull();
  });

  it("halts on unrealized loss even when no per-position exit fired", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 7.5, forecast: 0.5 })],
        positions: [position({ longShares: 12_000_000_000, longAvgPrice: 10 })],
      }),
      // Loss is 25%: below the 50% per-position stop, above the 20% portfolio
      // halt, so it must halt without emitting an exit.
      stockConfig({ perPositionLossLimit: 0.5, portfolioLossLimit: 0.2 }),
      ledger({
        portfolio: { startValue: START_BALANCE, realizedPnl: 0, haltedAt: null },
      }),
    );

    // Unrealized = (7.5 - 10) × 12e9 = -30e9, beyond -20% × 100e9.
    expect(exits(decision.actions)).toEqual([]);
    expect(decision.halt).toBe("portfolio");
    expect(decision.portfolio?.haltedAt).not.toBeNull();
  });

  it("exits are never blocked by the cap, the reserve or the halt", () => {
    const decision = decideStocks(
      observation({
        balance: 0,
        quotes: [quote({ price: 8, forecast: 0.2, maxShares: 1_000 })],
        positions: [position({ longShares: 2_000, longAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger({
        portfolio: { startValue: START_BALANCE, realizedPnl: -20_000_000_000, haltedAt: 7 },
      }),
    );

    expect(decision.halt).toBe("portfolio");
    expect(exits(decision.actions)).toEqual([
      { kind: "exitLong", symbol: "ECP", shares: 2_000, reason: expect.any(String) },
    ]);
  });

  it("resets startValue and realized P&L when the BitNode completes", () => {
    const decision = decideStocks(
      observation({
        balance: 5_000_000_000,
        quotes: [quote({ price: 10, forecast: 0.5 })],
        positions: [position({ longShares: 1_000_000_000, longAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger({
        portfolio: {
          startValue: 99_000_000_000,
          realizedPnl: -3_000_000_000,
          haltedAt: 42,
        },
      }),
      { bitnodeComplete: true },
    );

    expect(decision.portfolio).toEqual({
      startValue: 15_000_000_000,
      realizedPnl: 0,
      haltedAt: null,
    });
    expect(decision.halt).toBe("none");
  });
});

describe("flat market", () => {
  it("produces zero actions across market updates and leaves P&L at zero", () => {
    const { handle } = marketFor("flat");
    let state = ledger();
    const config = stockConfig();

    for (let update = 0; update < 2; update += 1) {
      const observed = observeStocks(handle.ns, { now: 1_000 + update * 6_000 });
      const decision = decideStocks(observed, config, state);
      expect(decision.actions).toEqual([]);
      expect(decision.halt).toBe("none");
      expect(decision.tuning).toEqual({});
      state = executeStocks(decision, handle.ns, config, state, {
        now: 1_000 + update * 6_000,
      }).ledger;
      if (update === 0) {
        handle.stock.advance(1);
      }
    }

    expect(state.portfolio?.realizedPnl ?? 0).toBe(0);
    expect(state.portfolio?.haltedAt ?? null).toBeNull();
    expect(handle.stock.inspect().trades).toEqual([]);
  });
});
