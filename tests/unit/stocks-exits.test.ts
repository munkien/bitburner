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
import { executeStocks, type StockExecution } from "../../packages/suite/src/stocks/execute.ts";
import { observeStocks } from "../../packages/suite/src/stocks/observe.ts";
import type {
  AccessTier,
  StockAction,
  StockObservation,
  StockPort,
  StockPosition,
  StockQuote,
  StocksLedger,
} from "../../packages/suite/src/stocks/types.ts";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";
import type { StockFixture, StockTick } from "../../packages/suite/src/testing/stockMarket.ts";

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

/** One market tick with an explicit price and forecast. */
function tick(overrides: Partial<StockTick> = {}): StockTick {
  return {
    price: 10,
    ask: 10.01,
    bid: 9.99,
    forecast: 0.5,
    maxShares: 5_000_000_000,
    ...overrides,
  };
}

/** A stock scenario built inline: positions + documented ticks per symbol. */
function stockFixture(
  overrides: Partial<StockFixture> & Pick<StockFixture, "name" | "symbols">,
): StockFixture {
  return {
    description: "inline test market",
    access: "4s",
    balance: START_BALANCE,
    reserve: RESERVE,
    shortsAvailable: false,
    orderBookAvailable: false,
    positions: {},
    ...overrides,
  };
}

/** A fake NS whose market is an inline fixture. */
function marketForFixture(fixture: StockFixture) {
  const base = loadBn1Fixture("fresh");
  return createFakeNs({
    fixture: {
      ...base,
      player: { ...base.player, money: fixture.balance },
      stock: fixture,
    },
  });
}

/** The executor's narrow NS shape, with an optional wrapping stock port. */
function nsFor(stock: StockPort, money: number): Pick<NsPort, "stock" | "getPlayer"> {
  return { stock, getPlayer: () => ({ money, skills: { hacking: 1 } }) };
}

function longPosition(shares: number, avg: number) {
  return { longShares: shares, longAvgPrice: avg, shortShares: 0, shortAvgPrice: 0 };
}

function shortPosition(shares: number, avg: number) {
  return { longShares: 0, longAvgPrice: 0, shortShares: shares, shortAvgPrice: avg };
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
        realizedPnl: 500,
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
        realizedPnl: 250,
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
        realizedPnl: -1_000,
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
      {
        kind: "exitLong",
        symbol: "ECP",
        shares: 1_000,
        reason: expect.stringMatching(/loss/),
        realizedPnl: -3_000,
      },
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
    // The exit -> realized -> halt -> entries order: the loss exit is the ONLY
    // action this tick. No entry (long OR short) may slip through alongside it.
    expect(exits(decision.actions)).toEqual([
      {
        kind: "exitLong",
        symbol: "ECP",
        shares: 1_000_000_000,
        reason: expect.any(String),
        realizedPnl: -3_000_000_000,
      },
    ]);
    expect(decision.actions).toHaveLength(1);
    expect(
      decision.actions.some(
        (action) => action.kind === "enterLong" || action.kind === "enterShort",
      ),
    ).toBe(false);
    expect(decision.halt).toBe("portfolio");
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
      {
        kind: "exitLong",
        symbol: "ECP",
        shares: 1_000,
        reason: expect.any(String),
        realizedPnl: -1_000,
      },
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
      {
        kind: "exitLong",
        symbol: "ECP",
        shares: 2_000,
        reason: expect.any(String),
        realizedPnl: -4_000,
      },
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

  it("resets the portfolio on BitNode completion at none, wse, tix and 4s", () => {
    const stale = {
      portfolio: { startValue: 99_000_000_000, realizedPnl: -3_000_000_000, haltedAt: 42 },
    } as const;
    const positionHeld = [position({ longShares: 1_000_000_000, longAvgPrice: 10 })];
    const cases: ReadonlyArray<{
      readonly access: AccessTier;
      readonly quotes: readonly StockQuote[];
      readonly positions: readonly StockPosition[];
      readonly expectedStart: number;
    }> = [
      // No TIX: positions/quotes are unreadable, so the baseline is cash only.
      { access: "none", quotes: [], positions: [], expectedStart: 5_000_000_000 },
      { access: "wse", quotes: [], positions: [], expectedStart: 5_000_000_000 },
      // TIX/4S: cash plus the marked position (5e9 + 1e9 × 10).
      {
        access: "tix",
        quotes: [quote({ price: 10, forecast: null, volatility: null })],
        positions: positionHeld,
        expectedStart: 15_000_000_000,
      },
      {
        access: "4s",
        quotes: [quote({ price: 10, forecast: 0.5 })],
        positions: positionHeld,
        expectedStart: 15_000_000_000,
      },
    ];

    for (const scenario of cases) {
      const decision = decideStocks(
        observation({
          access: scenario.access,
          balance: 5_000_000_000,
          quotes: scenario.quotes,
          positions: scenario.positions,
        }),
        stockConfig(),
        ledger(stale),
        { bitnodeComplete: true },
      );

      expect(decision.portfolio, scenario.access).toEqual({
        startValue: scenario.expectedStart,
        realizedPnl: 0,
        haltedAt: null,
      });
      expect(decision.halt, scenario.access).toBe("none");
    }
  });
});

describe("per-exit realized accounting", () => {
  it("accrues only successful exits, retries the refused one and halts at the cumulative limit", () => {
    const marketTick = tick({ price: 7.5, ask: 7.51, bid: 7.49, forecast: 0.2 });
    const fixture = stockFixture({
      name: "two-longs",
      balance: 5_000_000_000,
      positions: {
        AAA: longPosition(1_000_000_000, 10),
        BBB: longPosition(1_000_000_000, 10),
      },
      symbols: {
        AAA: { ticks: [marketTick] },
        BBB: { ticks: [marketTick] },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig({ perPositionLossLimit: 0.5, portfolioLossLimit: 0.2 });
    let state = ledger({
      portfolio: { startValue: 20_000_000_000, realizedPnl: 0, haltedAt: null },
    });

    const first = decideStocks(observeStocks(handle.ns, { now: 1_000 }), config, state);
    expect(exits(first.actions).map((action) => action.symbol)).toEqual(["AAA", "BBB"]);
    expect(exits(first.actions).reduce((sum, action) => sum + action.realizedPnl, 0)).toBe(
      -5_000_000_000,
    );
    expect(first.halt).toBe("portfolio");

    let failing: string | null = "BBB";
    const wrapped: StockPort = {
      ...handle.stock,
      sellStock: (symbol, shares) => {
        if (symbol === failing) {
          throw new Error("exit refused for test");
        }
        return handle.stock.sellStock(symbol, shares);
      },
    };

    const execution = executeStocks(first, nsFor(wrapped, 0), config, state, { now: 1_000 });
    expect(execution.executed.filter((entry) => !entry.ok)).toHaveLength(1);
    expect(execution.executed.find((entry) => !entry.ok)?.symbol).toBe("BBB");
    state = execution.ledger;

    // Only AAA realized its -$2.5b. BBB was refused, so its loss is neither
    // accrued nor lost: it is still an open position.
    expect(state.portfolio).toEqual({
      startValue: 20_000_000_000,
      realizedPnl: -2_500_000_000,
      haltedAt: null,
    });
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "BBB")?.longShares,
    ).toBe(1_000_000_000);

    // Next cycle reruns the refused exit from persisted state; its loss now
    // reaches the -$4b limit and trips the halt.
    const second = decideStocks(observeStocks(handle.ns, { now: 6_000 }), config, state);
    expect(exits(second.actions)).toHaveLength(1);
    expect(exits(second.actions)[0]?.symbol).toBe("BBB");
    expect(second.halt).toBe("portfolio");

    failing = null;
    const retried = executeStocks(second, nsFor(wrapped, 0), config, state, { now: 6_000 });
    expect(retried.executed.every((entry) => entry.ok)).toBe(true);
    state = retried.ledger;
    expect(state.portfolio?.realizedPnl).toBe(-5_000_000_000);
    expect(state.portfolio?.haltedAt).not.toBeNull();
  });

  it("contains a refused exit: reports it, leaves realized P&L and halt untouched, retries next cycle", () => {
    const fixture = stockFixture({
      name: "refuse-exit",
      balance: 0,
      positions: { AAA: longPosition(1_000_000_000, 10) },
      symbols: { AAA: { ticks: [tick({ price: 7.5, ask: 7.51, bid: 7.49, forecast: 0.2 })] } },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig({ perPositionLossLimit: 0.5 });
    const before = { startValue: 20_000_000_000, realizedPnl: -1_000_000_000, haltedAt: 7 };
    const state = ledger({ portfolio: before, lastTradeAt: 123 });
    const decision = decideStocks(observeStocks(handle.ns, { now: 1_000 }), config, state);
    expect(exits(decision.actions)).toHaveLength(1);

    const refusing: StockPort = {
      ...handle.stock,
      sellStock: () => {
        throw new Error("SF8 L2 required");
      },
    };
    let execution: StockExecution | undefined;
    expect(() => {
      execution = executeStocks(decision, nsFor(refusing, 0), config, state, { now: 9_999 });
    }).not.toThrow();
    if (execution === undefined) {
      throw new Error("a refused exit must not throw out of the executor");
    }

    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "exitLong", symbol: "AAA", ok: false }),
    ]);
    expect(execution.ledger.portfolio).toEqual(before);
    expect(execution.ledger.lastTradeAt).toBe(123);
    expect(execution.logs).toHaveLength(1);
    expect(execution.logs[0]).toMatch(/price=unfilled/);
    expect(execution.logs[0]).toMatch(/reason=/);
    // The position is still there, so the next cycle re-plans the exit.
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "AAA")?.longShares,
    ).toBe(1_000_000_000);
    const retry = decideStocks(observeStocks(handle.ns, { now: 6_000 }), config, execution.ledger);
    expect(exits(retry.actions)).toHaveLength(1);
  });

  it("logs exactly one C3 line per successful exit and advances lastTradeAt only on a fill", () => {
    const fixture = stockFixture({
      name: "c3-exit",
      balance: 0,
      positions: { AAA: longPosition(1_000_000_000, 10) },
      symbols: { AAA: { ticks: [tick({ price: 7.5, ask: 7.51, bid: 7.49, forecast: 0.2 })] } },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig({ perPositionLossLimit: 0.5 });
    const state = ledger({
      portfolio: { startValue: 20_000_000_000, realizedPnl: 0, haltedAt: null },
    });
    const decision = decideStocks(observeStocks(handle.ns, { now: 1_000 }), config, state);
    expect(exits(decision.actions)).toHaveLength(1);

    const execution = executeStocks(decision, nsFor(handle.stock, 0), config, state, {
      now: 4_444,
    });
    // The exit emits exactly one C3 order line; a successful close may add one
    // auto-tuning line (spec § 7.7/§ 7.8), which is not an order.
    const orderLines = execution.logs.filter((entry) => entry.includes("side=exitLong"));
    expect(orderLines).toHaveLength(1);
    const line = orderLines[0] ?? "";
    expect(line).toMatch(/symbol=AAA/);
    expect(line).toMatch(/side=exitLong/);
    expect(line).toMatch(/shares=1000000000/);
    expect(line).toMatch(/price=7\.49/);
    expect(line).toMatch(/reason=/);
    expect(execution.ledger.lastTradeAt).toBe(4_444);
  });
});

describe("halted clearing-exit refusal", () => {
  const START = 100_000_000_000;
  const REALIZED = -20_000_000_000;
  const HALTED_AT = 42;

  function clearingFixture() {
    return stockFixture({
      name: "clearing-exit",
      balance: 50_000_000_000,
      positions: { AAA: longPosition(2_000_000_000, 10) },
      symbols: {
        // AAA: marked at $20, forecast reversed, so closing it would realize
        // +$20b and lift total P&L from -$20b back to zero (halting is 20%).
        AAA: {
          ticks: [
            tick({ price: 20, ask: 20.01, bid: 19.99, forecast: 0.2, maxShares: 20_000_000_000 }),
          ],
        },
        // BBB: viable long, the entry that must not open while the halt stands.
        BBB: {
          ticks: [
            tick({ price: 10, ask: 10.01, bid: 9.99, forecast: 0.8, maxShares: 10_000_000_000 }),
          ],
        },
      },
    });
  }

  function haltedState(): StocksLedger {
    return ledger({
      // BN1 has no SF8 L2, so a short candidate never enters V; this keeps the
      // scenario to the one clearing exit plus one long entry the bug describes.
      shortsDisabled: { reason: "SF8 L2 required", at: 1 },
      portfolio: { startValue: START, realizedPnl: REALIZED, haltedAt: HALTED_AT },
    });
  }

  it("suppresses the entry and keeps the durable halt when the clearing exit is refused", () => {
    const handle = marketForFixture(clearingFixture());
    const config = stockConfig();
    const state = haltedState();

    const decision = decideStocks(
      observeStocks(handle.ns, { now: 1_000, shortsDisabled: true }),
      config,
      state,
    );
    // Oracle: realized -20e9 + clearing exit +20e9 + no remaining book = 0, so
    // the strategy (correctly) plans to clear the halt and open BBB.
    expect(decision.halt).toBe("none");
    expect(decision.actions.map((action) => action.kind)).toEqual(["exitLong", "enterLong"]);
    expect(decision.portfolio?.haltedAt).toBeNull();

    let buyCalls = 0;
    const wrapped: StockPort = {
      ...handle.stock,
      sellStock: () => {
        throw new Error("clearing exit refused for test");
      },
      buyStock: (symbol, shares) => {
        buyCalls += 1;
        return handle.stock.buyStock(symbol, shares);
      },
    };

    let execution: StockExecution | undefined;
    expect(() => {
      execution = executeStocks(decision, nsFor(wrapped, 50_000_000_000), config, state, {
        now: 1_000,
      });
    }).not.toThrow();
    if (execution === undefined) {
      throw new Error("a refused clearing exit must not throw out of the executor");
    }

    // The refused exit leaves the durable halt standing; the entry is therefore
    // never sent on this tick.
    expect(buyCalls).toBe(0);
    expect(execution.executed.find((entry) => entry.action === "exitLong")?.ok).toBe(false);
    const deferred = execution.executed.find((entry) => entry.action === "enterLong");
    expect(deferred?.ok).toBe(false);
    expect(deferred?.detail).toMatch(/deferred/);
    expect(execution.ledger.portfolio).toEqual({
      startValue: START,
      realizedPnl: REALIZED,
      haltedAt: HALTED_AT,
    });
    expect(execution.ledger.lastTradeAt).toBeUndefined();
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "BBB")?.longShares ?? 0,
    ).toBe(0);
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "AAA")?.longShares,
    ).toBe(2_000_000_000);

    // Next cycle: the same decision, and now the clearing exit fills. Only then
    // does the entry execute in the same cycle.
    const retry = decideStocks(
      observeStocks(handle.ns, { now: 6_000, shortsDisabled: true }),
      config,
      execution.ledger,
    );
    expect(retry.halt).toBe("none");
    let retryBuys = 0;
    const working: StockPort = {
      ...handle.stock,
      buyStock: (symbol, shares) => {
        retryBuys += 1;
        return handle.stock.buyStock(symbol, shares);
      },
    };
    const retried = executeStocks(retry, nsFor(working, 50_000_000_000), config, execution.ledger, {
      now: 6_000,
    });

    expect(retried.executed.every((entry) => entry.ok)).toBe(true);
    expect(retryBuys).toBe(1);
    expect(retried.ledger.portfolio?.realizedPnl).toBe(0);
    expect(retried.ledger.portfolio?.haltedAt).toBeNull();
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "AAA")?.longShares,
    ).toBe(0);
    expect(
      (handle.stock.inspect().positions.find((entry) => entry.symbol === "BBB")?.longShares ?? 0) >
        0,
    ).toBe(true);
  });

  it("treats a clearing exit that returns 0 shares as refused and keeps the halt", () => {
    const handle = marketForFixture(clearingFixture());
    const config = stockConfig();
    const state = haltedState();

    const decision = decideStocks(
      observeStocks(handle.ns, { now: 1_000, shortsDisabled: true }),
      config,
      state,
    );
    // Same oracle as the throwing variant: the clearing exit would lift the
    // halt, so the strategy plans the exit *and* the entry.
    expect(decision.halt).toBe("none");
    expect(decision.actions.map((action) => action.kind)).toEqual(["exitLong", "enterLong"]);
    expect(decision.portfolio?.haltedAt).toBeNull();

    let buyCalls = 0;
    const zeroFill: StockPort = {
      ...handle.stock,
      // v3.0.1 reports a refused market order by returning 0, not by throwing.
      // That refusal must be treated exactly like an exception: finitePrice(0)
      // is false, so the exit fails and the durable halt must survive.
      sellStock: () => 0,
      buyStock: (symbol, shares) => {
        buyCalls += 1;
        return handle.stock.buyStock(symbol, shares);
      },
    };

    let execution: StockExecution | undefined;
    expect(() => {
      execution = executeStocks(decision, nsFor(zeroFill, 50_000_000_000), config, state, {
        now: 1_000,
      });
    }).not.toThrow();
    if (execution === undefined) {
      throw new Error("a 0-return clearing exit must not throw out of the executor");
    }

    // A zero return is a failure, not a silent success: no entry may open and
    // the durable halt may not be cleared.
    expect(buyCalls).toBe(0);
    const exitResult = execution.executed.find((entry) => entry.action === "exitLong");
    expect(exitResult?.ok).toBe(false);
    expect(exitResult?.detail).toMatch(/price 0/);
    const deferred = execution.executed.find((entry) => entry.action === "enterLong");
    expect(deferred?.ok).toBe(false);
    expect(deferred?.detail).toMatch(/deferred/);
    expect(execution.ledger.portfolio).toEqual({
      startValue: START,
      realizedPnl: REALIZED,
      haltedAt: HALTED_AT,
    });
    expect(execution.ledger.lastTradeAt).toBeUndefined();
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "BBB")?.longShares ?? 0,
    ).toBe(0);
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "AAA")?.longShares,
    ).toBe(2_000_000_000);
  });

  it("executes entries in the same cycle when every exit succeeds", () => {
    const handle = marketForFixture(clearingFixture());
    const config = stockConfig();
    // Same clearing exit and entry, but no persisted halt: a normal cycle.
    const state = ledger({
      shortsDisabled: { reason: "SF8 L2 required", at: 1 },
      portfolio: { startValue: START, realizedPnl: REALIZED, haltedAt: null },
    });
    const decision = decideStocks(
      observeStocks(handle.ns, { now: 1_000, shortsDisabled: true }),
      config,
      state,
    );
    expect(decision.actions.map((action) => action.kind)).toEqual(["exitLong", "enterLong"]);

    let buyCalls = 0;
    const working: StockPort = {
      ...handle.stock,
      buyStock: (symbol, shares) => {
        buyCalls += 1;
        return handle.stock.buyStock(symbol, shares);
      },
    };
    const execution = executeStocks(decision, nsFor(working, 50_000_000_000), config, state, {
      now: 1_000,
    });

    expect(execution.executed.every((entry) => entry.ok)).toBe(true);
    expect(buyCalls).toBe(1);
    expect(execution.ledger.portfolio?.haltedAt).toBeNull();
  });
});

describe("non-halted exit failure defers entries", () => {
  it("defers the viable entry when one of several exits fails, then fills it next cycle", () => {
    const fixture = stockFixture({
      name: "partial-exit-failure",
      balance: 50_000_000_000,
      shortsAvailable: false,
      orderBookAvailable: false,
      positions: {
        AAA: longPosition(1_000_000_000, 10),
        CCC: longPosition(1_000_000_000, 10),
      },
      symbols: {
        // AAA and CCC both trip the forecast-reversal exit; BBB is the viable
        // long that must wait until every planned exit has succeeded.
        AAA: {
          ticks: [
            tick({
              price: 7.5,
              ask: 7.51,
              bid: 7.49,
              forecast: 0.2,
              maxShares: 10_000_000_000,
            }),
          ],
        },
        CCC: {
          ticks: [
            tick({
              price: 7.5,
              ask: 7.51,
              bid: 7.49,
              forecast: 0.2,
              maxShares: 10_000_000_000,
            }),
          ],
        },
        BBB: {
          ticks: [
            tick({
              price: 10,
              ask: 10.01,
              bid: 9.99,
              forecast: 0.8,
              maxShares: 10_000_000_000,
            }),
          ],
        },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig({ perPositionLossLimit: 0.5, portfolioLossLimit: 0.2 });
    // The -$5b of realized losses this cycle is far inside a $1t baseline, so
    // this is deliberately a non-halted cycle: the deferral cannot be explained
    // by the persisted haltedAt flag.
    const state = ledger({
      portfolio: { startValue: 1_000_000_000_000, realizedPnl: 0, haltedAt: null },
    });

    const decision = decideStocks(
      observeStocks(handle.ns, { now: 1_000, shortsDisabled: true }),
      config,
      state,
    );
    expect(decision.halt).toBe("none");
    expect(decision.actions.map((action) => action.kind)).toEqual([
      "exitLong",
      "exitLong",
      "enterLong",
    ]);
    expect(exits(decision.actions).map((action) => action.symbol)).toEqual(["AAA", "CCC"]);
    const entry = decision.actions.find((action) => action.kind === "enterLong");
    expect(entry).toMatchObject({ kind: "enterLong", symbol: "BBB" });

    let buyCalls = 0;
    const failing: StockPort = {
      ...handle.stock,
      sellStock: (symbol, shares) => {
        if (symbol === "AAA") {
          throw new Error("AAA exit refused for test");
        }
        return handle.stock.sellStock(symbol, shares);
      },
      buyStock: (symbol, shares) => {
        buyCalls += 1;
        return handle.stock.buyStock(symbol, shares);
      },
    };

    const execution = executeStocks(decision, nsFor(failing, 50_000_000_000), config, state, {
      now: 1_000,
    });

    // The failed exit is reported, and the other exit was still attempted
    // independently and filled despite the failure ahead of it.
    const aaaExit = execution.executed.find(
      (entry) => entry.action === "exitLong" && entry.symbol === "AAA",
    );
    const cccExit = execution.executed.find(
      (entry) => entry.action === "exitLong" && entry.symbol === "CCC",
    );
    expect(aaaExit?.ok).toBe(false);
    expect(cccExit?.ok).toBe(true);

    // The viable entry is deferred even though the portfolio was never halted.
    const deferred = execution.executed.find((entry) => entry.action === "enterLong");
    expect(deferred?.ok).toBe(false);
    expect(deferred?.detail).toMatch(/deferred/);
    expect(buyCalls).toBe(0);

    const firstMark = handle.stock.inspect();
    expect(firstMark.positions.find((entry) => entry.symbol === "AAA")?.longShares).toBe(
      1_000_000_000,
    );
    expect(firstMark.positions.find((entry) => entry.symbol === "CCC")?.longShares).toBe(0);
    expect(firstMark.positions.find((entry) => entry.symbol === "BBB")?.longShares ?? 0).toBe(0);
    // Only CCC's -$2.5b moved to realized; AAA's loss stays on the open position
    // and is retried next cycle.
    expect(execution.ledger.portfolio).toEqual({
      startValue: 1_000_000_000_000,
      realizedPnl: -2_500_000_000,
      haltedAt: null,
    });

    // Next clean cycle: AAA is retried, and once every exit succeeds the entry
    // executes.
    const retry = decideStocks(
      observeStocks(handle.ns, { now: 6_000, shortsDisabled: true }),
      config,
      execution.ledger,
    );
    expect(retry.halt).toBe("none");
    expect(retry.actions.map((action) => action.kind)).toEqual(["exitLong", "enterLong"]);

    let retryBuys = 0;
    const working: StockPort = {
      ...handle.stock,
      buyStock: (symbol, shares) => {
        retryBuys += 1;
        return handle.stock.buyStock(symbol, shares);
      },
    };
    const retried = executeStocks(retry, nsFor(working, 50_000_000_000), config, execution.ledger, {
      now: 6_000,
    });

    expect(retried.executed.every((entry) => entry.ok)).toBe(true);
    expect(retryBuys).toBe(1);
    expect(
      (handle.stock.inspect().positions.find((entry) => entry.symbol === "BBB")?.longShares ?? 0) >
        0,
    ).toBe(true);
  });
});

describe("short exits and short-book P&L", () => {
  function shortMarket(name: string, price: number, forecast = 0.8) {
    const fixture = stockFixture({
      name,
      balance: 0,
      shortsAvailable: true,
      positions: { AAA: shortPosition(1_000_000_000, 10) },
      symbols: {
        AAA: { ticks: [tick({ price, ask: price + 0.01, bid: price - 0.01, forecast })] },
      },
    });
    return marketForFixture(fixture);
  }

  it("realizes a winning short through executeStocks with the correct sign and magnitude", () => {
    const handle = shortMarket("short-win", 8);
    const config = stockConfig({ perPositionLossLimit: 0.5 });
    const state = ledger({
      portfolio: { startValue: 20_000_000_000, realizedPnl: 0, haltedAt: null },
    });
    const decision = decideStocks(observeStocks(handle.ns, { now: 1_000 }), config, state);

    expect(exits(decision.actions)).toEqual([
      {
        kind: "exitShort",
        symbol: "AAA",
        shares: 1_000_000_000,
        reason: expect.stringMatching(/forecast reversed/),
        realizedPnl: 2_000_000_000,
      },
    ]);
    const executed = executeStocks(decision, nsFor(handle.stock, 0), config, state, { now: 1_000 });
    expect(executed.ledger.portfolio?.realizedPnl).toBe(2_000_000_000);
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "AAA")?.shortShares,
    ).toBe(0);
  });

  it("realizes a losing short through executeStocks with the correct sign and magnitude", () => {
    const handle = shortMarket("short-loss", 12);
    const config = stockConfig({ perPositionLossLimit: 0.5 });
    const state = ledger({
      portfolio: { startValue: 20_000_000_000, realizedPnl: 0, haltedAt: null },
    });
    const decision = decideStocks(observeStocks(handle.ns, { now: 1_000 }), config, state);

    expect(exits(decision.actions)).toEqual([
      {
        kind: "exitShort",
        symbol: "AAA",
        shares: 1_000_000_000,
        reason: expect.stringMatching(/forecast reversed/),
        realizedPnl: -2_000_000_000,
      },
    ]);
    const executed = executeStocks(decision, nsFor(handle.stock, 0), config, state, { now: 1_000 });
    expect(executed.ledger.portfolio?.realizedPnl).toBe(-2_000_000_000);
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "AAA")?.shortShares,
    ).toBe(0);
  });

  it("halts on an unrealized short loss with no exit trigger", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 12, forecast: 0.5, maxShares: 20_000_000_000 })],
        positions: [position({ shortShares: 12_000_000_000, shortAvgPrice: 10 })],
      }),
      stockConfig({ perPositionLossLimit: 0.5, portfolioLossLimit: 0.2 }),
      ledger({
        portfolio: { startValue: START_BALANCE, realizedPnl: 0, haltedAt: null },
      }),
    );

    // Unrealized short loss = (10 - 12) × 12e9 = -24e9; the 50% per-position
    // stop does not fire, so the halt must come from the portfolio rule alone.
    expect(exits(decision.actions)).toEqual([]);
    expect(decision.halt).toBe("portfolio");
    expect(decision.portfolio?.haltedAt).not.toBeNull();
  });

  it("clears a halt when a recovering short book brings total P&L to zero", () => {
    const decision = decideStocks(
      observation({
        quotes: [quote({ price: 8, forecast: 0.5 })],
        positions: [position({ shortShares: 1_000_000_000, shortAvgPrice: 10 })],
      }),
      stockConfig({ perPositionLossLimit: 0.5, portfolioLossLimit: 0.2 }),
      ledger({
        portfolio: {
          startValue: START_BALANCE,
          realizedPnl: -2_000_000_000,
          haltedAt: 42,
        },
      }),
    );

    // Realized -2e9 plus recovering short +2e9 = 0, so the halt clears.
    expect(exits(decision.actions)).toEqual([]);
    expect(decision.halt).toBe("none");
    expect(decision.portfolio?.haltedAt).toBeNull();
  });
});

describe("halt stickiness and recovery", () => {
  it("keeps the halt set between the loss limit and zero and emits no entries", () => {
    const decision = decideStocks(
      observation({ quotes: [quote({ forecast: 0.8 })] }),
      stockConfig({ portfolioLossLimit: 0.2 }),
      ledger({
        portfolio: {
          startValue: START_BALANCE,
          realizedPnl: -10_000_000_000,
          haltedAt: 42,
        },
      }),
    );

    // -$10b is inside (-$20b, 0), so neither branch changes the halt.
    expect(decision.halt).toBe("portfolio");
    expect(decision.portfolio?.haltedAt).toBe(42);
    expect(
      decision.actions.some(
        (action) => action.kind === "enterLong" || action.kind === "enterShort",
      ),
    ).toBe(false);
  });

  it("resumes entries after the halt clears at P&L >= 0", () => {
    const decision = decideStocks(
      observation({ quotes: [quote({ forecast: 0.8 })] }),
      stockConfig(),
      ledger({
        portfolio: { startValue: START_BALANCE, realizedPnl: 0, haltedAt: 42 },
      }),
    );

    expect(decision.halt).toBe("none");
    expect(decision.portfolio?.haltedAt).toBeNull();
    // Not merely a null haltedAt: a viable symbol actually gets an entry.
    const entries = decision.actions.filter(
      (action) => action.kind === "enterLong" || action.kind === "enterShort",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "enterLong", symbol: "ECP" });
  });
});

describe("portfolio baseline at TIX access", () => {
  it("takes startValue as balance plus the marked position and reuses it after 4S", () => {
    const held = [position({ longShares: 1_000_000_000, longAvgPrice: 10 })];
    const atTix = decideStocks(
      observation({
        access: "tix",
        balance: 5_000_000_000,
        quotes: [quote({ price: 12, forecast: null, volatility: null })],
        positions: held,
      }),
      stockConfig(),
      ledger(),
    );

    // 5e9 cash + 1e9 shares × $12 mark.
    expect(atTix.portfolio).toEqual({
      startValue: 17_000_000_000,
      realizedPnl: 0,
      haltedAt: null,
    });
    const baseline = atTix.portfolio;
    if (baseline === undefined) {
      throw new Error("TIX access must derive a portfolio baseline");
    }

    const atFourS = decideStocks(
      observation({
        access: "4s",
        balance: 4_000_000_000,
        quotes: [quote({ price: 9, forecast: 0.5 })],
        positions: held,
      }),
      stockConfig(),
      ledger({ portfolio: baseline }),
    );

    // The old baseline is reused even though cash and the mark have moved.
    expect(atFourS.portfolio?.startValue).toBe(17_000_000_000);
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
