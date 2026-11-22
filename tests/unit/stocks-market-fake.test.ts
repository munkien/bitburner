import { describe, expect, it } from "vitest";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures";
import { createStockMarket, type StockFixture } from "../../packages/suite/src/testing/stockMarket";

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
      () => market.getPurchaseCost("ECP", 10, "Long"),
      () => market.getSaleGain("ECP", 10, "Long"),
      () => market.getPosition("ECP"),
      () => market.buyStock("ECP", 1),
      () => market.sellStock("ECP", 1),
      () => market.placeOrder("ECP", 1, 10, "LimitBuy", "Long"),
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
      fixture({ access: "tix", balance: 30_000_000_000, orderBookAvailable: true }),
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
      position: "Short",
      shares: 10,
    });

    expect(market.sellShort("ECP", 10)).toBe(10.01);
    expect(market.getPosition("ECP")).toEqual([0, 0, 0, 0]);
    // Cover at ask pays back the proceeds minus the spread and commission.
    expect(market.inspect().money).toBeCloseTo(1_000_000_000 - 2 * COMMISSION - 10 * 0.02, 6);
  });

  it("throws the SF8 L3 refusal for the whole order book when unavailable", () => {
    const market = createStockMarket(fixture({ orderBookAvailable: false }));
    expect(() => market.placeOrder("ECP", 10, 9, "LimitBuy", "Long")).toThrow(
      /Source-File 8 Level 3/,
    );
    expect(() => market.cancelOrder("ECP", 10, 9, "LimitBuy", "Long")).toThrow(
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

  it("clips an oversized order to getMaxShares and charges only the clipped quantity", () => {
    const market = createStockMarket(loadStockFixture("thin-liquidity"));
    expect(market.getMaxShares("ECP")).toBe(100);
    expect(market.getSymbols()).toEqual(["ECP"]);

    // The fixture asks 1000 shares; the market can supply 100.
    expect(market.buyStock("ECP", 1_000)).toBe(10);
    expect(market.getPosition("ECP")[0]).toBe(100);
    expect(market.inspect().money).toBe(100_000_000_000 - 100 * 10 - COMMISSION);
    // No capacity left: another order is refused, not silently over-filled.
    expect(market.buyStock("ECP", 1)).toBe(0);
    expect(market.getPosition("ECP")[0]).toBe(100);
  });

  it("reports purchase cost and sale gain with the commission and maxShares cap", () => {
    const market = createStockMarket(fixture());
    expect(market.getPurchaseCost("ECP", 10, "Long")).toBe(10 * 10.01 + COMMISSION);
    expect(market.getPurchaseCost("ECP", 10, "Short")).toBe(10 * 9.99 + COMMISSION);
    expect(market.getSaleGain("ECP", 10, "Long")).toBe(10 * 9.99 - COMMISSION);
    expect(market.getPurchaseCost("ECP", 0, "Long")).toBe(Number.POSITIVE_INFINITY);
    expect(market.getSaleGain("ECP", 0, "Long")).toBe(0);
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
    expect(capped.getPurchaseCost("ECP", 1_000, "Long")).toBe(100 * 10 + COMMISSION);
  });
});

describe("fake stock market: order book lifecycle", () => {
  const twoTicks: StockFixture = fixture({
    orderBookAvailable: true,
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
    expect(market.placeOrder("ECP", 10, 9.5, "LimitBuy", "Long")).toBe(true);
    expect(market.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 9.5, type: "LimitBuy", position: "Long" }],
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
    expect(market.placeOrder("ECP", 10, 10.01, "LimitBuy", "Long")).toBe(true);
    expect(market.getOrders()).toEqual({});
    expect(market.getPosition("ECP")[0]).toBe(10);
    expect(market.inspect().trades[0]).toMatchObject({ price: 10, executionPrice: 10.01 });
  });

  it("cancels an exact order match and refuses an unknown one", () => {
    const market = createStockMarket(twoTicks);
    expect(market.placeOrder("ECP", 10, 9.5, "LimitBuy", "Long")).toBe(true);
    expect(market.cancelOrder("ECP", 10, 9.5, "LimitBuy", "Long")).toBe(true);
    expect(market.getOrders()).toEqual({});
    expect(market.cancelOrder("ECP", 10, 9.5, "LimitBuy", "Long")).toBe(false);
    expect(market.getPosition("ECP")[0]).toBe(0);
    expect(market.inspect().trades).toEqual([]);
  });

  it("does not fill a long limit whose price is above the market", () => {
    const market = createStockMarket(twoTicks);
    expect(market.placeOrder("ECP", 10, 10.5, "LimitSell", "Long")).toBe(true);
    market.advance();
    // The long LimitSell needs price >= 10.5; at 7 it stays open.
    expect(market.getOrders()).toEqual({
      ECP: [{ shares: 10, price: 10.5, type: "LimitSell", position: "Long" }],
    });
    expect(market.inspect().trades).toEqual([]);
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
