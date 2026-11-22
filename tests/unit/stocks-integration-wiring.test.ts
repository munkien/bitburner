/**
 * S8: stock module wiring through the real orchestrator.
 *
 * These tests drive `runTick`/`createActionExecutor` — not a simulation-only
 * controller — and assert observable outcomes: a filled trade, a C3 log line,
 * an access purchase charged by the fake market, a durable tuning entry, and
 * the `/data/status.json` feed. A disabled module must make zero stock calls.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act.ts";
import {
  createLedger,
  LEDGER_PATH,
  STATUS_PATH,
} from "../../packages/suite/src/orchestrator/ledger.ts";
import { runTick } from "../../packages/suite/src/orchestrator/loop.ts";
import { decideStocks } from "../../packages/suite/src/stocks/strategy.ts";
import type {
  StockObservation,
  StocksLedger,
  StockQuote,
} from "../../packages/suite/src/stocks/types.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";
import type { StockFixture, StockTick } from "../../packages/suite/src/testing/stockMarket.ts";

const RESERVE = 1_000_000_000;
const START_BALANCE = 100_000_000_000;
const COMMISSION = 100_000;

function stockConfig(overrides: Partial<Config["stocks"]> = {}): Config {
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    augmentations: { ...base.augmentations, keepReserve: 0 },
    spending: { ...base.spending, reserve: RESERVE },
    stocks: { ...base.stocks, ...overrides },
  };
}

/**
 * An isolated world: one player, no servers and no factions. The phase decision
 * is therefore a harmless `idle`, so a stock test observes only the stock module
 * (a phase purchase could otherwise move the wallet mid-tick).
 */
function isolatedFake(stock: StockFixture, money: number = START_BALANCE): FakeNsHandle {
  const base = loadBn1Fixture("fresh");
  return createFakeNs({
    fixture: {
      ...base,
      servers: [],
      factions: [],
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money },
      stock: { ...stock, balance: money },
    },
    scriptRam: {},
  });
}

function fakeFor(name: string, money: number = START_BALANCE): FakeNsHandle {
  return isolatedFake(loadStockFixture(name), money);
}

function stockCalls(fake: FakeNsHandle): string[] {
  return fake.calls.map((call) => call.method).filter((method) => method.startsWith("stock."));
}

function tickConfig(config: Config, fake: FakeNsHandle) {
  return {
    ns: fake.ns,
    config,
    ledger: createLedger("run-stocks", 0),
    runId: "run-stocks",
    tick: 0,
    now: 1_000,
    executor: createActionExecutor(fake.ns, { config }),
  };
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

function observation(quotes: readonly StockQuote[]): StockObservation {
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
    quotes,
    positions: [],
    shortsDisabled: false,
    orderBookDisabled: true,
    openOrders: [],
  };
}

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

describe("stock module wiring", () => {
  it("buys on a full tick and logs the C3 order line", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const result = await runTick(tickConfig(config, fake));

    const entries = (result.decision.stocks?.actions ?? []).filter(
      (action) => action.kind === "enterLong",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "enterLong", symbol: "ECP", capFraction: 1 });

    const trade = fake.stock.inspect().trades.find((item) => item.side === "buy");
    expect(trade).toMatchObject({ symbol: "ECP", shares: 9_890_099_900 });

    // C3: symbol, side, shares, price, expected edge, applied cap, reserve.
    const logs = fake.inspect().logs;
    expect(
      logs.some((line) =>
        /stocks: enterLong symbol=ECP side=buy shares=\d+ price=10\.01 edge=[\d.-]+ cap=1 reserve=1000000000/.test(
          line,
        ),
      ),
    ).toBe(true);
    expect(result.ledger.stocks).toBeDefined();
    expect(fake.fs.read(LEDGER_PATH)).toContain('"stocks"');
  });

  it("executes the access ladder through act and logs the purchase", async () => {
    const fake = isolatedFake(
      { ...loadStockFixture("rally-one"), access: "none" },
      1_000_000_000_000,
    );
    const config = stockConfig();
    const result = await runTick(tickConfig(config, fake));

    expect(result.decision.access).toMatchObject({ tier: "wse", allowed: true });
    expect(stockCalls(fake)).toContain("stock.purchaseWseAccount");
    expect(fake.stock.inspect().access).toBe("wse");
    expect(fake.stock.inspect().money).toBe(1_000_000_000_000 - 200_000_000);
    expect(fake.inspect().logs.some((line) => /stocks: access tier=wse .*ok=true/.test(line))).toBe(
      true,
    );
    // The status feed reflects the tier bought during act, not the pre-act view.
    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      stocks?: { access?: string };
    };
    expect(status.stocks?.access).toBe("wse");
  });

  it("does not buy access when the net-worth multiple and reserve are not met", async () => {
    // 5 x the $200m WSE cost is $1b; this balance is a dollar short.
    const fake = isolatedFake({ ...loadStockFixture("rally-one"), access: "none" }, 999_999_999);
    const config = stockConfig();
    const result = await runTick(tickConfig(config, fake));

    expect(result.decision.access).toMatchObject({ tier: "wse", allowed: false });
    expect(stockCalls(fake).filter((method) => method.startsWith("stock.purchase"))).toEqual([]);
    expect(fake.stock.inspect().access).toBe("none");
    expect(fake.inspect().logs.some((line) => /stocks: access tier=/.test(line))).toBe(false);
  });

  it("makes zero stock calls when stocks are disabled", async () => {
    const fake = fakeFor("rally-five");
    const config = stockConfig({ enabled: false });
    const result = await runTick(tickConfig(config, fake));

    expect(stockCalls(fake)).toEqual([]);
    expect(result.decision.stocks).toBeUndefined();
    expect(result.decision.access).toBeUndefined();
    expect(result.ledger.stocks).toBeUndefined();
    expect(result.status.stocks).toBeUndefined();
  });

  it("feeds a successful exit into durable tuning and logs the change", async () => {
    const fixture: StockFixture = {
      name: "tuning-exit",
      description: "one winning forecast-reversal exit",
      access: "4s",
      balance: START_BALANCE,
      reserve: RESERVE,
      shortsAvailable: false,
      orderBookAvailable: false,
      positions: {
        ECP: { longShares: 1_000_000_000, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
      },
      symbols: {
        ECP: { ticks: [tick({ price: 12, ask: 12.01, bid: 11.99, forecast: 0.2 })] },
      },
    };
    const fake = isolatedFake(fixture);
    const config = stockConfig();
    const result = await runTick(tickConfig(config, fake));

    const tuning = result.ledger.stocks?.tuning.ECP;
    expect(tuning).toBeDefined();
    expect(tuning?.samples).toBe(1);
    // realizedEdge = (12 - 10) / 10 = 0.2; EWMA = 0.2 * 0.2 = 0.04.
    expect(tuning?.edge).toBeCloseTo(0.04, 10);
    // |0.04| < 0.10, so the gate rises by 5% of its 0.20 range: 0.10 -> 0.11.
    expect(tuning?.threshold).toBeCloseTo(0.11, 10);
    expect(
      fake
        .inspect()
        .logs.some((line) => /stocks: tuning symbol=ECP .*threshold=0\.1->0\.11/.test(line)),
    ).toBe(true);
  });

  it("uses the per-symbol tuned minFraction in capFraction", () => {
    const ledger: StocksLedger = {
      tuning: {
        ECP: {
          edge: 0.1,
          threshold: 0.1,
          minFraction: 0.3,
          samples: 4,
          updatedAt: 1_000,
        },
      },
    };
    const quotes = ["ECP", "MGCP", "FSL", "JGN", "STC"].map((symbol) =>
      quote({ symbol, forecast: 0.8 }),
    );
    const decision = decideStocks(observation(quotes), stockConfig(), ledger);
    const entries = decision.actions.filter(
      (action): action is Extract<typeof action, { kind: "enterLong" | "enterShort" }> =>
        action.kind === "enterLong" || action.kind === "enterShort",
    );

    const ecp = entries.find((action) => action.symbol === "ECP");
    const other = entries.find((action) => action.symbol === "MGCP");
    expect(ecp?.capFraction).toBeCloseTo(0.3, 10);
    expect(other?.capFraction).toBeCloseTo(0.2, 10);
    expect(ecp?.shares ?? 0).toBeGreaterThan(other?.shares ?? 0);
  });

  it("writes a stocks status block that matches the ledger", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const result = await runTick(tickConfig(config, fake));

    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      stocks: {
        access: string;
        openPositions: number;
        totalPnl: number;
        halted: boolean;
        shortsDisabled: boolean;
        orderBookDisabled: boolean;
        tuning: Record<string, { edge: number; threshold: number }>;
      };
    };
    expect(status.stocks).toMatchObject({
      access: "4s",
      openPositions: 1,
      halted: false,
      shortsDisabled: false,
      tuning: {},
    });
    // This fixture has no order book, so the first limit attempt disables it
    // durably; the status block must report the ledger's flag, not the default.
    expect(status.stocks.orderBookDisabled).toBe(
      result.ledger.stocks?.orderBookDisabled !== undefined,
    );
    expect(status.stocks.totalPnl).toBe(result.ledger.stocks?.portfolio?.realizedPnl ?? 0);
    expect(status.stocks.tuning).toEqual(result.ledger.stocks?.tuning ?? {});
  });
});
