/**
 * S4: stock observation and the pure allocation strategy.
 *
 * Oracles are computed here from the pinned formulas (spec § 7.2/§ 7.3 and the
 * § 13 constants), never copied from the implementation.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { decideStocks } from "../../packages/suite/src/stocks/strategy.ts";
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
import type { StockFixture } from "../../packages/suite/src/testing/stockMarket.ts";

const COMMISSION = 100_000;
const RESERVE = 1_000_000_000;
const START_BALANCE = 100_000_000_000;
const ALLOCATABLE = START_BALANCE - RESERVE;
const ASK = 10.01;

function stockConfig(overrides: Partial<Config["stocks"]> = {}): Config {
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    // The fixture reserve is $1b; keepReserve must not silently raise it.
    augmentations: { ...base.augmentations, keepReserve: 0 },
    spending: { ...base.spending, reserve: RESERVE },
    stocks: { ...base.stocks, ...overrides },
  };
}

function ledger(overrides: Partial<StocksLedger> = {}): StocksLedger {
  return { tuning: {}, ...overrides };
}

function observeFixture(
  name: string,
  options: {
    readonly money?: number;
    readonly access?: StockFixture["access"];
    readonly orderBookAvailable?: boolean;
    readonly reconcileOrders?: boolean;
    readonly shortsDisabled?: boolean;
    readonly orderBookDisabled?: boolean;
  } = {},
) {
  const base = loadBn1Fixture("fresh");
  const stock: StockFixture = {
    ...loadStockFixture(name),
    ...(options.access === undefined ? {} : { access: options.access }),
    ...(options.orderBookAvailable === undefined
      ? {}
      : { orderBookAvailable: options.orderBookAvailable }),
    balance: options.money ?? START_BALANCE,
  };
  const handle = createFakeNs({
    fixture: {
      ...base,
      player: { ...base.player, money: options.money ?? START_BALANCE },
      stock,
    },
  });
  const observation = observeStocks(handle.ns, {
    now: 1_000,
    ...(options.reconcileOrders === undefined ? {} : { reconcileOrders: options.reconcileOrders }),
    ...(options.shortsDisabled === undefined ? {} : { shortsDisabled: options.shortsDisabled }),
    ...(options.orderBookDisabled === undefined
      ? {}
      : { orderBookDisabled: options.orderBookDisabled }),
  });
  return { observation, handle };
}

function quote(overrides: Partial<StockQuote> = {}): StockQuote {
  return {
    symbol: "ECP",
    price: 10,
    ask: ASK,
    bid: 9.99,
    maxShares: 5_000_000_000,
    forecast: 0.8,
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
    quotes: [quote()],
    positions: [],
    shortsDisabled: false,
    orderBookDisabled: true,
    openOrders: [],
    ...overrides,
  };
}

type EntryAction = Extract<StockAction, { kind: "enterLong" | "enterShort" }>;

function entries(actions: readonly StockAction[]): EntryAction[] {
  return actions.filter(
    (action): action is EntryAction => action.kind === "enterLong" || action.kind === "enterShort",
  );
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

describe("observeStocks", () => {
  it("reads access, cumulative costs, commission, quotes and forecasts", () => {
    const { observation } = observeFixture("rally-one");

    expect(observation.access).toBe("4s");
    expect(observation.balance).toBe(START_BALANCE);
    expect(observation.costs).toEqual({
      wse: 200_000_000,
      tix: 5_200_000_000,
      fourS: 30_200_000_000,
      commission: COMMISSION,
    });
    expect(observation.reason).toBeUndefined();
    expect(observation.quotes).toHaveLength(1);
    expect(observation.quotes[0]).toMatchObject({
      symbol: "ECP",
      price: 10,
      ask: ASK,
      bid: 9.99,
      maxShares: 20_000_000_000,
      forecast: 0.8,
      volatility: 0.02,
    });
    expect(observation.positions).toEqual([]);
    expect(observation.shortsDisabled).toBe(false);
    expect(observation.orderBookDisabled).toBe(false);
  });

  it("reports no access as data with the next API cost, never an exception", () => {
    const { observation } = observeFixture("flat", { money: 1_000, access: "none" });

    expect(observation.access).toBe("none");
    expect(observation.quotes).toEqual([]);
    expect(observation.positions).toEqual([]);
    expect(observation.reason).toBe("no TIX access (cost 5200000000, balance 1000)");
  });

  it("withholds forecasts without the 4S TIX API and says why", () => {
    const { observation } = observeFixture("rally-one", { access: "tix" });

    expect(observation.access).toBe("tix");
    expect(observation.quotes).toHaveLength(1);
    expect(observation.quotes[0]?.forecast).toBeNull();
    expect(observation.quotes[0]?.volatility).toBeNull();
    expect(observation.reason).toBe(
      `no 4S TIX API access (cost 30200000000, balance ${START_BALANCE})`,
    );
  });

  it("reads open positions as the game reports them", () => {
    const { observation } = observeFixture("crash", { money: 5_000_000_000 });

    expect(observation.positions).toEqual([
      {
        symbol: "ECP",
        longShares: 1_000_000_000,
        longAvgPrice: 10,
        shortShares: 0,
        shortAvgPrice: 0,
      },
    ]);
  });

  it("keeps a refused order-book read inside the observation", () => {
    const { observation } = observeFixture("rally-one", { reconcileOrders: true });

    expect(observation.openOrders).toEqual([]);
    expect(observation.reason).toMatch(/order book unavailable/);
  });

  it("carries durable fallback flags without re-probing them", () => {
    const { observation } = observeFixture("short-refusing", {
      shortsDisabled: true,
      orderBookDisabled: true,
      orderBookAvailable: false,
    });

    expect(observation.shortsDisabled).toBe(true);
    expect(observation.orderBookDisabled).toBe(true);
  });
});

describe("decideStocks allocation", () => {
  it("takes all allocatable capital when exactly one symbol is viable", () => {
    const { observation } = observeFixture("rally-one");
    const decision = decideStocks(observation, stockConfig(), ledger());

    const expectedShares = Math.floor((ALLOCATABLE - COMMISSION) / ASK);
    // The market fixture has no order book, but the observation cannot know
    // that without a probe: S6's executor refuses the maker entry and falls
    // back. Sizing still uses ask, so the share count is the market oracle.
    expect(decision.actions).toEqual([
      {
        kind: "enterLong",
        symbol: "ECP",
        shares: expectedShares,
        limitPrice: 9.99 * (1 - 0.002),
      },
    ]);
    expect(entries(decision.actions)[0]?.shares).toBe(9_890_099_900);
    const cost = expectedShares * ASK + COMMISSION;
    expect(cost).toBeLessThanOrEqual(ALLOCATABLE);
    expect(observation.balance - cost).toBeGreaterThanOrEqual(RESERVE);
  });

  it("splits five viable symbols evenly at 1/5 of allocatable capital", () => {
    const { observation } = observeFixture("rally-five");
    const decision = decideStocks(observation, stockConfig(), ledger());

    const perSymbolBudget = (ALLOCATABLE / 5) * 1;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    expect(decision.actions).toHaveLength(5);
    for (const action of decision.actions) {
      expect(action).toMatchObject({
        kind: "enterLong",
        shares: expectedShares,
        limitPrice: 9.99 * (1 - 0.002),
      });
      expect(action.kind === "enterLong" && action.shares * ASK).toBeLessThanOrEqual(
        perSymbolBudget,
      );
    }
    expect(new Set(entries(decision.actions).map((action) => action.symbol)).size).toBe(5);
  });

  it("makes no order when the forecast edge is below the gate", () => {
    const { observation } = observeFixture("flat");
    const decision = decideStocks(observation, stockConfig(), ledger());

    expect(decision.actions).toEqual([]);
    expect(decision.halt).toBe("none");
    expect(decision.reason).toMatch(/no viable symbol/);
  });

  it("sizes to the remaining capacity when a long and a short already exist", () => {
    const observationInput = observation({
      positions: [
        position({ longShares: 400, longAvgPrice: 9, shortShares: 100, shortAvgPrice: 11 }),
      ],
      quotes: [quote({ maxShares: 1_000 })],
    });
    const decision = decideStocks(observationInput, stockConfig(), ledger());

    expect(decision.actions).toEqual([
      { kind: "enterLong", symbol: "ECP", shares: 500, limitPrice: null },
    ]);
  });

  it("sizes to capacity left by an existing long", () => {
    const decision = decideStocks(
      observation({
        positions: [position({ longShares: 950, longAvgPrice: 9 })],
        quotes: [quote({ maxShares: 1_000 })],
      }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions[0]).toMatchObject({ kind: "enterLong", shares: 50 });
  });

  it("sizes to capacity left by an existing short", () => {
    const decision = decideStocks(
      observation({
        positions: [position({ shortShares: 900, shortAvgPrice: 11 })],
        quotes: [quote({ maxShares: 1_000, forecast: 0.2 })],
      }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions[0]).toMatchObject({ kind: "enterShort", shares: 100 });
  });

  it("never requests more than getMaxShares even with capital to spare", () => {
    const { observation } = observeFixture("thin-liquidity");
    const decision = decideStocks(observation, stockConfig(), ledger());

    expect(decision.actions).toEqual([
      {
        kind: "enterLong",
        symbol: "ECP",
        shares: 100,
        limitPrice: 9.98 * (1 - 0.002),
      },
    ]);
  });

  it("refuses a zero-sized target instead of sending a tiny order", () => {
    const decision = decideStocks(
      observation({ balance: RESERVE + COMMISSION - 1 }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/rounds to zero shares/);
  });

  it("orders entries by absolute edge descending", () => {
    const decision = decideStocks(
      observation({
        quotes: [
          quote({ symbol: "AAA", forecast: 0.65 }),
          quote({ symbol: "BBB", forecast: 0.9 }),
          quote({ symbol: "CCC", forecast: 0.35 }),
        ],
        positions: [],
        shortsDisabled: false,
      }),
      stockConfig(),
      ledger(),
    );

    expect(entries(decision.actions).map((action) => action.symbol)).toEqual(["BBB", "AAA", "CCC"]);
  });

  it("emits maker limit entries when the order book is usable", () => {
    const long = decideStocks(
      observation({ orderBookDisabled: false, quotes: [quote({ bid: 9.99, ask: ASK })] }),
      stockConfig(),
      ledger(),
    );
    expect(entries(long.actions)[0]?.limitPrice).toBeCloseTo(9.99 * (1 - 0.002), 10);

    const short = decideStocks(
      observation({
        orderBookDisabled: false,
        quotes: [quote({ forecast: 0.2, maxShares: 20_000_000_000 })],
      }),
      stockConfig(),
      ledger(),
    );
    expect(entries(short.actions)[0]?.limitPrice).toBeCloseTo(ASK * (1 + 0.002), 10);
  });
});

describe("decideStocks guards and tuning lookup", () => {
  it("does nothing when the stocks module is disabled", () => {
    const decision = decideStocks(observation(), stockConfig({ enabled: false }), ledger());

    expect(decision.actions).toEqual([]);
    expect(decision.reason).toBe("stocks disabled");
  });

  it("does nothing without 4S access even if a stale forecast is present", () => {
    const decision = decideStocks(
      observation({ access: "tix", reason: "no 4S TIX API access (cost 1, balance 2)" }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/no 4S TIX API access/);
  });

  it("skips non-finite, non-positive and capacity-less quotes", () => {
    const decision = decideStocks(
      observation({
        quotes: [
          quote({ symbol: "A", forecast: Number.NaN }),
          quote({ symbol: "B", price: 0 }),
          quote({ symbol: "C", ask: 0 }),
          quote({ symbol: "D", maxShares: 0 }),
          quote({ symbol: "E", maxShares: 10 }),
        ],
        positions: [position({ symbol: "E", longShares: 10, longAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions).toEqual([]);
  });

  it("refuses to allocate with a negative balance", () => {
    const decision = decideStocks(observation({ balance: -1_000 }), stockConfig(), ledger());

    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/no allocatable capital/);
  });

  it("uses the symbol's tuned threshold instead of the config default", () => {
    const tunedLow = decideStocks(
      observation({ quotes: [quote({ forecast: 0.57 })] }),
      stockConfig(),
      ledger({
        tuning: {
          ECP: { edge: 0.07, threshold: 0.06, minFraction: 0.02, samples: 3, updatedAt: 5 },
        },
      }),
    );
    expect(tunedLow.actions).toHaveLength(1);

    const tunedHigh = decideStocks(
      observation({ quotes: [quote({ forecast: 0.65 })] }),
      stockConfig(),
      ledger({
        tuning: {
          ECP: { edge: 0.15, threshold: 0.2, minFraction: 0.02, samples: 3, updatedAt: 5 },
        },
      }),
    );
    expect(tunedHigh.actions).toEqual([]);
  });

  it("honours a persisted portfolio halt and opens nothing", () => {
    const decision = decideStocks(
      observation(),
      stockConfig(),
      ledger({
        portfolio: { startValue: 15_000_000_000, realizedPnl: -3_000_000_000, haltedAt: 42 },
      }),
    );

    expect(decision.actions).toEqual([]);
    expect(decision.halt).toBe("portfolio");
  });

  it("does not enter shorts when the durable fallback disabled them", () => {
    const blocked = decideStocks(
      observation({ quotes: [quote({ forecast: 0.2 })], shortsDisabled: true }),
      stockConfig(),
      ledger(),
    );
    expect(blocked.actions).toEqual([]);

    const allowed = decideStocks(
      observation({ quotes: [quote({ forecast: 0.2, maxShares: 20_000_000_000 })] }),
      stockConfig(),
      ledger(),
    );
    expect(allowed.actions).toEqual([
      {
        kind: "enterShort",
        symbol: "ECP",
        shares: Math.floor((ALLOCATABLE - COMMISSION) / 9.99),
        limitPrice: null,
      },
    ]);
  });

  it("is pure: frozen inputs produce two identical decisions without mutation", () => {
    const input = deepFreeze(
      observation({
        positions: [position({ longShares: 100, longAvgPrice: 9 })],
        quotes: [
          quote({ symbol: "AAA", forecast: 0.8 }),
          quote({ symbol: "BBB", forecast: 0.3, bid: 9.98, ask: 10 }),
        ],
      }),
    );
    const config = deepFreeze(stockConfig());
    const state = deepFreeze(ledger());

    const first = decideStocks(input, config, state);
    const second = decideStocks(input, config, state);

    expect(second).toEqual(first);
    expect(first.actions.length).toBeGreaterThan(0);
  });
});
