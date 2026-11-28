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
import { observe } from "../../packages/suite/src/orchestrator/observe.ts";
import { runTick, runOrchestrator } from "../../packages/suite/src/orchestrator/loop.ts";
import type { Decision, Ledger } from "../../packages/suite/src/orchestrator/types.ts";
import { nextAccessPurchase } from "../../packages/suite/src/stocks/access.ts";
import { executeStocks } from "../../packages/suite/src/stocks/execute.ts";
import { observeStocks } from "../../packages/suite/src/stocks/observe.ts";
import { decideStocks } from "../../packages/suite/src/stocks/strategy.ts";
import type {
  StockObservation,
  StockPort,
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
    // The always-on Hacknet module shares the wallet; keep the world stock-only.
    hacknet: { ...base.hacknet, enabled: false },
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

/**
 * Drive several real ticks with an explicit clock, threading the loop-local
 * stock action timestamp exactly as `runOrchestrator` does. This is the same
 * `runTick` path the game runs; only the clock is supplied by the test.
 */
async function runSequence(
  fake: FakeNsHandle,
  config: Config,
  nows: readonly number[],
  initialLedger: Ledger = createLedger("run-stocks", 0),
): Promise<{
  readonly results: readonly Awaited<ReturnType<typeof runTick>>[];
  readonly ledger: Ledger;
  readonly lastStockActionAt: number | undefined;
}> {
  const executor = createActionExecutor(fake.ns, { config });
  const results: Awaited<ReturnType<typeof runTick>>[] = [];
  let ledger = initialLedger;
  let lastStockActionAt: number | undefined;
  for (const [index, now] of nows.entries()) {
    const result = await runTick({
      ns: fake.ns,
      config,
      ledger,
      runId: "run-stocks",
      tick: index,
      now,
      executor,
      ...(lastStockActionAt === undefined ? {} : { lastStockActionAt }),
    });
    ledger = result.ledger;
    lastStockActionAt = result.stockActionAt ?? lastStockActionAt;
    results.push(result);
  }
  return { results, ledger, lastStockActionAt };
}

function statusFrom(fake: FakeNsHandle): {
  stocks?: {
    access: string;
    openPositions: number;
    totalPnl: number;
    halted: boolean;
    shortsDisabled: boolean;
    orderBookDisabled: boolean;
    tuning: Record<string, { edge: number; threshold: number }>;
  };
} {
  return JSON.parse(fake.fs.read(STATUS_PATH)) as ReturnType<typeof statusFrom>;
}

/**
 * A Source-File-4 world with a funded wallet and a member faction, so a phase
 * augmentation purchase can be attempted in the same tick as stock spending.
 */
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

  it("uses an in-bounds per-symbol tuned minFraction in capFraction", () => {
    // The tuning ceiling is configured to 0.30, so a persisted 0.30 is inside
    // the configured bounds (not a value the production config would reject).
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
    // Eleven viable symbols have an equal weight of 1/11 ≈ 0.0909. A tuned
    // minFraction of 0.10 is inside the default bounds and must lift only ECP's
    // cap to 0.10; an untuned symbol keeps the equal weight.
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
    // Default bounds: threshold 0.05..0.25, minFraction floor 0.01 / ceiling
    // 0.10. A corrupt/older ledger stores 0.90 / 0.30; both must be clamped,
    // not trusted, or the stale minFraction would widen the per-symbol cap.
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

    // If the 0.90 threshold leaked through, the 0.30 edge would be below the
    // gate and there would be no entries at all.
    expect(entries.length).toBeGreaterThan(0);
    const ecp = entries.find((action) => action.symbol === "ECP");
    const other = entries.find((action) => action.symbol === "MGCP");
    // minFraction clamps to the 0.10 ceiling; with five viable symbols the
    // equal-weight 0.2 still wins, so the cap is 0.2 for every symbol.
    expect(ecp?.capFraction).toBeCloseTo(0.2, 10);
    expect(other?.capFraction).toBeCloseTo(0.2, 10);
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

  it("refreshes the tick's spend state after a stock entry buys the phase purchase out", async () => {
    // Rally-one spends 9,890,099,900 shares at $10.01 + commission, leaving
    // $1,000,000,001. A 250m augmentation evaluated against the pre-tick $100b
    // would pass and drop the wallet below the $1b reserve.
    const fake = fundedSf4Fake(loadStockFixture("rally-one"), START_BALANCE);
    const config = stockConfig();
    const observation = observe(fake.ns, { stocks: { enabled: true } });
    const stocks = decideStocks(observation.stocks as StockObservation, config, { tuning: {} });
    const decision = baseDecision({
      stocks,
      actions: [
        {
          type: "purchaseAugmentation",
          faction: "NiteSec",
          name: "Neural-Retention Enhancement",
          price: 250_000_000,
          reason: "same-tick phase purchase",
        },
      ],
    });
    const execution = await createActionExecutor(fake.ns, { config }).execute(decision, {
      observation,
      ledger: createLedger("run-stocks", 0),
      now: 1_000,
    });

    const entry = execution.stocks?.executed.find((action) => action.action === "enterLong");
    expect(entry?.ok).toBe(true);
    const augmentation = execution.results.find((item) => item.action === "purchaseAugmentation");
    expect(augmentation?.ok).toBe(false);
    expect(augmentation?.detail).toContain("below reserve");
    expect(fake.stock.inspect().money).toBeGreaterThanOrEqual(RESERVE);
    expect(fake.inspect().purchasedAugmentations).toEqual([]);
  });

  it("refreshes the tick's spend state after an access purchase", async () => {
    // $1b wallet, $600m reserve: WSE costs $200m, leaving $800m. A $250m
    // augmentation would leave $550m, below the reserve, so it must be refused
    // against the post-access balance rather than the stale $1b.
    const reserve = 600_000_000;
    const stock = {
      ...loadStockFixture("rally-one"),
      access: "none" as const,
      balance: 1_000_000_000,
    };
    const fake = fundedSf4Fake(stock, 1_000_000_000);
    const base = stockConfig();
    const config: Config = {
      ...base,
      spending: { ...base.spending, reserve },
      stocks: {
        ...base.stocks,
        access: { ...base.stocks.access, netWorthMultiple: 5, spendCap: 50_000_000_000 },
      },
    };
    const observation = observe(fake.ns, { stocks: { enabled: true } });
    const access = nextAccessPurchase(observation.stocks as StockObservation, config, {
      tuning: {},
    });
    expect(access).toMatchObject({ tier: "wse", allowed: true });
    const decision = baseDecision({
      access,
      actions: [
        {
          type: "purchaseAugmentation",
          faction: "NiteSec",
          name: "Neural-Retention Enhancement",
          price: 250_000_000,
          reason: "same-tick phase purchase",
        },
      ],
    });
    const execution = await createActionExecutor(fake.ns, { config }).execute(decision, {
      observation,
      ledger: createLedger("run-stocks", 0),
      now: 1_000,
    });

    expect(fake.stock.inspect().access).toBe("wse");
    expect(fake.stock.inspect().money).toBe(800_000_000);
    const augmentation = execution.results.find((item) => item.action === "purchaseAugmentation");
    expect(augmentation?.ok).toBe(false);
    expect(augmentation?.detail).toContain("below reserve");
    expect(fake.stock.inspect().money).toBeGreaterThanOrEqual(reserve);
  });

  it("acts the access ladder only once per stock update", async () => {
    // Three 1 s orchestrator ticks inside one 6 s stock update. The balance
    // affords every tier, so an ungated ladder would buy WSE, TIX and 4S here.
    const fake = isolatedFake(
      { ...loadStockFixture("rally-one"), access: "none" },
      1_000_000_000_000,
    );
    const config = stockConfig();
    const { results } = await runSequence(fake, config, [1_000, 2_000, 3_000, 4_000, 7_000]);

    expect(fake.stock.inspect().access).toBe("tix");
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseWseAccount")).toHaveLength(
      1,
    );
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseTixApi")).toHaveLength(1);
    expect(
      stockCalls(fake).filter((method) => method === "stock.purchase4SMarketDataTixApi"),
    ).toEqual([]);
    // Ticks 1-3 are inside the first update: no access plan, no action set.
    for (const index of [1, 2, 3]) {
      expect(results[index]?.decision.access).toBeUndefined();
      expect(results[index]?.decision.stocks).toBeUndefined();
      expect(results[index]?.stockActionAt).toBeUndefined();
    }
    // The next update at +6 s acts again and buys TIX.
    expect(results[4]?.stockActionAt).toBe(7_000);
  });

  it("honours actEveryStockUpdates = 2", async () => {
    const fake = isolatedFake(
      { ...loadStockFixture("rally-one"), access: "none" },
      1_000_000_000_000,
    );
    const config = stockConfig({ actEveryStockUpdates: 2 });
    await runSequence(fake, config, [1_000, 7_000, 12_999, 13_000]);

    // 6 s is one update but the config asks for two: WSE at t0, no TIX at 7 s.
    expect(fake.stock.inspect().access).toBe("tix");
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseTixApi")).toHaveLength(1);
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseWseAccount")).toHaveLength(
      1,
    );
  });

  it("places one entry action set per stock update", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const { results } = await runSequence(fake, config, [1_000, 2_000, 3_000, 7_000]);

    expect(fake.stock.inspect().trades).toHaveLength(1);
    expect(fake.stock.inspect().trades[0]).toMatchObject({ symbol: "ECP", side: "buy" });
    expect(results[1]?.decision.stocks).toBeUndefined();
    expect(results[2]?.decision.stocks).toBeUndefined();
    // The next stock update evaluates again, but the position has consumed the
    // allocatable capital, so it opens nothing new.
    expect(results[3]?.decision.stocks).toBeDefined();
    expect(
      (results[3]?.decision.stocks?.actions ?? []).filter(
        (action) => action.kind === "enterLong" || action.kind === "enterShort",
      ),
    ).toEqual([]);
    expect(fake.stock.inspect().trades).toHaveLength(1);
  });

  it("gates the stock block through runOrchestrator's loop-local cadence", async () => {
    const fake = isolatedFake(
      { ...loadStockFixture("rally-one"), access: "none" },
      1_000_000_000_000,
    );
    const config = stockConfig();
    let nowMs = 1_000;
    const run = await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "run-loop-cadence",
      maxTicks: 3,
      now: () => nowMs,
      tickDelayMs: 1_000,
      sleep: async (ms) => {
        nowMs += ms;
      },
    });

    expect(run.ticks).toBe(3);
    // Three 1 s ticks: only the first is a stock update, so only WSE is bought.
    expect(fake.stock.inspect().access).toBe("wse");
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseWseAccount")).toHaveLength(
      1,
    );
    expect(stockCalls(fake).filter((method) => method === "stock.purchaseTixApi")).toEqual([]);
  });

  it("writes the status feed only on statusEveryTicks multiples", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig({ statusEveryTicks: 2 });
    const executor = createActionExecutor(fake.ns, { config });
    let ledger = createLedger("run-stocks", 0);
    let lastStockActionAt: number | undefined;
    for (let index = 0; index < 4; index += 1) {
      const result = await runTick({
        ns: fake.ns,
        config,
        ledger,
        runId: "run-stocks",
        tick: index,
        now: 1_000 + index * 1_000,
        executor,
        ...(lastStockActionAt === undefined ? {} : { lastStockActionAt }),
      });
      ledger = result.ledger;
      lastStockActionAt = result.stockActionAt ?? lastStockActionAt;
      const status = statusFrom(fake);
      if (index % 2 === 0) {
        expect(status.stocks).toBeDefined();
        expect(status.stocks?.access).toBe("4s");
      } else {
        expect(status.stocks).toBeUndefined();
      }
    }
  });

  it("reports the crash exit and portfolio halt in the status feed", async () => {
    const fake = fakeFor("crash", 5_000_000_000);
    const config = stockConfig();
    const executor = createActionExecutor(fake.ns, { config });
    const first = await runTick({
      ns: fake.ns,
      config,
      ledger: createLedger("run-stocks", 0),
      runId: "run-stocks",
      tick: 0,
      now: 1_000,
      executor,
    });
    const before = statusFrom(fake);
    // ECP is still open and marked at $10 before the crash update.
    expect(before.stocks).toMatchObject({ openPositions: 1, halted: false, totalPnl: 0 });

    fake.stock.advance(1);
    const second = await runTick({
      ns: fake.ns,
      config,
      ledger: first.ledger,
      runId: "run-stocks",
      tick: 1,
      now: 7_000,
      executor,
      ...(first.stockActionAt === undefined ? {} : { lastStockActionAt: first.stockActionAt }),
    });
    const after = statusFrom(fake);

    const exit = fake.stock.inspect().trades.find((trade) => trade.side === "sell");
    expect(exit).toMatchObject({ symbol: "ECP", shares: 1_000_000_000, price: 7 });
    expect(second.ledger.stocks?.portfolio?.realizedPnl).toBe(-3_000_000_000);
    expect(second.ledger.stocks?.portfolio?.haltedAt).not.toBeNull();
    expect(after.stocks).toMatchObject({
      openPositions: 0,
      halted: true,
      totalPnl: -3_000_000_000,
    });
    expect(after.stocks?.totalPnl).toBe(second.ledger.stocks?.portfolio?.realizedPnl ?? 0);
  });

  it("reports totalPnl as realized plus marked unrealized P&L", async () => {
    // ECP reverses and is sold for +2b realized; MGCP stays open at $11 with a
    // +1b mark. The status total must be realized + unrealized, not one of them.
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
        MGCP: {
          ticks: [tick({ price: 11, ask: 11.01, bid: 10.99, forecast: 0.8 })],
        },
      },
    };
    const fake = isolatedFake(fixture);
    const config = stockConfig();
    const result = await runTick(tickConfig(config, fake));

    const status = statusFrom(fake);
    expect(status.stocks).toMatchObject({ openPositions: 1, halted: false });
    expect(result.ledger.stocks?.portfolio?.realizedPnl).toBe(2_000_000_000);
    // realized 2b + unrealized (11 - 10) * 1b = 1b.
    expect(status.stocks?.totalPnl).toBe(3_000_000_000);
  });

  it("reports tuning and durable fallback flags in the status feed", async () => {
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
    const base = createLedger("run-stocks", 0);
    const ledger: Ledger = {
      ...base,
      stocks: {
        tuning: {},
        shortsDisabled: { reason: "SF8 L2 required", at: 10 },
        orderBookDisabled: { reason: "SF8 L3 required", at: 11 },
      },
    };
    await runTick({ ...tickConfig(config, fake), ledger });

    const status = statusFrom(fake);
    expect(status.stocks?.shortsDisabled).toBe(true);
    expect(status.stocks?.orderBookDisabled).toBe(true);
    expect(status.stocks?.tuning.ECP).toBeDefined();
    expect(status.stocks?.tuning.ECP?.edge).toBeCloseTo(0.04, 10);
    expect(status.stocks?.tuning.ECP?.threshold).toBeGreaterThan(0);
    expect(fake.stock.inspect().trades.some((trade) => trade.side === "sell")).toBe(true);
  });

  it("persists the tuned map of a filled exit in the ledger file", async () => {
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
    const result = await runTick(tickConfig(config, fake));

    expect(fake.stock.inspect().trades.some((trade) => trade.side === "sell")).toBe(true);
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      stocks?: { tuning?: Record<string, { edge: number; threshold: number; samples: number }> };
    };
    expect(onDisk.stocks?.tuning?.ECP).toBeDefined();
    expect(onDisk.stocks?.tuning?.ECP?.samples).toBe(1);
    expect(onDisk.stocks?.tuning?.ECP?.edge).toBeCloseTo(0.04, 10);
    expect(onDisk.stocks?.tuning?.ECP?.threshold).toBeCloseTo(0.11, 10);
    expect(result.ledger.stocks?.tuning.ECP).toEqual(onDisk.stocks?.tuning?.ECP);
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
    const observation = observeStocks(fake.ns);
    const decision = decideStocks(observation, config, input);
    expect(decision.actions.some((action) => action.kind === "exitLong")).toBe(true);

    const refusing: StockPort = { ...fake.stock, sellStock: () => 0 };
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

  it("normalizes a partial stock ledger instead of dereferencing undefined", async () => {
    // Spec §6: every stock field is optional with derived defaults. A ledger
    // that only records a fallback flag must not crash the decision.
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

    // The same partial ledger through the real tick and status feed.
    const fake = fakeFor("rally-one");
    const base = createLedger("run-stocks", 0);
    const ledger: Ledger = {
      ...base,
      stocks: {
        shortsDisabled: { reason: "SF8 L2 required", at: 10 },
      } as unknown as StocksLedger,
    };
    await runTick({ ...tickConfig(config, fake), ledger });
    const status = statusFrom(fake);
    expect(status.stocks?.tuning).toEqual({});
    expect(status.stocks?.shortsDisabled).toBe(true);
  });
});
