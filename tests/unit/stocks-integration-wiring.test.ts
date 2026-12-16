/**
 * Stocks worker wiring.
 *
 * The stocks worker owns `/data/stocks.json` (state + status slice) and every
 * `ns.stock` call; the orchestrator only launches it and merges its status
 * slice into `/data/status.json`. These tests drive the worker cycle/loop and
 * assert observable outcomes: filled trades, C3 log lines, the access ladder,
 * durable tuning on disk, cadence gating, the status feed and live-wallet
 * rechecks.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load.ts";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act.ts";
import {
  createLedger,
  LEDGER_PATH,
  STATUS_PATH,
} from "../../packages/suite/src/orchestrator/ledger.ts";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop.ts";
import type { Decision } from "../../packages/suite/src/orchestrator/types.ts";
import { executeStocks } from "../../packages/suite/src/stocks/execute.ts";
import { observeStocks } from "../../packages/suite/src/stocks/observe.ts";
import { runStocksCycle } from "../../packages/suite/src/stocks/run.ts";
import { loadStocksFile } from "../../packages/suite/src/stocks/state.ts";
import { decideStocks } from "../../packages/suite/src/stocks/strategy.ts";
import type {
  StockDecision,
  StocksLedger,
  StockQuote,
} from "../../packages/suite/src/stocks/types.ts";
import { runStocksWorker } from "../../packages/suite/src/stocks/worker.ts";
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
    hacknet: { ...base.hacknet, enabled: false },
  };
}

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

function observation(quotes: readonly StockQuote[]) {
  return {
    now: 1_000,
    access: "4s" as const,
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

function withConfigFile(fake: FakeNsHandle, config: Config): void {
  fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
}

function stockCalls(fake: FakeNsHandle): string[] {
  return fake.calls.map((call) => call.method).filter((method) => method.startsWith("stock."));
}

function fundedSf4Fake(stock: StockFixture, money: number, faction = "NiteSec"): FakeNsHandle {
  const base = loadBn1Fixture("sf4");
  const fake = createFakeNs({
    fixture: {
      ...base,
      servers: [],
      factions: base.factions,
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money },
      stock: { ...stock, balance: money },
    },
    scriptRam: {},
  });
  fake.mutate.setFaction(faction, { member: true, rep: 1_000_000 });
  return fake;
}

function baseDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    phase: "money",
    target: null,
    nextGoal: "test",
    reason: "test",
    actions: [],
    warnings: [],
    thresholds: {},
    parked: false,
    ...overrides,
  };
}

describe("stock worker wiring", () => {
  it("buys on a full cycle and logs the C3 order line", () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    const entries = (result.decision?.actions ?? []).filter(
      (action) => action.kind === "enterLong",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "enterLong", symbol: "ECP", capFraction: 1 });

    const trade = fake.stock.inspect().trades.find((item) => item.side === "buy");
    expect(trade).toMatchObject({ symbol: "ECP", shares: 9_890_099_900 });

    const logs = fake.inspect().logs;
    expect(
      logs.some((line) =>
        /stocks: enterLong symbol=ECP side=buy shares=\d+ price=10\.01 edge=[\d.-]+ cap=1 reserve=1000000000/.test(
          line,
        ),
      ),
    ).toBe(true);
    expect(result.state.tuning).toEqual({});
  });

  it("executes the access ladder and logs the purchase", () => {
    const fake = isolatedFake(
      { ...loadStockFixture("rally-one"), access: "none" },
      1_000_000_000_000,
    );
    const config = stockConfig();
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    expect(result.accessPlan).toMatchObject({ tier: "wse", allowed: true });
    expect(result.access).toMatchObject({ purchased: true, tier: "wse" });
    expect(stockCalls(fake)).toContain("stock.purchaseWseAccount");
    expect(fake.stock.inspect().access).toBe("wse");
    expect(fake.stock.inspect().money).toBe(1_000_000_000_000 - 200_000_000);
    expect(fake.inspect().logs.some((line) => /stocks: access tier=wse .*ok=true/.test(line))).toBe(
      true,
    );
    expect(result.status?.access).toBe("wse");
  });

  it("does not buy access when the net-worth multiple and reserve are not met", () => {
    const fake = isolatedFake({ ...loadStockFixture("rally-one"), access: "none" }, 999_999_999);
    const config = stockConfig();
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    expect(result.accessPlan).toMatchObject({ tier: "wse", allowed: false });
    expect(stockCalls(fake).filter((method) => method.startsWith("stock.purchase"))).toEqual([]);
    expect(fake.stock.inspect().access).toBe("none");
    expect(fake.inspect().logs.some((line) => /stocks: access tier=/.test(line))).toBe(false);
  });

  it("makes zero stock calls when stocks are disabled", async () => {
    const fake = fakeFor("rally-five");
    const config = stockConfig({ enabled: false });
    withConfigFile(fake, config);
    const result = await runStocksWorker(fake.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });

    expect(result.exit).toBe("disabled");
    expect(stockCalls(fake)).toEqual([]);
    expect(fake.fs.exists(STATUS_PATH)).toBe(false);
    expect(loadStocksFile(fake.ns).status).toBeUndefined();
  });

  it("feeds a successful exit into durable tuning and logs the change", () => {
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
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    const tuning = result.state.tuning.ECP;
    expect(tuning).toBeDefined();
    expect(tuning?.samples).toBe(1);
    expect(tuning?.edge).toBeCloseTo(0.04, 10);
    expect(tuning?.threshold).toBeCloseTo(0.11, 10);
    expect(
      fake
        .inspect()
        .logs.some((line) => /stocks: tuning symbol=ECP .*threshold=0\.1->0\.11/.test(line)),
    ).toBe(true);
  });

  it("uses in-bounds per-symbol tuned minFraction in capFraction", () => {
    const base = stockConfig();
    const config: Config = {
      ...base,
      stocks: {
        ...base.stocks,
        tuning: { ...base.stocks.tuning, minFractionCeiling: 0.3 },
      },
    };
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
    const decision = decideStocks(observation(quotes), config, ledger);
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

  it("uses an in-bounds tuned minFraction of 0.10 on a wide viable set", () => {
    const ledger: StocksLedger = {
      tuning: {
        ECP: {
          edge: 0.2,
          threshold: 0.1,
          minFraction: 0.1,
          samples: 2,
          updatedAt: 1_000,
        },
      },
    };
    const symbols = [
      "ECP",
      "MGCP",
      "FSL",
      "JGN",
      "STC",
      "AERO",
      "NOVA",
      "BLUE",
      "RED",
      "GOLD",
      "IRON",
    ];
    const quotes = symbols.map((symbol) => quote({ symbol, forecast: 0.8 }));
    const decision = decideStocks(observation(quotes), stockConfig(), ledger);
    const entries = decision.actions.filter(
      (action): action is Extract<typeof action, { kind: "enterLong" | "enterShort" }> =>
        action.kind === "enterLong" || action.kind === "enterShort",
    );
    const ecp = entries.find((action) => action.symbol === "ECP");
    const other = entries.find((action) => action.symbol === "MGCP");
    expect(ecp?.capFraction).toBeCloseTo(0.1, 10);
    expect(other?.capFraction).toBeCloseTo(1 / 11, 10);
    expect(ecp?.shares ?? 0).toBeGreaterThan(other?.shares ?? 0);
  });

  it("clamps persisted out-of-bounds tuning to the configured bounds", () => {
    const ledger: StocksLedger = {
      tuning: {
        ECP: {
          edge: 0.1,
          threshold: 0.9,
          minFraction: 0.3,
          samples: 4,
          updatedAt: 1_000,
        },
      },
    };
    const config = stockConfig();
    const quotes = ["ECP", "MGCP", "FSL", "JGN", "STC"].map((symbol) =>
      quote({ symbol, forecast: 0.8 }),
    );
    const decision = decideStocks(observation(quotes), config, ledger);
    const entries = decision.actions.filter(
      (action): action is Extract<typeof action, { kind: "enterLong" | "enterShort" }> =>
        action.kind === "enterLong" || action.kind === "enterShort",
    );

    expect(entries.length).toBeGreaterThan(0);
    const ecp = entries.find((action) => action.symbol === "ECP");
    const other = entries.find((action) => action.symbol === "MGCP");
    expect(ecp?.capFraction).toBeCloseTo(0.2, 10);
    expect(other?.capFraction).toBeCloseTo(0.2, 10);
  });

  it("writes a status slice that matches the durable state and merges into status.json", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    withConfigFile(fake, config);
    const workerResult = await runStocksWorker(fake.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });

    const state = loadStocksFile(fake.ns);
    expect(state.status).toMatchObject({
      access: "4s",
      openPositions: 1,
      halted: false,
      shortsDisabled: false,
      tuning: {},
    });
    expect(state.status?.orderBookDisabled).toBe(state.state.orderBookDisabled !== undefined);
    expect(state.status?.totalPnl).toBe(state.state.portfolio?.realizedPnl ?? 0);
    expect(state.status?.tuning).toEqual(state.state.tuning);
    expect(workerResult.state).toEqual(state.state);

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "merge-status",
      now: () => 2_000,
      maxTicks: 1,
    });
    const status = JSON.parse(fake.fs.read(STATUS_PATH)) as {
      stocks?: Record<string, unknown>;
    };
    expect(status.stocks).toEqual(state.status);
    // Merging into status.json never overwrites the module-owned file, and the
    // orchestrator ledger no longer carries stock state.
    expect(loadStocksFile(fake.ns)).toEqual(state);
    const ledger = JSON.parse(fake.fs.read(LEDGER_PATH)) as Record<string, unknown>;
    expect(ledger).not.toHaveProperty("stocks");
  });

  it("acts the access ladder only once per stock update", async () => {
    const fake = isolatedFake(
      { ...loadStockFixture("rally-one"), access: "none" },
      1_000_000_000_000,
    );
    const config = stockConfig();
    withConfigFile(fake, config);
    let now = 1_000;
    await runStocksWorker(fake.ns, {
      maxCycles: 7,
      now: () => now,
      sleep: async () => {
        now += 1_000;
      },
    });

    expect(fake.stock.inspect().access).toBe("tix");
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseWseAccount")).toHaveLength(
      1,
    );
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseTixApi")).toHaveLength(1);
    expect(
      stockCalls(fake).filter((method) => method === "stock.purchase4SMarketDataTixApi"),
    ).toEqual([]);
  });

  it("honours actEveryStockUpdates = 2", () => {
    const fake = isolatedFake(
      { ...loadStockFixture("rally-one"), access: "none" },
      1_000_000_000_000,
    );
    const config = stockConfig({ actEveryStockUpdates: 2 });
    let state: StocksLedger = { tuning: {} };
    let lastActionAt: number | undefined;
    let reason: string | undefined;
    for (const [index, now] of [1_000, 7_000, 12_999, 13_000].entries()) {
      const result = runStocksCycle(fake.ns, config, now, {
        state,
        cycle: index,
        ...(lastActionAt === undefined ? {} : { lastActionAt }),
        ...(reason === undefined ? {} : { reason }),
      });
      state = result.state;
      lastActionAt = result.actionAt ?? lastActionAt;
      reason = result.reason;
    }

    // 6 s is one update but the config asks for two: WSE at t0, no TIX at 7 s.
    expect(fake.stock.inspect().access).toBe("tix");
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseTixApi")).toHaveLength(1);
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseWseAccount")).toHaveLength(
      1,
    );
  });

  it("places one entry action set per stock update", () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    let state: StocksLedger = { tuning: {} };
    let lastActionAt: number | undefined;
    let reason: string | undefined;
    let lastDecision: StockDecision | undefined;
    for (const [index, now] of [1_000, 2_000, 3_000, 7_000].entries()) {
      const result = runStocksCycle(fake.ns, config, now, {
        state,
        cycle: index,
        ...(lastActionAt === undefined ? {} : { lastActionAt }),
        ...(reason === undefined ? {} : { reason }),
      });
      state = result.state;
      lastActionAt = result.actionAt ?? lastActionAt;
      reason = result.reason;
      lastDecision = result.decision;
    }

    expect(fake.stock.inspect().trades).toHaveLength(1);
    expect(fake.stock.inspect().trades[0]).toMatchObject({ symbol: "ECP", side: "buy" });
    expect(lastDecision).toBeDefined();
    expect(
      (lastDecision?.actions ?? []).filter(
        (action) => action.kind === "enterLong" || action.kind === "enterShort",
      ),
    ).toEqual([]);
  });

  it("writes the status slice only on statusEveryTicks multiples", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig({ statusEveryTicks: 2 });
    withConfigFile(fake, config);
    const seen: (string | undefined)[] = [];
    await runStocksWorker(fake.ns, {
      maxCycles: 5,
      now: () => 1_000,
      sleep: async () => {
        seen.push(loadStocksFile(fake.ns).status?.access);
      },
    });

    expect(seen).toEqual(["4s", undefined, "4s", undefined]);
  });

  it("reports the crash exit and portfolio halt in the status feed", () => {
    const fake = fakeFor("crash", 5_000_000_000);
    const config = stockConfig();
    const first = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });
    expect(first.status).toMatchObject({ openPositions: 1, halted: false, totalPnl: 0 });

    fake.stock.advance(1);
    const second = runStocksCycle(fake.ns, config, 7_000, {
      state: first.state,
      cycle: 1,
      ...(first.actionAt === undefined ? {} : { lastActionAt: first.actionAt }),
      ...(first.reason === undefined ? {} : { reason: first.reason }),
    });

    const exit = fake.stock.inspect().trades.find((trade) => trade.side === "sell");
    expect(exit).toMatchObject({ symbol: "ECP", shares: 1_000_000_000, price: 7 });
    expect(second.state.portfolio?.realizedPnl).toBe(-3_000_000_000);
    expect(second.state.portfolio?.haltedAt).not.toBeNull();
    expect(second.status).toMatchObject({
      openPositions: 0,
      halted: true,
      totalPnl: -3_000_000_000,
    });
  });

  it("reports totalPnl as realized plus marked unrealized P&L", () => {
    const fixture: StockFixture = {
      name: "realized-plus-unrealized",
      description: "one closed winner and one open winner",
      access: "4s",
      balance: START_BALANCE,
      reserve: RESERVE,
      shortsAvailable: false,
      orderBookAvailable: false,
      positions: {
        ECP: { longShares: 1_000_000_000, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
        MGCP: { longShares: 1_000_000_000, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
      },
      symbols: {
        ECP: { ticks: [tick({ price: 12, ask: 12.01, bid: 11.99, forecast: 0.2 })] },
        MGCP: { ticks: [tick({ price: 11, ask: 11.01, bid: 10.99, forecast: 0.8 })] },
      },
    };
    const fake = isolatedFake(fixture);
    const config = stockConfig();
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    expect(result.status).toMatchObject({ openPositions: 1, halted: false });
    expect(result.state.portfolio?.realizedPnl).toBe(2_000_000_000);
    expect(result.status?.totalPnl).toBe(3_000_000_000);
  });

  it("reports tuning and durable fallback flags in the status feed", () => {
    const fixture: StockFixture = {
      name: "tuning-status",
      description: "one winning exit with both fallback flags already durable",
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
    const state: StocksLedger = {
      tuning: {},
      shortsDisabled: { reason: "SF8 L2 required", at: 10 },
      orderBookDisabled: { reason: "SF8 L3 required", at: 11 },
    };
    const result = runStocksCycle(fake.ns, config, 1_000, { state, cycle: 0 });

    expect(result.status?.shortsDisabled).toBe(true);
    expect(result.status?.orderBookDisabled).toBe(true);
    expect(result.status?.tuning.ECP).toBeDefined();
    expect(result.status?.tuning.ECP?.edge).toBeCloseTo(0.04, 10);
    expect(result.status?.tuning.ECP?.threshold).toBeGreaterThan(0);
  });

  it("persists the tuned map in /data/stocks.json", async () => {
    const fixture: StockFixture = {
      name: "tuning-file",
      description: "one winning exit; the durable tuning map must survive on disk",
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
    withConfigFile(fake, config);
    const result = await runStocksWorker(fake.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });

    const onDisk = loadStocksFile(fake.ns);
    expect(onDisk.state.tuning.ECP).toBeDefined();
    expect(onDisk.state.tuning.ECP?.samples).toBe(1);
    expect(onDisk.state.tuning.ECP?.edge).toBeCloseTo(0.04, 10);
    expect(onDisk.state.tuning.ECP?.threshold).toBeCloseTo(0.11, 10);
    expect(result.state.tuning.ECP).toEqual(onDisk.state.tuning.ECP);
  });

  it("leaves tuning unchanged when an exit is refused", () => {
    const fixture: StockFixture = {
      name: "refused-exit",
      description: "forecast reversal whose market sell is refused",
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
    const input: StocksLedger = {
      tuning: {
        ECP: { edge: 0.01, threshold: 0.1, minFraction: 0.02, samples: 3, updatedAt: 500 },
      },
    };
    const obs = observeStocks(fake.ns);
    const decision = decideStocks(obs, config, input);
    expect(decision.actions.some((action) => action.kind === "exitLong")).toBe(true);

    const refusing = { ...fake.stock, sellStock: () => 0 };
    const execution = executeStocks(
      decision,
      { stock: refusing, getPlayer: () => fake.ns.getPlayer() },
      config,
      input,
      { now: 1_000 },
    );

    expect(execution.executed.find((action) => action.action === "exitLong")?.ok).toBe(false);
    expect(execution.ledger.tuning).toEqual(input.tuning);
    expect(execution.logs.some((line) => line.includes("stocks: tuning"))).toBe(false);
  });

  it("migrates legacy ledger stocks once and then strips the legacy ledger block", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    withConfigFile(fake, config);
    const legacy = {
      ...createLedger("legacy", 0),
      stocks: {
        shortsDisabled: { reason: "SF8 L2 required (legacy)", at: 5 },
        tuning: {},
      },
    };
    fake.fs.seed(LEDGER_PATH, JSON.stringify(legacy, null, 2));

    await runStocksWorker(fake.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });
    expect(loadStocksFile(fake.ns).state.shortsDisabled).toEqual({
      reason: "SF8 L2 required (legacy)",
      at: 5,
    });

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "after-migration",
      now: () => 2_000,
      maxTicks: 1,
    });
    const ledger = JSON.parse(fake.fs.read(LEDGER_PATH)) as Record<string, unknown>;
    expect(ledger).not.toHaveProperty("stocks");

    // Losing the worker file must not resurrect state from the old ledger copy.
    fake.fs.forget("/data/stocks.json");
    expect(loadStocksFile(fake.ns).state.shortsDisabled).toBeUndefined();
  });

  it("normalizes a partial stock state instead of dereferencing undefined", () => {
    const partial = {
      shortsDisabled: { reason: "SF8 L2 required", at: 10 },
    } as unknown as StocksLedger;
    const config = stockConfig();
    const quotes = [quote({ forecast: 0.8 })];
    const decision = decideStocks(observation(quotes), config, partial);
    expect(decision.tuning).toEqual({});
    expect(
      decision.actions.some((action) => action.kind === "enterLong" && action.symbol === "ECP"),
    ).toBe(true);

    const fake = fakeFor("rally-one");
    const result = runStocksCycle(fake.ns, config, 1_000, { state: partial, cycle: 0 });
    expect(result.status?.tuning).toEqual({});
    expect(result.status?.shortsDisabled).toBe(true);
  });
});

// Keep the phase-purchase race assertion on the live wallet at execution time.
describe("stock worker shared-wallet guard", () => {
  it("rechecks live money at execution after a concurrent phase purchase", async () => {
    const fake = fundedSf4Fake(loadStockFixture("rally-one"), START_BALANCE);
    const config = stockConfig();
    const obs = observeStocks(fake.ns, { now: 1_000 });
    const decision = decideStocks(obs, config, { tuning: {} });
    expect(decision.actions.some((action) => action.kind === "enterLong")).toBe(true);

    // A phase purchase runs between the stock decision and its execution and
    // drains the wallet to below the reserve.
    const now = 1_000;
    const purchaseDecision = baseDecision({
      actions: [
        {
          type: "purchaseAugmentation",
          faction: "NiteSec",
          name: "Neural-Retention Enhancement",
          price: 250_000_000,
          reason: "concurrent phase purchase",
        },
      ],
    });
    const purchase = await createActionExecutor(fake.ns, { config }).execute(purchaseDecision, {
      observation: {
        ...obs,
        player: fake.ns.getPlayer(),
        installedAugmentations: [],
        ownedAugmentations: [],
        factions: [
          {
            name: "NiteSec",
            rep: 1_000_000,
            favor: 0,
            augmentations: ["Neural-Retention Enhancement"],
            isMember: true,
          },
        ],
        augmentations: [
          {
            name: "Neural-Retention Enhancement",
            price: 250_000_000,
            repRequirement: 0,
            prerequisites: [],
            factions: ["NiteSec"],
          },
        ],
      } as never,
      ledger: createLedger("run-stocks", 0),
      now,
    });
    expect(purchase.results[0]).toMatchObject({ action: "purchaseAugmentation", ok: true });
    // Raise the reserve back to the configured level and execute the stale
    // stock decision: execution must re-read live money and refuse the entry.
    fake.mutate.setMoney(RESERVE - 1);
    const execution = executeStocks(decision, fake.ns, config, { tuning: {} }, { now });
    const entry = execution.executed.find((action) => action.action === "enterLong");
    expect(entry?.ok).toBe(false);
    expect(fake.peek.money()).toBeGreaterThanOrEqual(0);
    expect(fake.stock.inspect().trades).toEqual([]);
  });
});
