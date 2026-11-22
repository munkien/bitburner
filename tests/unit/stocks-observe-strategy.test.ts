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
  StockPort,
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

function quotesFor(count: number, overrides: Partial<StockQuote> = {}): StockQuote[] {
  return Array.from({ length: count }, (_, index) =>
    quote({ symbol: `S${String(index).padStart(2, "0")}`, ...overrides }),
  );
}

/**
 * Observe through a fake market with one capability method deliberately
 * broken. `patch` may be a function so a read can fail for one symbol only
 * (the real per-symbol failure mode this suite cares about).
 */
function observeBroken(
  name: string,
  patch: Partial<StockPort> | ((market: StockPort) => Partial<StockPort>),
  fixtureOverrides: Partial<StockFixture> = {},
): StockObservation {
  const base = loadBn1Fixture("fresh");
  const handle = createFakeNs({
    fixture: {
      ...base,
      player: { ...base.player, money: START_BALANCE },
      stock: { ...loadStockFixture(name), ...fixtureOverrides },
    },
  });
  const broken = typeof patch === "function" ? patch(handle.stock) : patch;
  const stock = { ...handle.stock, ...broken } as StockPort;
  return observeStocks({ stock, getPlayer: handle.ns.getPlayer }, { now: 1_000 });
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

  it("observes the WSE-only tier as no tradeable market", () => {
    const { observation } = observeFixture("rally-one", { access: "wse" });

    expect(observation.access).toBe("wse");
    expect(observation.quotes).toEqual([]);
    expect(observation.reason).toBe(`no TIX access (cost 5200000000, balance ${START_BALANCE})`);

    const decision = decideStocks(observation, stockConfig(), ledger());
    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/no TIX access/);
  });

  it("marks a failed getConstants read as non-tradable and refuses to size", () => {
    const observation = observeBroken("rally-one", {
      getConstants: () => {
        throw new Error("constants boom");
      },
    });

    expect(observation.access).toBe("4s");
    expect(observation.costsValid).toBe(false);
    expect(observation.reason).toMatch(/stock constants unavailable \(constants boom\)/);

    const decision = decideStocks(observation, stockConfig(), ledger());
    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/stock constants unavailable/);
  });

  it("turns a throwing getForecast into a reason and zero actions", () => {
    const observation = observeBroken("rally-one", {
      getForecast: () => {
        throw new Error("forecast boom");
      },
    });

    expect(observation.access).toBe("4s");
    // The quote stays visible (so the symbol is still counted in |V|) but its
    // unreadable forecast leaves it non-viable: it can never enter an order.
    expect(observation.quotes).toHaveLength(1);
    expect(observation.quotes[0]?.symbol).toBe("ECP");
    expect(observation.quotes[0]?.forecast).toBeNull();
    expect(observation.positionsValid).toBe(true);
    expect(observation.reason).toMatch(/forecast \(forecast boom\)/);

    const decision = decideStocks(observation, stockConfig(), ledger());
    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/forecast/);
  });
});

describe("decideStocks allocation", () => {
  it("takes all allocatable capital when exactly one symbol is viable", () => {
    const { observation } = observeFixture("rally-one");
    const decision = decideStocks(observation, stockConfig(), ledger());

    const expectedShares = Math.floor((ALLOCATABLE - COMMISSION) / ASK);
    // A long limit entry is marketable at the current ask (spec § 7.6), so the
    // reservation equals the market cost and grows no resting order.
    expect(decision.actions).toEqual([
      {
        kind: "enterLong",
        symbol: "ECP",
        shares: expectedShares,
        limitPrice: ASK,
        capFraction: 1,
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
        limitPrice: ASK,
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

    // S5: the positive forecast reverses the short first (exits are allowed
    // unconditionally), then the long is sized against the observed capacity.
    expect(decision.actions).toEqual([
      {
        kind: "exitShort",
        symbol: "ECP",
        shares: 100,
        reason: expect.stringMatching(/forecast reversed/),
        realizedPnl: 100,
      },
      { kind: "enterLong", symbol: "ECP", shares: 500, limitPrice: null, capFraction: 1 },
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
        limitPrice: 10,
        capFraction: 1,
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

  it("emits marketable long limit entries only when the order book is usable", () => {
    const long = decideStocks(
      observation({ orderBookDisabled: false, quotes: [quote({ bid: 9.99, ask: ASK })] }),
      stockConfig(),
      ledger(),
    );
    // Marketable at the ask: the fill can never cost more than the reservation.
    expect(entries(long.actions)[0]?.limitPrice).toBe(ASK);

    // A short limit buy is an unbounded stop-buy: shorts are always market.
    const short = decideStocks(
      observation({
        orderBookDisabled: false,
        quotes: [quote({ forecast: 0.2, maxShares: 20_000_000_000 })],
      }),
      stockConfig(),
      ledger(),
    );
    expect(entries(short.actions)[0]?.limitPrice).toBeNull();
  });
});

describe("decideStocks |V|, clamps and commission guards", () => {
  it("counts capacity-exhausted symbols in |V| instead of widening the free position", () => {
    const crowded = ["AAA", "BBB", "CCC", "DDD"].map((symbol) => ({
      quote: quote({ symbol, forecast: 0.8, maxShares: 1_000 }),
      position: position({ symbol, longShares: 1_000, longAvgPrice: 10 }),
    }));
    const decision = decideStocks(
      observation({
        quotes: [...crowded.map((entry) => entry.quote), quote({ symbol: "EEE", forecast: 0.8 })],
        positions: crowded.map((entry) => entry.position),
      }),
      stockConfig(),
      ledger(),
    );

    // |V| = 5, so the only free symbol gets 1/5 of allocatable, never 1.0.
    const committedToFullSymbols = 4 * 1_000 * 10;
    const allocatable = ALLOCATABLE - committedToFullSymbols;
    const perSymbolBudget = allocatable / 5;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    const fullAllocatableShares = Math.floor((ALLOCATABLE - COMMISSION) / ASK);

    expect(entries(decision.actions)).toEqual([
      {
        kind: "enterLong",
        symbol: "EEE",
        shares: expectedShares,
        limitPrice: null,
        capFraction: 0.2,
      },
    ]);
    expect(expectedShares).toBeLessThan(fullAllocatableShares);
    expect(decision.notes?.map((note) => note.symbol)).toEqual(["AAA", "BBB", "CCC", "DDD"]);
    expect(decision.notes?.every((note) => note.reason === "at maxShares (remaining 0)")).toBe(
      true,
    );
  });

  it("clamps capFraction up to minFraction when |V| is wide", () => {
    const balance = 300_000_000_000;
    const allocatable = balance - RESERVE;
    const decision = decideStocks(
      observation({ balance, quotes: quotesFor(60) }),
      stockConfig(),
      ledger(),
    );

    // 1/60 is below minFraction 0.02, so the cap clamps up to 0.02. The
    // clamped budget collectively oversubscribes the balance, so the remaining
    // capital guard caps the order count — never the per-order budget.
    const perSymbolBudget = 0.02 * allocatable;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    const unclampedShares = Math.floor((allocatable / 60 - COMMISSION) / ASK);
    const ordered = entries(decision.actions);
    expect(ordered.length).toBeGreaterThan(0);
    expect(ordered.length).toBeLessThan(60);
    for (const action of ordered) {
      expect(action.shares).toBe(expectedShares);
      expect(action.shares * ASK).toBeLessThanOrEqual(perSymbolBudget);
    }
    expect(expectedShares).toBeGreaterThan(unclampedShares);
  });

  it("clamps capFraction down to maxFraction when |V| is narrow", () => {
    const decision = decideStocks(
      observation({ quotes: quotesFor(2) }),
      stockConfig({ maxFraction: 0.3 }),
      ledger(),
    );

    // 1/2 is above maxFraction 0.3, so the cap clamps down to 0.3.
    const perSymbolBudget = 0.3 * ALLOCATABLE;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    expect(entries(decision.actions)).toHaveLength(2);
    for (const action of entries(decision.actions)) {
      expect(action.shares).toBe(expectedShares);
      expect(action.shares * ASK).toBeLessThanOrEqual(perSymbolBudget);
    }
    expect(expectedShares).toBeLessThan(Math.floor((0.5 * ALLOCATABLE - COMMISSION) / ASK));
  });

  it("caps aggregate commits at allocatable capital when targets oversubscribe", () => {
    const decision = decideStocks(observation({ quotes: quotesFor(60) }), stockConfig(), ledger());

    const committed = entries(decision.actions).reduce(
      (sum, action) => sum + action.shares * ASK + COMMISSION,
      0,
    );
    expect(decision.actions.length).toBeGreaterThan(0);
    expect(decision.actions.length).toBeLessThan(60);
    expect(committed).toBeLessThanOrEqual(ALLOCATABLE);
    expect(START_BALANCE - committed).toBeGreaterThanOrEqual(RESERVE);
    expect(decision.reason).toMatch(/rounds to zero shares/);
  });

  it("treats the configured threshold as inclusive and below it as inert", () => {
    const at = decideStocks(
      observation({ quotes: [quote({ forecast: 0.6, maxShares: 20_000_000_000 })] }),
      stockConfig(),
      ledger(),
    );
    expect(at.actions).toHaveLength(1);

    const below = decideStocks(
      observation({ quotes: [quote({ forecast: 0.599 })] }),
      stockConfig(),
      ledger(),
    );
    expect(below.actions).toEqual([]);
  });

  it("treats a tuned threshold as inclusive at its boundary", () => {
    const tuned = (forecast: number) =>
      decideStocks(
        observation({ quotes: [quote({ forecast })] }),
        stockConfig(),
        ledger({
          tuning: {
            ECP: { edge: 0.07, threshold: 0.07, minFraction: 0.02, samples: 2, updatedAt: 5 },
          },
        }),
      );

    expect(tuned(0.57).actions).toHaveLength(1);
    expect(tuned(0.5699).actions).toEqual([]);
  });

  it("uses the ask for marketable long limits regardless of limitOffsetFraction", () => {
    const long = decideStocks(
      observation({ orderBookDisabled: false, quotes: [quote({ bid: 9.99, ask: ASK })] }),
      stockConfig({ limitOffsetFraction: 0.01 }),
      ledger(),
    );
    // The offset is no longer a resting-price offset: long entries are
    // marketable at the ask so nothing rests across ticks (spec § 7.6).
    expect(entries(long.actions)[0]?.limitPrice).toBe(ASK);

    const short = decideStocks(
      observation({
        orderBookDisabled: false,
        quotes: [quote({ forecast: 0.2, maxShares: 20_000_000_000 })],
      }),
      stockConfig({ limitOffsetFraction: 0.01 }),
      ledger(),
    );
    expect(entries(short.actions)[0]?.limitPrice).toBeNull();
  });

  it("refuses a NaN commission instead of emitting NaN shares", () => {
    const base = observation();
    const decision = decideStocks(
      observation({ costs: { ...base.costs, commission: Number.NaN }, costsValid: true }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/invalid stock commission/);
  });

  it("refuses a negative commission that would oversize past the reserve", () => {
    const base = observation();
    const decision = decideStocks(
      observation({ costs: { ...base.costs, commission: -COMMISSION }, costsValid: true }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/invalid stock commission/);
    expect(entries(decision.actions)).toEqual([]);
  });

  it("refuses to trade when the observation marks costs invalid", () => {
    const decision = decideStocks(
      observation({ costsValid: false, reason: "stock constants unavailable (boom)" }),
      stockConfig(),
      ledger(),
    );

    expect(decision.actions).toEqual([]);
    expect(decision.reason).toBe("stock constants unavailable (boom)");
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
        capFraction: 1,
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

/**
 * Round-3 regressions.
 *
 * The product rule under test: |V| is signal-only, positions are observed
 * independently of quote reads, and unknown exposure is never traded. Oracles
 * are recomputed from the pinned formulas (spec § 7.2/§ 7.3), never compared
 * against implementation output.
 */
describe("signal-only |V| and exposure-safe observation", () => {
  it("excludes a maxShares:0 candidate from |V| so the single viable symbol keeps capFraction 1", () => {
    const decision = decideStocks(
      observation({
        quotes: [
          quote({ symbol: "AAA", forecast: 0.8, ask: ASK, maxShares: 20_000_000_000 }),
          quote({ symbol: "BBB", forecast: 0.8, ask: ASK, maxShares: 0 }),
        ],
        positions: [],
      }),
      stockConfig(),
      ledger(),
    );

    // maxShares 0 is explicit in V's definition (spec § 7.2), so |V| = 1.
    const expectedShares = Math.floor((ALLOCATABLE - COMMISSION) / ASK);
    expect(entries(decision.actions)).toEqual([
      {
        kind: "enterLong",
        symbol: "AAA",
        shares: expectedShares,
        limitPrice: null,
        capFraction: 1,
      },
    ]);
    expect(expectedShares).toBe(floorOfFullAllocatable());
    expect(decision.reason).toMatch(/capFraction 1/);
  });

  it("keeps a zero-ask candidate in |V| and never emits a zero-price order", () => {
    const decision = decideStocks(
      observation({
        quotes: [
          quote({ symbol: "AAA", forecast: 0.8, ask: ASK }),
          quote({ symbol: "BBB", forecast: 0.8, ask: 0 }),
        ],
        positions: [],
      }),
      stockConfig(),
      ledger(),
    );

    // Both symbols are signal-viable (|V| = 2), so the capFraction is 1/2.
    // The zero-ask symbol is not orderable and gets a note; the valid symbol
    // receives its equal-weight budget and no order is priced at 0.
    const perSymbolBudget = 0.5 * ALLOCATABLE;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    expect(entries(decision.actions)).toEqual([
      {
        kind: "enterLong",
        symbol: "AAA",
        shares: expectedShares,
        limitPrice: null,
        capFraction: 0.5,
      },
    ]);
    for (const action of entries(decision.actions)) {
      expect(action.shares).toBeGreaterThan(0);
    }
    expect(decision.notes).toEqual([
      { symbol: "BBB", reason: expect.stringMatching(/no usable ask/) },
    ]);
  });

  it("keeps a zero-bid short candidate in |V| without emitting a zero-price order", () => {
    const decision = decideStocks(
      observation({
        quotes: [
          quote({ symbol: "AAA", forecast: 0.8, ask: ASK }),
          quote({ symbol: "BBB", forecast: 0.2, bid: 0 }),
        ],
        positions: [],
        shortsDisabled: false,
      }),
      stockConfig(),
      ledger(),
    );

    // |V| = 2 (one long, one short): the long gets 1/2 of allocatable and the
    // short candidate is noted as unorderable, never priced at 0.
    const perSymbolBudget = 0.5 * ALLOCATABLE;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    expect(entries(decision.actions)).toEqual([
      {
        kind: "enterLong",
        symbol: "AAA",
        shares: expectedShares,
        limitPrice: null,
        capFraction: 0.5,
      },
    ]);
    expect(decision.notes).toEqual([
      { symbol: "BBB", reason: expect.stringMatching(/no usable bid/) },
    ]);
  });

  it("five signal-viable quotes with four zero asks keep |V| = 5 and cap each entry at 1/5", () => {
    const decision = decideStocks(
      observation({
        quotes: [
          quote({ symbol: "AAA", forecast: 0.8, ask: ASK }),
          quote({ symbol: "BBB", forecast: 0.8, ask: 0 }),
          quote({ symbol: "CCC", forecast: 0.8, ask: 0 }),
          quote({ symbol: "DDD", forecast: 0.8, ask: 0 }),
          quote({ symbol: "EEE", forecast: 0.8, ask: 0 }),
        ],
        positions: [],
      }),
      stockConfig(),
      ledger(),
    );

    // The bug: dropping the four zero-ask quotes left |V| = 1 and a ~$99b order.
    // Signal-only V keeps |V| = 5, so the one orderable symbol gets 0.2.
    const perSymbolBudget = 0.2 * ALLOCATABLE;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    expect(decision.reason).toMatch(/capFraction 0\.2/);
    expect(entries(decision.actions)).toEqual([
      {
        kind: "enterLong",
        symbol: "AAA",
        shares: expectedShares,
        limitPrice: null,
        capFraction: 0.2,
      },
    ]);
    expect(expectedShares).toBeLessThan(floorOfFullAllocatable());
    expect(decision.notes?.map((note) => note.symbol)).toEqual(["BBB", "CCC", "DDD", "EEE"]);
    expect(decision.notes?.every((note) => /no usable ask/.test(note.reason))).toBe(true);
  });

  it("observes a short position without swapping shortShares and shortAvgPrice", () => {
    const observed = observeBroken(
      "rally-one",
      {},
      {
        positions: {
          ECP: {
            longShares: 0,
            longAvgPrice: 0,
            shortShares: 4_000_000_000,
            shortAvgPrice: 12.5,
          },
        },
      },
    );

    expect(observed.positionsValid).toBe(true);
    expect(observed.positions).toEqual([
      {
        symbol: "ECP",
        longShares: 0,
        longAvgPrice: 0,
        shortShares: 4_000_000_000,
        shortAvgPrice: 12.5,
      },
    ]);
  });

  it("counts open short exposure as committed capital and sizes from the reduced allocatable", () => {
    const shortShares = 4_000_000_000;
    const decision = decideStocks(
      observation({
        quotes: [quote({ maxShares: 20_000_000_000 })],
        positions: [position({ shortShares, shortAvgPrice: 10 })],
      }),
      stockConfig(),
      ledger(),
    );

    const committed = shortShares * 10;
    const allocatable = ALLOCATABLE - committed;
    const expectedShares = Math.floor((allocatable - COMMISSION) / ASK);
    expect(entries(decision.actions)).toEqual([
      {
        kind: "enterLong",
        symbol: "ECP",
        shares: expectedShares,
        limitPrice: null,
        capFraction: 1,
      },
    ]);
    expect(expectedShares).toBeLessThan(floorOfFullAllocatable());
    const cost = expectedShares * ASK + COMMISSION;
    expect(START_BALANCE - cost).toBeGreaterThanOrEqual(RESERVE);
  });

  it("keeps a position visible when its quote read fails and does not over-allocate the rest", () => {
    const longShares = 4_000_000_000;
    const observed = observeBroken(
      "rally-five",
      (market) => ({
        getAskPrice: (symbol: string) => {
          if (symbol === "ECP") {
            throw new Error("ask boom");
          }
          return market.getAskPrice(symbol);
        },
      }),
      {
        positions: {
          ECP: { longShares, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
        },
      },
    );

    // The failed ask must not hide the position: exposure stays observable.
    expect(observed.positionsValid).toBe(true);
    expect(observed.positions).toEqual([
      { symbol: "ECP", longShares, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
    ]);
    expect(observed.reason).toMatch(/ECP: ask \(ask boom\)/);

    const decision = decideStocks(observed, stockConfig(), ledger());
    // ECP is signal-viable (its price/forecast read fine) but not orderable,
    // so |V| stays 5 and every other symbol is capped at 1/5 of the reduced
    // allocatable: 100b - 1b reserve - 40b committed = 59b -> 11.8b each.
    const committed = longShares * 10;
    const allocatable = START_BALANCE - RESERVE - committed;
    const perSymbolBudget = allocatable / 5;
    const expectedShares = Math.floor((perSymbolBudget - COMMISSION) / ASK);
    expect(decision.reason).toMatch(/capFraction 0\.2/);
    expect(entries(decision.actions)).toHaveLength(4);
    for (const action of entries(decision.actions)) {
      expect(action.symbol).not.toBe("ECP");
      expect(action.shares).toBe(expectedShares);
    }
    expect(decision.notes).toEqual([
      { symbol: "ECP", reason: expect.stringMatching(/no usable ask/) },
    ]);
    const committedByOrders = entries(decision.actions).reduce(
      (sum, action) => sum + action.shares * ASK + COMMISSION,
      0,
    );
    expect(committed + committedByOrders).toBeLessThanOrEqual(ALLOCATABLE);
    expect(START_BALANCE - committedByOrders).toBeGreaterThanOrEqual(RESERVE);
  });

  it("still counts a held position when its forecast read fails (symbol non-viable)", () => {
    const longShares = 4_000_000_000;
    const observed = observeBroken(
      "rally-five",
      (market) => ({
        getForecast: (symbol: string) => {
          if (symbol === "ECP") {
            throw new Error("forecast boom");
          }
          return market.getForecast(symbol);
        },
      }),
      {
        positions: {
          ECP: { longShares, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
        },
      },
    );

    expect(observed.positionsValid).toBe(true);
    expect(observed.positions).toEqual([
      { symbol: "ECP", longShares, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
    ]);
    expect(observed.reason).toMatch(/ECP: forecast \(forecast boom\)/);

    const decision = decideStocks(observed, stockConfig(), ledger());
    // ECP has no signal, so |V| = 4 and each survivor gets 1/4 of the reduced
    // allocatable (59b / 4), never the uncommitted 99b.
    const committed = longShares * 10;
    const allocatable = START_BALANCE - RESERVE - committed;
    const expectedShares = Math.floor((allocatable / 4 - COMMISSION) / ASK);
    expect(decision.reason).toMatch(/capFraction 0\.25/);
    expect(entries(decision.actions)).toHaveLength(4);
    for (const action of entries(decision.actions)) {
      expect(action.shares).toBe(expectedShares);
    }
  });

  it("refuses all actions when a position read fails, even with other symbols readable", () => {
    const observed = observeBroken("rally-five", {
      getPosition: () => {
        throw new Error("position boom");
      },
    });

    expect(observed.positionsValid).toBe(false);
    expect(observed.reason).toMatch(/position boom/);

    const decision = decideStocks(observed, stockConfig(), ledger());
    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/position boom/);
  });

  it("refuses all actions when the symbol list is unavailable", () => {
    const observed = observeBroken("rally-one", {
      getSymbols: () => {
        throw new Error("symbols boom");
      },
    });

    expect(observed.positionsValid).toBe(false);
    const decision = decideStocks(observed, stockConfig(), ledger());
    expect(decision.actions).toEqual([]);
    expect(decision.reason).toMatch(/symbol list unavailable/);
  });
});

/** Oracle for the capFraction = 1 case, recomputed from the spec formula. */
function floorOfFullAllocatable(): number {
  return Math.floor((ALLOCATABLE - COMMISSION) / ASK);
}
