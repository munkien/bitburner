import { describe, expect, it } from "vitest";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures";
import {
  createStockMarket,
  type StockFixture,
  type StockTick,
} from "../../packages/suite/src/testing/stockMarket";

const COMMISSION = 100_000;
const WSE_COST = 200_000_000;
const TIX_COST = 5_000_000_000;
const FOUR_S_API_COST = 25_000_000_000;

function fixture(overrides: Partial<StockFixture> = {}): StockFixture {
  return {
    name: "unit",
    description: "one volatile symbol",
    access: "4s",
    balance: 1_000_000_000,
    reserve: 0,
    shortsAvailable: false,
    orderBookAvailable: false,
    positions: {},
    symbols: {
      ECP: {
        ticks: [{ price: 10, ask: 10.01, bid: 9.99, forecast: 0.8, maxShares: 5_000_000_000 }],
      },
    },
    ...overrides,
  };
}

describe("fake stock market: access ladder and gates", () => {
  it("throws the game's TIX refusal for every quote and market-order call without TIX access", () => {
    const market = createStockMarket(fixture({ access: "none", balance: 10_000_000_000 }));
    expect(market.hasWseAccount()).toBe(false);
    expect(market.hasTixApiAccess()).toBe(false);
    expect(market.has4SDataTixApi()).toBe(false);

    for (const call of [
      () => market.getSymbols(),
      () => market.getPrice("ECP"),
      () => market.getAskPrice("ECP"),
      () => market.getBidPrice("ECP"),
      () => market.getMaxShares("ECP"),
      () => market.getPurchaseCost("ECP", 10, "L"),
      () => market.getSaleGain("ECP", 10, "L"),
      () => market.getPosition("ECP"),
      () => market.buyStock("ECP", 1),
      () => market.sellStock("ECP", 1),
      () => market.buyShort("ECP", 1),
      () => market.sellShort("ECP", 1),
      () => market.placeOrder("ECP", 1, 10, "Limit Buy Order", "L"),
      () => market.cancelOrder("ECP", 1, 10, "Limit Buy Order", "L"),
      () => market.getOrders(),
    ]) {
      expect(call).toThrow(/TIX API Access/);
    }
  });

  it("buys WSE then TIX at the published costs and unlocks quotes", () => {
    const market = createStockMarket(fixture({ access: "none", balance: 10_000_000_000 }));

    expect(market.purchaseWseAccount()).toBe(true);
    expect(market.hasWseAccount()).toBe(true);
    expect(market.hasTixApiAccess()).toBe(false);
    expect(market.inspect().money).toBe(10_000_000_000 - WSE_COST);
    // WSE alone does not unlock the API.
    expect(() => market.getSymbols()).toThrow(/TIX API Access/);

    expect(market.purchaseTixApi()).toBe(true);
    expect(market.hasTixApiAccess()).toBe(true);
    expect(market.inspect().money).toBe(10_000_000_000 - WSE_COST - TIX_COST);
    expect(market.getSymbols()).toEqual(["ECP"]);
    expect(market.getPrice("ECP")).toBe(10);
    expect(market.getAskPrice("ECP")).toBe(10.01);
    expect(market.getBidPrice("ECP")).toBe(9.99);
  });

  it("refuses access purchases that would overdraw and leaves money and flags untouched", () => {
    const market = createStockMarket(fixture({ access: "none", balance: 100_000_000 }));
    expect(market.purchaseWseAccount()).toBe(false);
    expect(market.hasWseAccount()).toBe(false);
    expect(market.inspect().money).toBe(100_000_000);
  });

  it("throws the 4S refusal without the forecast API and reports the fixture forecast once bought", () => {
    const market = createStockMarket(
      fixture({
        access: "tix",
        balance: 30_000_000_000,
        orderBookAvailable: true,
        shortsAvailable: true,
      }),
    );
    // The TIX API is not the 4S API: quotes work, signals do not.
    expect(market.getPrice("ECP")).toBe(10);
    expect(() => market.getForecast("ECP")).toThrow(/4S Market Data TIX API Access/);
    expect(() => market.getVolatility("ECP")).toThrow(/4S Market Data TIX API Access/);

    expect(market.purchase4SMarketDataTixApi()).toBe(true);
    expect(market.has4SDataTixApi()).toBe(true);
    expect(market.inspect().money).toBe(30_000_000_000 - FOUR_S_API_COST);
    expect(market.getForecast("ECP")).toBe(0.8);
    // Fixture ticks omit volatility; the harness default is documented and bounded.
    expect(market.getVolatility("ECP")).toBe(0.02);
    // The UI-only 4S data was never bought by the API purchase.
    expect(market.has4SData()).toBe(false);
  });

  it("throws the SF8 L2 refusal for shorts when the fixture has no short capability", () => {
    const market = createStockMarket(fixture({ shortsAvailable: false }));
    expect(() => market.buyShort("ECP", 10)).toThrow(/Source-File 8 Level 2/);
    expect(() => market.sellShort("ECP", 10)).toThrow(/Source-File 8 Level 2/);
    expect(market.inspect().trades).toEqual([]);
  });

  it("models a short position when the SF8 L2 capability is present", () => {
    const market = createStockMarket(fixture({ shortsAvailable: true, balance: 1_000_000_000 }));
    expect(market.buyShort("ECP", 10)).toBe(9.99);
    const position = market.getPosition("ECP");
    expect(position[0]).toBe(0);
    expect(position[1]).toBe(0);
    expect(position[2]).toBe(10);
    expect(position[3]).toBeCloseTo(9.99, 9);
    expect(market.inspect().money).toBe(1_000_000_000 - 10 * 9.99 - COMMISSION);
    expect(market.inspect().trades[0]).toMatchObject({
      side: "short",
      position: "S",
      shares: 10,
    });

    expect(market.sellShort("ECP", 10)).toBe(10.01);
    expect(market.getPosition("ECP")).toEqual([0, 0, 0, 0]);
    // Cover at ask pays back the proceeds minus the spread and commission.
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 - 2 * COMMISSION - 10 * 0.02, 6);
  });

  it("throws the SF8 L3 refusal for the whole order book when unavailable", () => {
    const market = createStockMarket(fixture({ orderBookAvailable: false }));
    expect(() => market.placeOrder("ECP", 10, 9, "Limit Buy Order", "L")).toThrow(
      /Source-File 8 Level 3/,
    );
    expect(() => market.cancelOrder("ECP", 10, 9, "Limit Buy Order", "L")).toThrow(
      /Source-File 8 Level 3/,
    );
    expect(() => market.getOrders()).toThrow(/Source-File 8 Level 3/);
  });
});

describe("fake stock market: market orders", () => {
  it("charges the commission exactly once per buy and once per sell", () => {
    const market = createStockMarket(fixture({ balance: 1_000_000_000 }));

    expect(market.buyStock("ECP", 10)).toBe(10.01);
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 - 10 * 10.01 - COMMISSION, 6);
    expect(market.getPosition("ECP")[0]).toBe(10);

    expect(market.sellStock("ECP", 10)).toBe(9.99);
    expect(market.inspect().money).toBeCloseTo(
      1_000_000_000 - 10 * 10.01 - COMMISSION + 10 * 9.99 - COMMISSION,
      6,
    );
    expect(market.getPosition("ECP")[0]).toBe(0);
    expect(market.inspect().trades).toHaveLength(2);
  });

  it("refuses an oversized long order instead of clipping it to getMaxShares", () => {
    const market = createStockMarket(loadStockFixture("thin-liquidity"));
    expect(market.getMaxShares("ECP")).toBe(100);
    expect(market.getSymbols()).toEqual(["ECP"]);
    const start = market.inspect().money;

    // The fixture asks 1000 shares; the market can supply 100, so v3.0.1
    // refuses the whole order rather than filling part of it.
    expect(market.buyStock("ECP", 1_000)).toBe(0);
    expect(market.getPosition("ECP")).toEqual([0, 0, 0, 0]);
    expect(market.inspect().money).toBe(start);
    expect(market.inspect().trades).toEqual([]);

    // Exactly the cap is accepted and charges one commission.
    expect(market.buyStock("ECP", 100)).toBe(10);
    expect(market.getPosition("ECP")[0]).toBe(100);
    expect(market.inspect().money).toBe(start - 100 * 10 - COMMISSION);
    // No capacity left: another order is refused, not silently over-filled.
    expect(market.buyStock("ECP", 1)).toBe(0);
    expect(market.getPosition("ECP")[0]).toBe(100);
    expect(market.inspect().money).toBe(start - 100 * 10 - COMMISSION);
  });

  it("reports purchase cost and sale gain with the commission and maxShares cap", () => {
    const market = createStockMarket(fixture());
    expect(market.getPurchaseCost("ECP", 10, "L")).toBe(10 * 10.01 + COMMISSION);
    expect(market.getPurchaseCost("ECP", 10, "S")).toBe(10 * 9.99 + COMMISSION);
    expect(market.getSaleGain("ECP", 10, "L")).toBe(10 * 9.99 - COMMISSION);
    expect(market.getPurchaseCost("ECP", 0, "L")).toBe(Number.POSITIVE_INFINITY);
    expect(market.getSaleGain("ECP", 0, "L")).toBe(0);
    // getPurchaseCost caps at the market's own maxShares, as v3.0.1 does.
    const capped = createStockMarket(
      fixture({
        symbols: {
          ECP: {
            ticks: [{ price: 10, ask: 10, bid: 9.9, forecast: 0.8, maxShares: 100 }],
          },
        },
      }),
    );
    expect(capped.getPurchaseCost("ECP", 1_000, "L")).toBe(100 * 10 + COMMISSION);
  });
});

describe("fake stock market: order book lifecycle", () => {
  const twoTicks: StockFixture = fixture({
    orderBookAvailable: true,
    shortsAvailable: true,
    balance: 1_000_000_000,
    symbols: {
      ECP: {
        ticks: [
          { price: 10, ask: 10.01, bid: 9.99, forecast: 0.8, maxShares: 5_000_000_000 },
          { price: 7, ask: 7.01, bid: 6.99, forecast: 0.2, maxShares: 5_000_000_000 },
        ],
      },
    },
  });

  it("reports a non-marketable limit order and fills it on the update that crosses it", () => {
    const market = createStockMarket(twoTicks);
    expect(market.placeOrder("ECP", 10, 9.5, "Limit Buy Order", "L")).toBe(true);
    expect(market.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 9.5, type: "Limit Buy Order", position: "L" }],
    });
    expect(market.getPosition("ECP")[0]).toBe(0);

    // Price 10 did not cross 9.5, so nothing filled yet.
    expect(market.inspect().trades).toEqual([]);

    market.advance();
    // The 10 -> 7 update crosses the limit; the fill executes at the ask (7.01).
    expect(market.getOrders()).toEqual({});
    expect(market.getPosition("ECP")[0]).toBe(10);
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 - 10 * 7.01 - COMMISSION, 6);
    expect(market.inspect().trades[0]).toMatchObject({
      side: "buy",
      shares: 10,
      price: 7,
      executionPrice: 7.01,
    });
  });

  it("fills a marketable limit in the same call, at the current market price", () => {
    const market = createStockMarket(twoTicks);
    // price 10 <= limit 10.01, so the long LimitBuy is marketable immediately.
    expect(market.placeOrder("ECP", 10, 10.01, "Limit Buy Order", "L")).toBe(true);
    expect(market.getOrders()).toEqual({});
    expect(market.getPosition("ECP")[0]).toBe(10);
    expect(market.inspect().trades[0]).toMatchObject({ price: 10, executionPrice: 10.01 });
  });

  it("cancels an exact order match and refuses an unknown one", () => {
    const market = createStockMarket(twoTicks);
    expect(market.placeOrder("ECP", 10, 9.5, "Limit Buy Order", "L")).toBe(true);
    expect(market.cancelOrder("ECP", 10, 9.5, "Limit Buy Order", "L")).toBe(true);
    expect(market.getOrders()).toEqual({});
    expect(market.cancelOrder("ECP", 10, 9.5, "Limit Buy Order", "L")).toBe(false);
    expect(market.getPosition("ECP")[0]).toBe(0);
    expect(market.inspect().trades).toEqual([]);
  });

  it("does not fill a long limit whose price is above the market", () => {
    const market = createStockMarket(twoTicks);
    expect(market.placeOrder("ECP", 10, 10.5, "Limit Sell Order", "L")).toBe(true);
    market.advance();
    // The long LimitSell needs price >= 10.5; at 7 it stays open.
    expect(market.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 10.5, type: "Limit Sell Order", position: "L" }],
    });
    expect(market.inspect().trades).toEqual([]);
  });
});

const FLAT_TICK: StockTick = {
  price: 10,
  ask: 10.01,
  bid: 9.99,
  forecast: 0.8,
  maxShares: 5_000_000_000,
};
const UP_TICK: StockTick = {
  price: 12,
  ask: 12.01,
  bid: 11.99,
  forecast: 0.8,
  maxShares: 5_000_000_000,
};
const DOWN_TICK: StockTick = {
  price: 8,
  ask: 8.01,
  bid: 7.99,
  forecast: 0.2,
  maxShares: 5_000_000_000,
};

/** A market with the order book and shorts enabled and a caller-chosen tape. */
function tape(
  ticks: readonly StockTick[],
  overrides: Partial<StockFixture> = {},
): ReturnType<typeof createStockMarket> {
  return createStockMarket(
    fixture({
      balance: 1_000_000_000,
      orderBookAvailable: true,
      shortsAvailable: true,
      symbols: { ECP: { ticks } },
      ...overrides,
    }),
  );
}

function seededLong(shares = 10, avgPrice = 10): StockFixture["positions"] {
  return { ECP: { longShares: shares, longAvgPrice: avgPrice, shortShares: 0, shortAvgPrice: 0 } };
}

function seededShort(shares = 10, avgPrice = 10): StockFixture["positions"] {
  return { ECP: { longShares: 0, longAvgPrice: 0, shortShares: shares, shortAvgPrice: avgPrice } };
}

describe("fake stock market: fill boundaries (v3.0.1 cross rules)", () => {
  it("fills a long LimitBuy when the market price exactly equals the limit", () => {
    const market = tape([FLAT_TICK]);

    // v3.0.1: a long LimitBuy fills when price <= order.price, equality included.
    expect(market.placeOrder("ECP", 10, 10, "Limit Buy Order", "L")).toBe(true);

    expect(market.getOrders()).toEqual({});
    expect(market.getPosition("ECP")[0]).toBe(10);
    expect(market.inspect().trades).toHaveLength(1);
    expect(market.inspect().trades[0]).toMatchObject({
      side: "buy",
      position: "L",
      shares: 10,
      executionPrice: 10.01,
      commission: COMMISSION,
    });
    // Exactly one commission is charged for the fill.
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 - 10 * 10.01 - COMMISSION, 6);
  });

  it("does not fill a long LimitBuy one cent below the market", () => {
    const market = tape([FLAT_TICK]);

    expect(market.placeOrder("ECP", 10, 9.99, "Limit Buy Order", "L")).toBe(true);

    expect(market.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 9.99, type: "Limit Buy Order", position: "L" }],
    });
    expect(market.getPosition("ECP")[0]).toBe(0);
    expect(market.inspect().trades).toEqual([]);
  });

  it("fills a short LimitBuy when the market price exactly equals the limit", () => {
    const market = tape([FLAT_TICK]);

    // v3.0.1: a short LimitBuy fills when price >= order.price, equality included.
    expect(market.placeOrder("ECP", 10, 10, "Limit Buy Order", "S")).toBe(true);

    expect(market.getOrders()).toEqual({});
    expect(market.getPosition("ECP")[2]).toBe(10);
    expect(market.inspect().trades).toHaveLength(1);
    expect(market.inspect().trades[0]).toMatchObject({
      side: "short",
      position: "S",
      shares: 10,
      executionPrice: 9.99,
      commission: COMMISSION,
    });
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 - 10 * 9.99 - COMMISSION, 6);
  });

  it("does not fill a short LimitBuy one cent above the market", () => {
    const market = tape([FLAT_TICK]);

    expect(market.placeOrder("ECP", 10, 10.01, "Limit Buy Order", "S")).toBe(true);

    expect(market.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 10.01, type: "Limit Buy Order", position: "S" }],
    });
    expect(market.getPosition("ECP")[2]).toBe(0);
    expect(market.inspect().trades).toEqual([]);
  });
});

describe("fake stock market: short and stop order fill table", () => {
  it("fills a long LimitSell at equality and executes at the bid", () => {
    const market = tape([FLAT_TICK], { positions: seededLong() });

    expect(market.placeOrder("ECP", 10, 10, "Limit Sell Order", "L")).toBe(true);

    expect(market.getOrders()).toEqual({});
    expect(market.getPosition("ECP")[0]).toBe(0);
    expect(market.inspect().trades[0]).toMatchObject({
      side: "sell",
      position: "L",
      shares: 10,
      executionPrice: 9.99,
      commission: COMMISSION,
    });
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 + 10 * 9.99 - COMMISSION, 6);
  });

  it("fills a short LimitSell at equality and covers at the ask", () => {
    const market = tape([FLAT_TICK], { positions: seededShort() });

    expect(market.placeOrder("ECP", 10, 10, "Limit Sell Order", "S")).toBe(true);

    expect(market.getOrders()).toEqual({});
    expect(market.getPosition("ECP")[2]).toBe(0);
    expect(market.inspect().trades[0]).toMatchObject({
      side: "cover",
      position: "S",
      shares: 10,
      executionPrice: 10.01,
      commission: COMMISSION,
    });
    // Cover returns the seeded cost basis plus (avg - ask) * shares, minus one commission.
    expect(market.inspect().money).toBeCloseTo(
      1_000_000_000 + 10 * 10 + (10 - 10.01) * 10 - COMMISSION,
      6,
    );
  });

  it("fills a long StopBuy at equality and on an upward cross, at the ask", () => {
    const boundary = tape([FLAT_TICK]);
    // v3.0.1: a long StopBuy fills when price >= order.price, equality included.
    expect(boundary.placeOrder("ECP", 10, 10, "Stop Buy Order", "L")).toBe(true);
    expect(boundary.getPosition("ECP")[0]).toBe(10);
    expect(boundary.inspect().trades[0]).toMatchObject({
      side: "buy",
      executionPrice: 10.01,
      commission: COMMISSION,
    });

    const crossing = tape([FLAT_TICK, UP_TICK]);
    expect(crossing.placeOrder("ECP", 10, 11, "Stop Buy Order", "L")).toBe(true);
    expect(crossing.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 11, type: "Stop Buy Order", position: "L" }],
    });
    crossing.advance();
    expect(crossing.getOrders()).toEqual({});
    expect(crossing.inspect().trades[0]).toMatchObject({
      side: "buy",
      price: 12,
      executionPrice: 12.01,
    });
  });

  it("fills a short StopBuy at equality and on a downward cross, at the bid", () => {
    const boundary = tape([FLAT_TICK]);
    // v3.0.1: a short StopBuy fills when price <= order.price, equality included.
    expect(boundary.placeOrder("ECP", 10, 10, "Stop Buy Order", "S")).toBe(true);
    expect(boundary.getPosition("ECP")[2]).toBe(10);
    expect(boundary.inspect().trades[0]).toMatchObject({
      side: "short",
      executionPrice: 9.99,
      commission: COMMISSION,
    });

    const crossing = tape([FLAT_TICK, DOWN_TICK]);
    expect(crossing.placeOrder("ECP", 10, 9, "Stop Buy Order", "S")).toBe(true);
    expect(crossing.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 9, type: "Stop Buy Order", position: "S" }],
    });
    crossing.advance();
    expect(crossing.getOrders()).toEqual({});
    expect(crossing.inspect().trades[0]).toMatchObject({
      side: "short",
      price: 8,
      executionPrice: 7.99,
    });
  });

  it("fills a long StopSell at equality and on a downward cross, at the bid", () => {
    const boundary = tape([FLAT_TICK], { positions: seededLong() });
    // v3.0.1: a long StopSell fills when price <= order.price, equality included.
    expect(boundary.placeOrder("ECP", 10, 10, "Stop Sell Order", "L")).toBe(true);
    expect(boundary.getPosition("ECP")[0]).toBe(0);
    expect(boundary.inspect().trades[0]).toMatchObject({
      side: "sell",
      executionPrice: 9.99,
      commission: COMMISSION,
    });

    const crossing = tape([FLAT_TICK, DOWN_TICK], { positions: seededLong() });
    expect(crossing.placeOrder("ECP", 10, 9, "Stop Sell Order", "L")).toBe(true);
    expect(crossing.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 9, type: "Stop Sell Order", position: "L" }],
    });
    crossing.advance();
    expect(crossing.getOrders()).toEqual({});
    expect(crossing.inspect().trades[0]).toMatchObject({
      side: "sell",
      price: 8,
      executionPrice: 7.99,
    });
  });

  it("fills a short StopSell at equality and on an upward cross, at the ask", () => {
    const boundary = tape([FLAT_TICK], { positions: seededShort() });
    // v3.0.1: a short StopSell fills when price >= order.price, equality included.
    expect(boundary.placeOrder("ECP", 10, 10, "Stop Sell Order", "S")).toBe(true);
    expect(boundary.getPosition("ECP")[2]).toBe(0);
    expect(boundary.inspect().trades[0]).toMatchObject({
      side: "cover",
      executionPrice: 10.01,
      commission: COMMISSION,
    });

    const crossing = tape([FLAT_TICK, UP_TICK], { positions: seededShort() });
    expect(crossing.placeOrder("ECP", 10, 11, "Stop Sell Order", "S")).toBe(true);
    expect(crossing.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 11, type: "Stop Sell Order", position: "S" }],
    });
    crossing.advance();
    expect(crossing.getOrders()).toEqual({});
    expect(crossing.inspect().trades[0]).toMatchObject({
      side: "cover",
      price: 12,
      executionPrice: 12.01,
    });
  });
});

describe("fake stock market: constants and UI-only 4S data", () => {
  it("reports the pinned v3.0.1 constants exactly", () => {
    const market = createStockMarket(fixture());

    expect(market.getConstants()).toEqual({
      msPerStockUpdate: 6_000,
      msPerStockUpdateMin: 4_000,
      TicksPerCycle: 75,
      WseAccountCost: 200_000_000,
      TixApiCost: 5_000_000_000,
      MarketData4SCost: 1_000_000_000,
      MarketDataTixApi4SCost: 25_000_000_000,
      StockMarketCommission: 100_000,
    });
  });

  it("refuses the UI-only 4S data without a WSE account", () => {
    const market = createStockMarket(fixture({ access: "none", balance: 10_000_000_000 }));

    expect(market.purchase4SMarketData()).toBe(false);
    expect(market.has4SData()).toBe(false);
    expect(market.has4SDataTixApi()).toBe(false);
    expect(market.hasWseAccount()).toBe(false);
    expect(market.inspect().money).toBe(10_000_000_000);
  });

  it("charges $1b for the UI-only 4S data once WSE exists, without touching the 4S TIX API", () => {
    const market = createStockMarket(fixture({ access: "none", balance: 10_000_000_000 }));

    expect(market.purchaseWseAccount()).toBe(true);
    expect(market.purchase4SMarketData()).toBe(true);

    expect(market.has4SData()).toBe(true);
    // Buying the UI data does not grant the forecast API.
    expect(market.has4SDataTixApi()).toBe(false);
    expect(market.hasTixApiAccess()).toBe(false);
    expect(market.inspect().money).toBe(10_000_000_000 - WSE_COST - 1_000_000_000);

    // Idempotent: a second purchase is a no-op, not a second charge.
    expect(market.purchase4SMarketData()).toBe(true);
    expect(market.inspect().money).toBe(10_000_000_000 - WSE_COST - 1_000_000_000);
  });

  it("refuses the UI-only 4S data when WSE is bought but $1b is not left over", () => {
    const balance = WSE_COST + 999_999_999;
    const market = createStockMarket(fixture({ access: "none", balance }));

    expect(market.purchaseWseAccount()).toBe(true);
    expect(market.purchase4SMarketData()).toBe(false);

    expect(market.has4SData()).toBe(false);
    expect(market.has4SDataTixApi()).toBe(false);
    expect(market.inspect().money).toBe(999_999_999);
  });
});

describe("fake stock market: short capacity and funding", () => {
  it("refuses an oversized short entry instead of clipping it to getMaxShares", () => {
    const market = createStockMarket(
      fixture({
        balance: 1_000_000_000,
        shortsAvailable: true,
        symbols: {
          ECP: {
            ticks: [{ price: 10, ask: 10.01, bid: 9.99, forecast: 0.2, maxShares: 100 }],
          },
        },
      }),
    );
    const start = market.inspect().money;

    // 1000 > the market's 100-share cap: refused, not clipped.
    expect(market.buyShort("ECP", 1_000)).toBe(0);
    expect(market.getPosition("ECP")).toEqual([0, 0, 0, 0]);
    expect(market.inspect().money).toBe(start);
    expect(market.inspect().trades).toEqual([]);

    // Exactly the cap is accepted and charges one commission.
    expect(market.buyShort("ECP", 100)).toBe(9.99);
    expect(market.getPosition("ECP")[2]).toBe(100);
    expect(market.inspect().money).toBeCloseTo(start - 100 * 9.99 - COMMISSION, 6);
    expect(market.inspect().trades).toHaveLength(1);
    expect(market.inspect().trades[0]).toMatchObject({ side: "short", shares: 100 });

    // Capacity is exhausted, so a second short is refused rather than over-filled.
    expect(market.buyShort("ECP", 1)).toBe(0);
    expect(market.getPosition("ECP")[2]).toBe(100);
    expect(market.inspect().money).toBeCloseTo(start - 100 * 9.99 - COMMISSION, 6);
  });

  it("shares the maxShares capacity between long and short positions", () => {
    const market = createStockMarket(
      fixture({
        balance: 1_000_000_000,
        shortsAvailable: true,
        symbols: {
          ECP: {
            ticks: [{ price: 10, ask: 10.01, bid: 9.99, forecast: 0.8, maxShares: 100 }],
          },
        },
      }),
    );

    expect(market.buyStock("ECP", 60)).toBe(10.01);
    // 60 long shares leave 40 of the 100-share cap: a 1000-share short is refused.
    expect(market.buyShort("ECP", 1_000)).toBe(0);
    let [longShares, , shortShares] = market.getPosition("ECP");
    expect(longShares).toBe(60);
    expect(shortShares).toBe(0);
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 - 60 * 10.01 - COMMISSION, 6);

    // Exactly the remaining 40 shares are accepted.
    expect(market.buyShort("ECP", 40)).toBe(9.99);
    [longShares, , shortShares] = market.getPosition("ECP");
    expect(longShares).toBe(60);
    expect(shortShares).toBe(40);
    expect(longShares + shortShares).toBe(100);
    expect(market.inspect().trades).toHaveLength(2);
    expect(market.inspect().money).toBeCloseTo(
      1_000_000_000 - 60 * 10.01 - COMMISSION - 40 * 9.99 - COMMISSION,
      6,
    );

    // Both sides are now at capacity: 41 more on either side is refused.
    expect(market.buyStock("ECP", 41)).toBe(0);
    expect(market.buyShort("ECP", 41)).toBe(0);
    expect(market.getPosition("ECP")[0]).toBe(60);
    expect(market.getPosition("ECP")[2]).toBe(40);
    expect(market.inspect().money).toBeCloseTo(
      1_000_000_000 - 60 * 10.01 - COMMISSION - 40 * 9.99 - COMMISSION,
      6,
    );
  });

  it("refuses a long market order the wallet cannot fund and leaves the position empty", () => {
    const market = createStockMarket(fixture({ balance: 1_000 }));

    expect(market.buyStock("ECP", 10)).toBe(0);
    expect(market.getPosition("ECP")).toEqual([0, 0, 0, 0]);
    expect(market.inspect().money).toBe(1_000);
    expect(market.inspect().trades).toEqual([]);
  });

  it("refuses a short market order the wallet cannot fund and leaves the position empty", () => {
    const market = createStockMarket(fixture({ balance: 1_000, shortsAvailable: true }));

    expect(market.buyShort("ECP", 10)).toBe(0);
    expect(market.getPosition("ECP")).toEqual([0, 0, 0, 0]);
    expect(market.inspect().money).toBe(1_000);
    expect(market.inspect().trades).toEqual([]);
  });
});

describe("fake stock market: v3.0.1 script enum validation", () => {
  it("rejects the internal enum member names the real game's helper refuses", () => {
    const market = createStockMarket(fixture({ shortsAvailable: true, orderBookAvailable: true }));

    // The game parses `OrderType`/`PositionType` with `nsGetMember`, which only
    // accepts the script-visible strings. The internal names must throw here
    // too, or the fake would accept an order the real game refuses.
    expect(() => market.placeOrder("ECP", 10, 9, "LimitBuy" as never, "L" as never)).toThrow(
      /Invalid OrderType/,
    );
    expect(() =>
      market.placeOrder("ECP", 10, 9, "Limit Buy Order" as never, "Long" as never),
    ).toThrow(/Invalid PositionType/);
    expect(() => market.cancelOrder("ECP", 10, 10, "LimitSell" as never, "L" as never)).toThrow(
      /Invalid OrderType/,
    );
    expect(market.getOrders()).toEqual({});
  });

  it("accepts the exact v3.0.1 strings and reports them back from getOrders", () => {
    const market = createStockMarket(fixture({ shortsAvailable: true, orderBookAvailable: true }));

    expect(market.placeOrder("ECP", 10, 9.5, "Limit Buy Order", "L")).toBe(true);
    expect(market.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 9.5, type: "Limit Buy Order", position: "L" }],
    });
    expect(market.cancelOrder("ECP", 10, 9.5, "Limit Buy Order", "L")).toBe(true);
    expect(market.getOrders()).toEqual({});
  });

  it("rejects a fixture that claims an order book without shorts", () => {
    // v3.0.1 gates the book on Source-File 8 Level 3, which implies Level 2
    // (shorts). A fixture claiming a book without shorts is impossible and
    // would let a test prove a state the game cannot produce.
    expect(() =>
      createStockMarket(fixture({ orderBookAvailable: true, shortsAvailable: false })),
    ).toThrow(/orderBookAvailable requires shortsAvailable/);
  });
});

describe("fake stock market: fixture determinism", () => {
  it("loads two independent, deep-equal copies of a fixture", () => {
    const first = loadStockFixture("rally-one");
    const second = loadStockFixture("rally-one");
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.symbols.ECP).not.toBe(first.symbols.ECP);

    const mutable = second.symbols.ECP.ticks as unknown as { price: number }[];
    mutable[0]!.price = 1;
    expect(first.symbols.ECP.ticks[0]?.price).toBe(10);
  });

  it("starts two markets from the same fixture in identical state", () => {
    const source = loadStockFixture("rally-five");
    const first = createStockMarket(source);
    const second = createStockMarket(source);
    expect(second.inspect()).toEqual(first.inspect());

    first.advance();
    expect(first.inspect().update).toBe(1);
    expect(second.inspect().update).toBe(0);
  });

  it("rejects an unknown fixture name loudly", () => {
    expect(() => loadStockFixture("not-a-fixture")).toThrow(/Unknown stock fixture/);
  });

  it("rejects an unknown access tier instead of pretending the market is usable", () => {
    const broken = { ...fixture(), access: "premium" } as unknown as StockFixture;
    expect(() => createStockMarket(broken)).toThrow(/unknown access tier/);
  });
});

describe("fake NS: stock port wiring", () => {
  it("binds ns.stock to the player's wallet and records the calls", () => {
    const fixtureWithStocks = { ...loadBn1Fixture("sf4"), stock: loadStockFixture("rally-one") };
    const fake = createFakeNs({ fixture: fixtureWithStocks, scriptRam: {} });
    fake.mutate.setMoney(100_000_000_000);
    const start = fake.ns.getPlayer().money;

    expect(fake.ns.stock.has4SDataTixApi()).toBe(true);
    expect(fake.ns.stock.getSymbols()).toEqual(["ECP"]);
    expect(fake.ns.stock.buyStock("ECP", 1)).toBe(10.01);

    expect(fake.ns.getPlayer().money).toBeCloseTo(start - 10.01 - COMMISSION, 6);
    expect(fake.inspect().money).toBeCloseTo(start - 10.01 - COMMISSION, 6);
    expect(fake.stock.getPosition("ECP")[0]).toBe(1);
    expect(fake.calls.map((call) => call.method)).toContain("stock.buyStock");
  });

  it("attaches a no-access market to BN1, so stocks are a clean no-op", () => {
    for (const kind of ["fresh", "sf4"] as const) {
      const fixture = loadBn1Fixture(kind);
      expect(fixture.stock.access).toBe("none");
      const fake = createFakeNs({ fixture, scriptRam: {} });
      const start = fake.ns.getPlayer().money;

      expect(fake.ns.stock.hasWseAccount()).toBe(false);
      expect(fake.ns.stock.hasTixApiAccess()).toBe(false);
      expect(() => fake.ns.stock.getSymbols()).toThrow(/TIX API Access/);
      expect(() => fake.ns.stock.buyStock("ECP", 1)).toThrow(/TIX API Access/);
      expect(fake.ns.getPlayer().money).toBe(start);
      expect(fake.stock.inspect().trades).toEqual([]);
    }
  });
});
