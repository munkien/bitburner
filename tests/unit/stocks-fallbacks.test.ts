/**
 * S6: execution with the two durable one-probe fallbacks.
 *
 * Oracles come from spec § 7.5/§ 7.6 and `research/order-lifecycle.md`:
 *
 * - shorts: the first `buyShort` is the probe; an SF8 L2 refusal sets
 *   `ledger.stocks.shortsDisabled` once, longs keep trading and a resumed
 *   ledger never probes again;
 * - order book: long entries are marketable limits at the current ask (short
 *   entries are always market orders); any order still open in the same cycle is
 *   cancelled immediately so nothing rests across ticks; an SF8 L3 refusal sets
 *   `orderBookDisabled` once and the entry falls back to a market order;
 * - tracked submissions carry `submittedAt`, are reconciled against
 *   `getOrders()` and are cancelled after two stock updates;
 * - exits are always market orders;
 * - the ledger is written before an irreversible order when a persist hook is
 *   supplied, and a failed write refuses the order.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { decideStocks } from "../../packages/suite/src/stocks/strategy.ts";
import { executeStocks, type StockExecution } from "../../packages/suite/src/stocks/execute.ts";
import { observeStocks } from "../../packages/suite/src/stocks/observe.ts";
import type {
  OpenOrder,
  StockAction,
  StockDecision,
  StockPort,
  StocksLedger,
} from "../../packages/suite/src/stocks/types.ts";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";
import type { StockFixture, StockTick } from "../../packages/suite/src/testing/stockMarket.ts";

const RESERVE = 1_000_000_000;
const BALANCE = 100_000_000_000;
const COMMISSION = 100_000;
const NOW = 1_000;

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

function stockFixture(
  overrides: Partial<StockFixture> & Pick<StockFixture, "name" | "symbols">,
): StockFixture {
  return {
    description: "inline test market",
    access: "4s",
    balance: BALANCE,
    reserve: RESERVE,
    shortsAvailable: false,
    orderBookAvailable: false,
    positions: {},
    ...overrides,
  };
}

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

/** The executor's narrow NS shape. */
function nsFor(stock: StockPort, money: number): Pick<NsPort, "stock" | "getPlayer"> {
  return { stock, getPlayer: () => ({ money, skills: { hacking: 1 } }) };
}

function entries(actions: readonly StockAction[]) {
  return actions.filter(
    (action): action is Extract<StockAction, { kind: "enterLong" | "enterShort" }> =>
      action.kind === "enterLong" || action.kind === "enterShort",
  );
}

function emptyDecision(): StockDecision {
  return { actions: [], halt: "none", tuning: {} };
}

/** Counts calls while delegating to the deterministic fake market. */
function countingPort(stock: StockPort): {
  readonly port: StockPort;
  readonly calls: Record<string, number>;
} {
  const calls: Record<string, number> = {
    buyStock: 0,
    buyShort: 0,
    sellStock: 0,
    sellShort: 0,
    placeOrder: 0,
    cancelOrder: 0,
    getOrders: 0,
  };
  const count = <T>(name: string, run: () => T): T => {
    calls[name] = (calls[name] ?? 0) + 1;
    return run();
  };
  const port: StockPort = {
    ...stock,
    buyStock: (symbol, shares) => count("buyStock", () => stock.buyStock(symbol, shares)),
    buyShort: (symbol, shares) => count("buyShort", () => stock.buyShort(symbol, shares)),
    sellStock: (symbol, shares) => count("sellStock", () => stock.sellStock(symbol, shares)),
    sellShort: (symbol, shares) => count("sellShort", () => stock.sellShort(symbol, shares)),
    placeOrder: (symbol, shares, price, type, position) =>
      count("placeOrder", () => stock.placeOrder(symbol, shares, price, type, position)),
    cancelOrder: (symbol, shares, price, type, position) =>
      count("cancelOrder", () => stock.cancelOrder(symbol, shares, price, type, position)),
    getOrders: () => count("getOrders", () => stock.getOrders()),
  };
  return { port, calls };
}

describe("shorts: one durable probe", () => {
  function shortRefusingMarket() {
    const fixture = loadStockFixture("short-refusing");
    const handle = marketForFixture(fixture);
    return { handle, fixture };
  }

  it("probes buyShort once, durably disables shorts and keeps longs trading", () => {
    const { handle, fixture } = shortRefusingMarket();
    const config = stockConfig();
    const state = ledger();
    const { port, calls } = countingPort(handle.stock);

    const observation = observeStocks(handle.ns, { now: NOW });
    const decision = decideStocks(observation, config, state);
    // Both edges are |0.3|; equal strength breaks ties by symbol, so the long
    // on MGCP is planned first.
    expect(entries(decision.actions).map((action) => [action.kind, action.symbol])).toEqual([
      ["enterLong", "MGCP"],
      ["enterShort", "ECP"],
    ]);

    expect(() => {
      const execution = executeStocks(decision, nsFor(port, fixture.balance), config, state, {
        now: NOW,
      });

      expect(calls.buyShort).toBe(1);
      const shortResult = execution.executed.find((entry) => entry.action === "enterShort");
      expect(shortResult?.ok).toBe(false);
      expect(shortResult?.detail).toMatch(/Source-File 8 Level 2/);
      const longResult = execution.executed.find((entry) => entry.action === "enterLong");
      expect(longResult?.ok).toBe(true);

      // The refusal is durable data, with the game's reason and the clock.
      expect(execution.ledger.shortsDisabled).toEqual({
        reason: expect.stringMatching(/Source-File 8 Level 2/),
        at: NOW,
      });
      expect(execution.logs.some((line) => /stocks: shorts disabled/.test(line))).toBe(true);

      // The long really filled; the refused short opened no position.
      const positions = handle.stock.inspect().positions;
      expect(positions.find((entry) => entry.symbol === "MGCP")?.longShares ?? 0).toBeGreaterThan(
        0,
      );
      expect(positions.find((entry) => entry.symbol === "ECP")?.shortShares ?? 0).toBe(0);
    }).not.toThrow();
  });

  it("does not probe again after a restart: the resumed ledger is the gate", () => {
    const { handle, fixture } = shortRefusingMarket();
    const config = stockConfig();

    // First run: the probe refuses and records the durable flag.
    const first = executeStocks(
      decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger()),
      nsFor(handle.stock, fixture.balance),
      config,
      ledger(),
      { now: NOW },
    );
    expect(first.ledger.shortsDisabled).toBeDefined();

    // A restart reloads the ledger from its serialized form and a fresh market.
    const resumed = JSON.parse(JSON.stringify(first.ledger)) as StocksLedger;
    const restarted = marketForFixture(fixture);
    const observation = observeStocks(restarted.ns, {
      now: NOW + 6_000,
      shortsDisabled: resumed.shortsDisabled !== undefined,
    });
    const decision = decideStocks(observation, config, resumed);
    // ECP is no longer viable, so no short action is planned at all.
    expect(entries(decision.actions).map((action) => action.kind)).toEqual(["enterLong"]);

    const { port, calls } = countingPort(restarted.stock);
    executeStocks(decision, nsFor(port, fixture.balance), config, resumed, { now: NOW + 6_000 });
    expect(calls.buyShort).toBe(0);
  });

  it("skips a short action when the ledger already carries the durable flag", () => {
    const fixture = stockFixture({
      name: "pre-disabled-short",
      symbols: { ECP: { ticks: [tick({ forecast: 0.2 })] } },
    });
    const handle = marketForFixture(fixture);
    const state = ledger({ shortsDisabled: { reason: "SF8 L2 required", at: 1 } });
    const decision: StockDecision = {
      actions: [
        { kind: "enterShort", symbol: "ECP", shares: 100, limitPrice: null, capFraction: 1 },
      ],
      halt: "none",
      tuning: {},
    };
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(decision, nsFor(port, BALANCE), stockConfig(), state, {
      now: NOW,
    });

    expect(calls.buyShort).toBe(0);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "enterShort", ok: false }),
    ]);
    expect(execution.executed[0]?.detail).toMatch(/shorts disabled/);
    expect(execution.ledger.shortsDisabled).toEqual({ reason: "SF8 L2 required", at: 1 });
  });
});

describe("order book: available", () => {
  function bookMarket(overrides: Partial<StockFixture> = {}) {
    return marketForFixture(
      stockFixture({
        name: "book-open",
        orderBookAvailable: true,
        shortsAvailable: true,
        symbols: {
          ECP: { ticks: [tick({ forecast: 0.8 }), tick({ forecast: 0.8 })] },
        },
        ...overrides,
      }),
    );
  }

  it("places a marketable long limit at the ask, logs cap=1 and fills in the same cycle", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const observation = observeStocks(handle.ns, { now: NOW });
    const decision = decideStocks(observation, config, ledger());
    const [entry] = entries(decision.actions);
    expect(entry).toBeDefined();
    // |V| = 1: the applied cap is 1, and the limit is the current ask so the
    // order is marketable (spec § 7.6).
    expect(entry?.capFraction).toBe(1);
    expect(entry?.limitPrice).toBe(10.01);

    const { port, calls } = countingPort(handle.stock);
    const execution = executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
    });

    expect(calls.placeOrder).toBe(1);
    expect(calls.buyStock).toBe(0);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "enterLong", ok: true, symbol: "ECP" }),
    ]);
    expect(execution.executed[0]?.detail).toMatch(/limit buy/);

    // It fills inside placeOrder: no submission is left in the ledger and none
    // rests in the book.
    expect(execution.ledger.openOrders ?? []).toEqual([]);
    expect(handle.stock.inspect().openOrders).toEqual({});
    const position = handle.stock.inspect().positions.find((item) => item.symbol === "ECP");
    expect(position?.longShares).toBe(entry?.shares);

    // C3 carries the expected edge, the applied cap and the shared reserve. The
    // applied cap is 1 (|V| = 1), never the 0.5 configured ceiling.
    const line = execution.logs.find((log) => /side=limit-long/.test(log)) ?? "";
    expect(line).toMatch(/symbol=ECP/);
    expect(line).toMatch(new RegExp(`shares=${String(entry?.shares)}`));
    expect(line).toMatch(/price=10\.01/);
    expect(line).toMatch(/edge=0\.3/);
    expect(line).toMatch(/cap=1(?: |$)/);
    expect(line).not.toMatch(/cap=0\.5/);
    expect(line).toMatch(/reserve=1000000000/);
  });

  it("fills a marketable long limit exactly once with no resting order", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger());
    const [entry] = entries(decision.actions);
    if (entry === undefined) {
      throw new Error("the book-capable market must plan one entry");
    }
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
    });

    const after = handle.stock.inspect();
    expect(calls.placeOrder).toBe(1);
    // A marketable limit executes inside placeOrder exactly once.
    expect(after.trades).toHaveLength(1);
    expect(after.trades[0]).toEqual(
      expect.objectContaining({
        symbol: "ECP",
        side: "buy",
        shares: entry.shares,
        executionPrice: 10.01,
        commission: 100_000,
      }),
    );
    expect(after.positions.find((item) => item.symbol === "ECP")?.longShares).toBe(entry.shares);
    // The reservation is exact: shares × ask + commission, charged once.
    expect(after.money).toBe(BALANCE - entry.shares * 10.01 - 100_000);
    expect(after.money).toBeGreaterThanOrEqual(RESERVE);
    // Nothing rests, in the ledger or in the book.
    expect(execution.ledger.openOrders ?? []).toEqual([]);
    expect(after.openOrders).toEqual({});
  });

  it("cancels a non-marketable long limit in the same cycle with no position or cash change", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    const order: OpenOrder = {
      symbol: "ECP",
      shares: 100,
      price: 9.5,
      type: "Limit Buy Order",
      position: "L",
      submittedAt: NOW,
    };
    const decision: StockDecision = {
      actions: [{ kind: "placeLimit", order, capFraction: 1 }],
      halt: "none",
      tuning: {},
      edges: { ECP: 0.3 },
    };

    const execution = executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
    });

    // The order is placed but the market price (10) never crossed the 9.5
    // limit, so it is still open: the executor cancels it at once.
    expect(calls.placeOrder).toBe(1);
    expect(calls.cancelOrder).toBe(1);
    expect(calls.buyStock).toBe(0);
    const after = handle.stock.inspect();
    expect(after.openOrders).toEqual({});
    expect(after.trades).toHaveLength(0);
    expect(after.money).toBe(BALANCE);
    expect(after.positions.find((item) => item.symbol === "ECP")?.longShares).toBe(0);
    // The submission is removed from the ledger; nothing rests.
    expect(execution.ledger.openOrders ?? []).toEqual([]);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "placeLimit", ok: false, symbol: "ECP" }),
    ]);
    expect(execution.executed[0]?.detail).toMatch(/unfilled.*cancelled in the same cycle/);
    expect(
      execution.logs.some((line) =>
        /side=limit-long.*reason=unfilled.*cancelled in the same cycle/.test(line),
      ),
    ).toBe(true);
  });

  it("keeps the shared reserve intact when a limit and a market entry fill in one cycle", () => {
    const fixture = stockFixture({
      name: "book-cross-cycle-reserve",
      orderBookAvailable: true,
      shortsAvailable: true,
      symbols: {
        AAA: { ticks: [tick({ forecast: 0.8 })] },
        BBB: { ticks: [tick({ forecast: 0.8 })] },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const shares = Math.floor(((BALANCE - RESERVE) / 2 - COMMISSION) / 10.01);
    const decision: StockDecision = {
      actions: [
        { kind: "enterLong", symbol: "AAA", shares, limitPrice: 10.01, capFraction: 0.5 },
        { kind: "enterLong", symbol: "BBB", shares, limitPrice: null, capFraction: 0.5 },
      ],
      halt: "none",
      tuning: {},
    };
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
    });

    expect(calls.placeOrder).toBe(1);
    expect(calls.buyStock).toBe(1);
    expect(execution.executed).toHaveLength(2);
    expect(execution.executed.every((item) => item.ok)).toBe(true);
    const after = handle.stock.inspect();
    expect(after.money).toBeGreaterThanOrEqual(RESERVE);
    expect(after.positions.find((item) => item.symbol === "AAA")?.longShares).toBe(shares);
    expect(after.positions.find((item) => item.symbol === "BBB")?.longShares).toBe(shares);
    // Both fills are same-cycle; nothing is left resting.
    expect(after.openOrders).toEqual({});
    expect(execution.ledger.openOrders ?? []).toEqual([]);
  });

  it("logs the applied capFraction on a placeLimit line, never the configured ceiling", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    const decision: StockDecision = {
      actions: [
        {
          kind: "placeLimit",
          order: {
            symbol: "ECP",
            shares: 100,
            price: 9.5,
            type: "Limit Buy Order",
            position: "L",
            submittedAt: NOW,
          },
          capFraction: 0.2,
        },
      ],
      halt: "none",
      tuning: {},
      edges: { ECP: 0.3 },
    };

    const execution = executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
    });

    expect(calls.placeOrder).toBe(1);
    const line = execution.logs.find((log) => /side=limit-long/.test(log)) ?? "";
    // 0.2 is the applied capFraction; 0.5 is config.stocks.maxFraction.
    expect(line).toMatch(/cap=0\.2(?: |$)/);
    expect(line).not.toMatch(/cap=0\.5/);

    const shareLine = execution.logs.find((log) => /side=limit-long/.test(log)) ?? "";
    expect(shareLine).toMatch(/shares=100/);
    expect(shareLine).toMatch(/price=9\.5/);
    expect(shareLine).toMatch(/edge=0\.3/);
    expect(shareLine).toMatch(/reserve=1000000000/);
  });

  it("skips a cancelOrder without calling the game once the book is durably disabled", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const order: OpenOrder = {
      symbol: "ECP",
      shares: 1_000,
      price: 9.5,
      type: "Limit Buy Order",
      position: "L",
      submittedAt: NOW,
    };
    const state = ledger({
      orderBookDisabled: { reason: "SF8 L3 required", at: 1 },
      openOrders: [order],
    });
    const decision: StockDecision = {
      actions: [{ kind: "cancelOrder", order, reason: "test cancel" }],
      halt: "none",
      tuning: {},
    };
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(decision, nsFor(port, BALANCE), config, state, { now: NOW });

    // Neither the cancel nor the reconcile read can touch the refused book.
    expect(calls.cancelOrder).toBe(0);
    expect(calls.getOrders).toBe(0);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "cancelOrder", ok: false, symbol: "ECP" }),
    ]);
    expect(execution.executed[0]?.detail).toMatch(/skipped.*order book disabled/);
    expect(execution.logs.some((line) => /cancel skipped/.test(line))).toBe(true);
    expect(execution.ledger.orderBookDisabled).toEqual({ reason: "SF8 L3 required", at: 1 });
    expect(execution.ledger.openOrders).toEqual([]);
  });

  it("sets the durable order-book flag if a cancelOrder ever triggers the refusal", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const order: OpenOrder = {
      symbol: "ECP",
      shares: 1_000,
      price: 9.5,
      type: "Limit Buy Order",
      position: "L",
      submittedAt: NOW,
    };
    const refusing: StockPort = {
      ...handle.stock,
      cancelOrder: () => {
        throw new Error("You must either be in BitNode-8 or you must have Source-File 8 Level 3.");
      },
    };
    const decision: StockDecision = {
      actions: [{ kind: "cancelOrder", order, reason: "test cancel" }],
      halt: "none",
      tuning: {},
    };

    let execution: StockExecution | undefined;
    expect(() => {
      execution = executeStocks(decision, nsFor(refusing, BALANCE), config, ledger(), {
        now: NOW,
      });
    }).not.toThrow();
    if (execution === undefined) {
      throw new Error("a refused cancel must not throw out of the executor");
    }

    expect(execution.ledger.orderBookDisabled).toEqual({
      reason: expect.stringMatching(/Source-File 8 Level 3/),
      at: NOW,
    });
    expect(execution.logs.some((line) => /order book disabled/.test(line))).toBe(true);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "cancelOrder", ok: false }),
    ]);
  });

  it("cancels a leftover tracked order on the next cycle instead of letting it rest", () => {
    const handle = bookMarket();
    const config = stockConfig();
    // Plant a genuine resting order in the fake book (price below the market).
    expect(handle.stock.placeOrder("ECP", 1_000, 9.5, "Limit Buy Order", "L")).toBe(true);
    expect(handle.stock.inspect().openOrders.ECP).toHaveLength(1);
    const order: OpenOrder = {
      symbol: "ECP",
      shares: 1_000,
      price: 9.5,
      type: "Limit Buy Order",
      position: "L",
      submittedAt: NOW,
    };
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(
      emptyDecision(),
      nsFor(port, BALANCE),
      config,
      ledger({ openOrders: [order] }),
      { now: NOW + 6_000 },
    );

    // Nothing we place may rest, so a leftover is cancelled immediately.
    expect(calls.getOrders).toBe(1);
    expect(calls.cancelOrder).toBe(1);
    expect(execution.ledger.openOrders).toEqual([]);
    expect(handle.stock.inspect().openOrders).toEqual({});
    expect(execution.logs.some((line) => /reason=leftover-no-rest/.test(line))).toBe(true);
  });

  it("drops tracked orders the game no longer reports instead of cancelling them", () => {
    const handle = bookMarket();
    const phantom: OpenOrder = {
      symbol: "ECP",
      shares: 1_000,
      price: 9.5,
      type: "Limit Buy Order",
      position: "L",
      submittedAt: NOW,
    };
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(
      emptyDecision(),
      nsFor(port, BALANCE),
      stockConfig(),
      ledger({ openOrders: [phantom] }),
      { now: NOW },
    );

    expect(calls.getOrders).toBe(1);
    expect(calls.cancelOrder).toBe(0);
    expect(execution.ledger.openOrders).toEqual([]);
  });

  it("treats a refused getOrders during reconciliation as the durable probe, without throwing", () => {
    const handle = bookMarket();
    const phantom: OpenOrder = {
      symbol: "ECP",
      shares: 1_000,
      price: 9.5,
      type: "Limit Buy Order",
      position: "L",
      submittedAt: NOW,
    };
    const refusing: StockPort = {
      ...handle.stock,
      getOrders: () => {
        throw new Error("You must either be in BitNode-8 or you must have Source-File 8 Level 3.");
      },
    };

    let execution: StockExecution | undefined;
    expect(() => {
      execution = executeStocks(
        emptyDecision(),
        nsFor(refusing, BALANCE),
        stockConfig(),
        ledger({ openOrders: [phantom] }),
        { now: NOW },
      );
    }).not.toThrow();
    if (execution === undefined) {
      throw new Error("a refused getOrders must not throw out of the executor");
    }

    expect(execution.ledger.orderBookDisabled).toEqual({
      reason: expect.stringMatching(/Source-File 8 Level 3/),
      at: NOW,
    });
    expect(execution.ledger.openOrders).toEqual([]);
    expect(execution.logs.some((line) => /order book disabled/.test(line))).toBe(true);
  });

  it("settles each marketable entry in its cycle so no order ever stacks", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    let state = ledger();

    const run = (now: number) => {
      const observation = observeStocks(handle.ns, {
        now,
        orderBookDisabled: state.orderBookDisabled !== undefined,
      });
      const decision = decideStocks(observation, config, state);
      const execution = executeStocks(decision, nsFor(port, BALANCE), config, state, { now });
      state = execution.ledger;
      return execution;
    };

    const first = run(NOW);
    expect(calls.placeOrder).toBe(1);
    expect(first.executed).toEqual([expect.objectContaining({ action: "enterLong", ok: true })]);
    // The fill is same-cycle: nothing is tracked and nothing rests in the book.
    expect(state.openOrders ?? []).toEqual([]);
    expect(handle.stock.inspect().openOrders).toEqual({});

    // One update later the filled position leaves no allocatable capital, so no
    // second order is emitted; either way there is no stack of pending orders.
    const second = run(NOW + 6_000);
    expect(second.executed).toEqual([]);
    expect(calls.placeOrder).toBe(1);
    expect(state.openOrders ?? []).toEqual([]);
    expect(handle.stock.inspect().openOrders).toEqual({});
  });

  it("keeps exits on the market path even when the order book is available", () => {
    const fixture = stockFixture({
      name: "book-exit",
      orderBookAvailable: true,
      shortsAvailable: true,
      positions: {
        ECP: { longShares: 1_000_000_000, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
      },
      symbols: {
        ECP: {
          // Forecast neutral: the loss stop is the only reason to close, and
          // no entry is viable, so the only order this tick is the exit.
          ticks: [
            tick({ price: 7, ask: 7.01, bid: 6.99, forecast: 0.5, maxShares: 20_000_000_000 }),
          ],
        },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const state = ledger({
      portfolio: { startValue: 20_000_000_000, realizedPnl: 0, haltedAt: null },
    });
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, state);
    expect(decision.actions.map((action) => action.kind)).toContain("exitLong");

    const { port, calls } = countingPort(handle.stock);
    const execution = executeStocks(decision, nsFor(port, 0), config, state, { now: NOW });

    expect(calls.sellStock).toBe(1);
    expect(calls.placeOrder).toBe(0);
    expect(
      handle.stock.inspect().positions.find((entry) => entry.symbol === "ECP")?.longShares,
    ).toBe(0);
    expect(execution.executed.find((entry) => entry.action === "exitLong")?.ok).toBe(true);
  });

  it("executes an explicit cancelOrder action and drops the tracked row", () => {
    const handle = bookMarket();
    const config = stockConfig();
    // A genuine resting order in the fake book, but not in the ledger's tracked
    // list, so only the explicit action can remove it.
    expect(handle.stock.placeOrder("ECP", 1_000, 9.5, "Limit Buy Order", "L")).toBe(true);
    const order: OpenOrder = {
      symbol: "ECP",
      shares: 1_000,
      price: 9.5,
      type: "Limit Buy Order",
      position: "L",
      submittedAt: NOW,
    };
    const decision: StockDecision = {
      actions: [{ kind: "cancelOrder", order, reason: "test cancel" }],
      halt: "none",
      tuning: {},
    };
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
    });

    expect(calls.cancelOrder).toBe(1);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "cancelOrder", ok: true, symbol: "ECP" }),
    ]);
    expect(execution.ledger.openOrders ?? []).toEqual([]);
    expect(handle.stock.inspect().openOrders).toEqual({});
  });
});

describe("order book: refused", () => {
  it("disables the book once, falls back to a market order and never probes again", () => {
    const fixture = loadStockFixture("rally-one");
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);

    const first = executeStocks(
      decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger()),
      nsFor(port, fixture.balance),
      config,
      ledger(),
      { now: NOW },
    );

    // Probe -> durable flag -> market fallback, all in one non-throwing tick.
    expect(calls.placeOrder).toBe(1);
    expect(calls.buyStock).toBe(1);
    expect(first.ledger.orderBookDisabled).toEqual({
      reason: expect.stringMatching(/Source-File 8 Level 3/),
      at: NOW,
    });
    expect(first.executed).toEqual([
      expect.objectContaining({ action: "enterLong", ok: true, symbol: "ECP" }),
    ]);
    expect(first.logs.filter((line) => /order book disabled/.test(line))).toHaveLength(1);
    expect(handle.stock.inspect().positions[0]?.longShares ?? 0).toBeGreaterThan(0);

    // Restart: the resumed ledger keeps the flag and the strategy asks for
    // market orders (limitPrice null); no second probe happens.
    const resumed = JSON.parse(JSON.stringify(first.ledger)) as StocksLedger;
    const restarted = marketForFixture(fixture);
    const observation = observeStocks(restarted.ns, {
      now: NOW + 6_000,
      orderBookDisabled: resumed.orderBookDisabled !== undefined,
    });
    const decision = decideStocks(observation, config, resumed);
    expect(entries(decision.actions)[0]?.limitPrice).toBeNull();

    const { port: restartedPort, calls: restartedCalls } = countingPort(restarted.stock);
    executeStocks(decision, nsFor(restartedPort, fixture.balance), config, resumed, {
      now: NOW + 6_000,
    });
    expect(restartedCalls.placeOrder).toBe(0);
    expect(restartedCalls.buyStock).toBe(1);
  });
});

describe("ledger-before-order", () => {
  function bookMarket() {
    return marketForFixture(
      stockFixture({
        name: "book-persist",
        orderBookAvailable: true,
        shortsAvailable: true,
        symbols: { ECP: { ticks: [tick({ forecast: 0.8 })] } },
      }),
    );
  }

  it("persists the submission before placeOrder is called", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger());
    const events: string[] = [];
    const persisted: StocksLedger[] = [];
    const port: StockPort = {
      ...handle.stock,
      placeOrder: (symbol, shares, price, type, position) => {
        events.push("placeOrder");
        return handle.stock.placeOrder(symbol, shares, price, type, position);
      },
    };

    executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
      persist: (next) => {
        events.push("persist");
        persisted.push(next);
        return true;
      },
    });

    const placeIndex = events.indexOf("placeOrder");
    expect(placeIndex).toBeGreaterThan(-1);
    expect(events.slice(0, placeIndex)).toContain("persist");
    // The first write already contains the order the game is about to receive.
    expect(persisted[0]?.openOrders).toEqual([
      expect.objectContaining({
        symbol: "ECP",
        type: "Limit Buy Order",
        position: "L",
        submittedAt: NOW,
      }),
    ]);
  });

  it("refuses the order when the pre-order ledger write fails", () => {
    const handle = bookMarket();
    const config = stockConfig();
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger());
    const { port, calls } = countingPort(handle.stock);

    const execution = executeStocks(decision, nsFor(port, BALANCE), config, ledger(), {
      now: NOW,
      persist: () => false,
    });

    expect(calls.placeOrder).toBe(0);
    expect(calls.buyStock).toBe(0);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "enterLong", ok: false }),
    ]);
    expect(execution.executed[0]?.detail).toMatch(/ledger write failed/);
    expect(execution.ledger.openOrders).toBeUndefined();
    // A persist failure is not a capability refusal: the book stays enabled.
    expect(execution.ledger.orderBookDisabled).toBeUndefined();
  });

  it("persists the ledger before a market order as well", () => {
    const fixture = loadStockFixture("rally-one");
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger());
    const events: string[] = [];
    const port: StockPort = {
      ...handle.stock,
      buyStock: (symbol, shares) => {
        events.push("buyStock");
        return handle.stock.buyStock(symbol, shares);
      },
    };

    // rally-one has no order book, so the maker probe falls back to a market
    // entry; the durable write must still happen before that market call.
    executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
      persist: () => {
        events.push("persist");
        return true;
      },
    });

    expect(events.indexOf("buyStock")).toBeGreaterThan(-1);
    expect(events.indexOf("persist")).toBeLessThan(events.indexOf("buyStock"));
  });
});

describe("shorts: market probe and successful exposure", () => {
  it("opens a short on a short-capable market, probing buyShort exactly once", () => {
    const fixture = stockFixture({
      name: "short-capable",
      shortsAvailable: true,
      orderBookAvailable: false,
      symbols: { ECP: { ticks: [tick({ forecast: 0.2 })] } },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    const observation = observeStocks(handle.ns, { now: NOW });
    const decision = decideStocks(observation, config, ledger());
    expect(entries(decision.actions)).toEqual([
      expect.objectContaining({ kind: "enterShort", symbol: "ECP" }),
    ]);

    const execution = executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
    });

    expect(calls.buyShort).toBe(1);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "enterShort", ok: true, symbol: "ECP" }),
    ]);
    const position = handle.stock.inspect().positions.find((entry) => entry.symbol === "ECP");
    expect(position?.shortShares ?? 0).toBeGreaterThan(0);
    // A successful probe is remembered; later shorts are still market orders.
    expect(execution.ledger.shortsProbedAt).toBe(NOW);
    const line = execution.logs.find((log) => /enterShort/.test(log)) ?? "";
    expect(line).toMatch(/symbol=ECP/);
    expect(line).toMatch(/side=short/);
    expect(line).toMatch(/shares=\d+/);
    expect(line).toMatch(/price=9\.99/);
    expect(line).toMatch(/edge=-0\.3/);
    expect(line).toMatch(/cap=1/);
    expect(line).toMatch(/reserve=1000000000/);
  });

  it("probes once for two short candidates in one tick and skips the second", () => {
    const fixture = stockFixture({
      name: "two-shorts-refused",
      shortsAvailable: false,
      orderBookAvailable: false,
      symbols: {
        AAA: { ticks: [tick({ forecast: 0.2 })] },
        BBB: { ticks: [tick({ forecast: 0.2 })] },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const state = ledger();
    const { port, calls } = countingPort(handle.stock);
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, state);
    expect(entries(decision.actions).map((action) => action.symbol)).toEqual(["AAA", "BBB"]);

    const execution = executeStocks(decision, nsFor(port, fixture.balance), config, state, {
      now: NOW,
    });

    // Exactly one probe, ever: the refusal is durable and the second short is
    // skipped without a second `buyShort` call.
    expect(calls.buyShort).toBe(1);
    const results = execution.executed.filter((entry) => entry.action === "enterShort");
    expect(results).toHaveLength(2);
    expect(results.every((entry) => entry.ok === false)).toBe(true);
    expect(results[1]?.detail).toMatch(/shorts disabled/);
    expect(execution.ledger.shortsDisabled).toEqual({
      reason: expect.stringMatching(/Source-File 8 Level 2/),
      at: NOW,
    });
    expect(execution.logs.filter((line) => /stocks: shorts disabled/.test(line))).toHaveLength(1);
    expect(handle.stock.inspect().positions.every((entry) => entry.shortShares === 0)).toBe(true);
  });
});

describe("order book: two entries in one refused tick", () => {
  it("probes placeOrder once, executes both entries and the second falls back to market", () => {
    const fixture = stockFixture({
      name: "two-book-refusal",
      shortsAvailable: false,
      orderBookAvailable: false,
      symbols: {
        AAA: { ticks: [tick({ forecast: 0.8 })] },
        BBB: { ticks: [tick({ forecast: 0.8 })] },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger());
    expect(entries(decision.actions)).toHaveLength(2);
    // The strategy asks for maker entries: it cannot know the book is refused
    // until the executor probes it.
    expect(entries(decision.actions).every((entry) => entry.limitPrice !== null)).toBe(true);

    const execution = executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
    });

    expect(calls.placeOrder).toBe(1);
    expect(calls.buyStock).toBe(2);
    const results = execution.executed.filter((entry) => entry.action === "enterLong");
    expect(results).toHaveLength(2);
    expect(results.every((entry) => entry.ok)).toBe(true);
    expect(execution.ledger.orderBookDisabled).toEqual({
      reason: expect.stringMatching(/Source-File 8 Level 3/),
      at: NOW,
    });
    expect(execution.logs.filter((line) => /order book disabled/.test(line))).toHaveLength(1);
    const positions = handle.stock.inspect().positions;
    expect(positions.find((entry) => entry.symbol === "AAA")?.longShares ?? 0).toBeGreaterThan(0);
    expect(positions.find((entry) => entry.symbol === "BBB")?.longShares ?? 0).toBeGreaterThan(0);
  });
});

describe("shorts: always market orders", () => {
  it("never emits a maker limit price and never calls placeOrder on a book-capable market", () => {
    const fixture = stockFixture({
      name: "short-book-capable",
      shortsAvailable: true,
      orderBookAvailable: true,
      symbols: {
        ECP: { ticks: [tick({ forecast: 0.2 }), tick({ forecast: 0.2 }), tick({ forecast: 0.2 })] },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();

    // The strategy must not even ask for a short maker: a short Limit Buy is
    // an unbounded stop-buy whose fill could breach the reserve (spec § 7.6).
    const observation = observeStocks(handle.ns, { now: NOW });
    const decision = decideStocks(observation, config, ledger());
    expect(entries(decision.actions)).toEqual([
      expect.objectContaining({ kind: "enterShort", symbol: "ECP", limitPrice: null }),
    ]);

    const { port, calls } = countingPort(handle.stock);
    const first = executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
    });

    // First short is the market probe; the available book is not used.
    expect(calls.buyShort).toBe(1);
    expect(calls.placeOrder).toBe(0);
    expect(first.executed[0]).toEqual(expect.objectContaining({ action: "enterShort", ok: true }));
    expect(first.ledger.shortsProbedAt).toBe(NOW);

    // A later short is a market order too, even when a caller hand-builds a
    // non-null limit price: no resting short exposure can exist.
    const secondDecision: StockDecision = {
      actions: [
        {
          kind: "enterShort",
          symbol: "ECP",
          shares: 100,
          limitPrice: 10.1,
          capFraction: 0.2,
        },
      ],
      halt: "none",
      tuning: {},
    };

    const second = executeStocks(
      secondDecision,
      nsFor(port, fixture.balance),
      config,
      first.ledger,
      { now: NOW + 6_000 },
    );
    expect(calls.buyShort).toBe(2);
    expect(calls.placeOrder).toBe(0);
    expect(second.ledger.openOrders ?? []).toEqual([]);
    expect(handle.stock.inspect().openOrders).toEqual({});
  });

  it("refuses an explicit short placeLimit without calling the book", () => {
    const fixture = stockFixture({
      name: "short-place-limit",
      shortsAvailable: true,
      orderBookAvailable: true,
      symbols: { ECP: { ticks: [tick({ forecast: 0.2 })] } },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    const decision: StockDecision = {
      actions: [
        {
          kind: "placeLimit",
          order: {
            symbol: "ECP",
            shares: 100,
            price: 10.1,
            type: "Limit Buy Order",
            position: "S",
            submittedAt: NOW,
          },
          capFraction: 0.2,
        },
      ],
      halt: "none",
      tuning: {},
    };

    const execution = executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
    });

    expect(calls.placeOrder).toBe(0);
    expect(calls.buyShort).toBe(0);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "placeLimit", ok: false }),
    ]);
    expect(execution.executed[0]?.detail).toMatch(/long-only/);
    // An invalid request is not a capability refusal: the book stays enabled.
    expect(execution.ledger.orderBookDisabled).toBeUndefined();
    expect(handle.stock.inspect().openOrders).toEqual({});
  });
});

describe("C3 logging", () => {
  it("names symbol, side, shares, price, edge, applied cap and reserve on a market entry", () => {
    const fixture = loadStockFixture("rally-one");
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port } = countingPort(handle.stock);
    const execution = executeStocks(
      decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger()),
      nsFor(port, fixture.balance),
      config,
      ledger(),
      { now: NOW },
    );

    const line = execution.logs.find((log) => /stocks: enterLong/.test(log)) ?? "";
    expect(line).toMatch(/symbol=ECP/);
    expect(line).toMatch(/side=buy/);
    expect(line).toMatch(/shares=9890099900/);
    expect(line).toMatch(/price=10\.01/);
    expect(line).toMatch(/edge=0\.3/);
    // The applied capFraction (|V| = 1) is logged, never the 0.5 ceiling.
    expect(line).toMatch(/cap=1(?: |$)/);
    expect(line).not.toMatch(/cap=0\.5/);
    expect(line).toMatch(/reserve=1000000000/);
  });

  it("logs the strategy's getMaxShares capacity note when an entry is clipped", () => {
    const fixture = loadStockFixture("thin-liquidity");
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port } = countingPort(handle.stock);
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger());
    expect(decision.notes ?? []).toEqual([
      expect.objectContaining({ symbol: "ECP", reason: expect.stringMatching(/getMaxShares/) }),
    ]);

    const execution = executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
    });

    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "enterLong", ok: true, shares: 100 }),
    ]);
    expect(execution.logs.some((line) => /maxShares/i.test(line))).toBe(true);
  });

  it("names symbol, side, shares, price, edge, cap and reserve on an exit", () => {
    const fixture = stockFixture({
      name: "exit-line",
      symbols: {
        ECP: { ticks: [tick({ price: 7, ask: 7.01, bid: 6.99, forecast: 0.5 })] },
      },
      positions: {
        ECP: { longShares: 1_000_000_000, longAvgPrice: 10, shortShares: 0, shortAvgPrice: 0 },
      },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const state = ledger({
      portfolio: { startValue: 20_000_000_000, realizedPnl: 0, haltedAt: null },
    });
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, state);
    expect(decision.actions.map((action) => action.kind)).toContain("exitLong");

    const { port } = countingPort(handle.stock);
    const execution = executeStocks(decision, nsFor(port, 0), config, state, { now: NOW });
    const line = execution.logs.find((log) => /stocks: exit /.test(log)) ?? "";
    expect(line).toMatch(/symbol=ECP/);
    expect(line).toMatch(/side=exitLong/);
    expect(line).toMatch(/shares=1000000000/);
    expect(line).toMatch(/price=6\.99/);
    expect(line).toMatch(/edge=0(?: |$)/);
    expect(line).toMatch(/cap=exit/);
    expect(line).toMatch(/reserve=1000000000/);
  });
});

describe("execution-time spend gate", () => {
  it("refuses a market entry when another module spent between observe and act", () => {
    const fixture = loadStockFixture("rally-one");
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const decision = decideStocks(observeStocks(handle.ns, { now: NOW }), config, ledger());
    expect(entries(decision.actions)[0]?.shares).toBe(9_890_099_900);

    const { port, calls } = countingPort(handle.stock);
    // Observe saw $100b; by the time the order would hit the wire only $99.5b
    // is left, which cannot leave the $1b reserve intact.
    const execution = executeStocks(decision, nsFor(port, 99_500_000_000), config, ledger(), {
      now: NOW,
    });

    expect(calls.buyStock).toBe(0);
    expect(execution.executed).toEqual([
      expect.objectContaining({ action: "enterLong", ok: false }),
    ]);
    expect(execution.executed[0]?.detail).toMatch(/would fall below reserve/);
    expect(execution.logs.some((line) => /refused:.*reserve/.test(line))).toBe(true);
    // Nothing was spent: the fake market's wallet is untouched.
    expect(handle.stock.inspect().money).toBe(fixture.balance);
  });

  it("refuses a hand-built oversized market entry that would breach the reserve", () => {
    const fixture = loadStockFixture("rally-one");
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    const decision: StockDecision = {
      actions: [
        {
          kind: "enterLong",
          symbol: "ECP",
          shares: 20_000_000_000,
          limitPrice: null,
          capFraction: 1,
        },
      ],
      halt: "none",
      tuning: {},
    };

    const execution = executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
    });

    expect(calls.buyStock).toBe(0);
    expect(execution.executed[0]?.ok).toBe(false);
    expect(handle.stock.inspect().positions[0]?.longShares).toBe(0);
  });

  it("refuses a hand-built oversized maker entry against the live balance", () => {
    const fixture = stockFixture({
      name: "oversized-maker",
      shortsAvailable: true,
      orderBookAvailable: true,
      symbols: { ECP: { ticks: [tick({ forecast: 0.8 })] } },
    });
    const handle = marketForFixture(fixture);
    const config = stockConfig();
    const { port, calls } = countingPort(handle.stock);
    const decision: StockDecision = {
      actions: [
        {
          kind: "enterLong",
          symbol: "ECP",
          shares: 20_000_000_000,
          limitPrice: 10,
          capFraction: 1,
        },
      ],
      halt: "none",
      tuning: {},
    };

    const execution = executeStocks(decision, nsFor(port, fixture.balance), config, ledger(), {
      now: NOW,
    });

    // 20b × $10 is $200b of notional: refused even though getPurchaseCost clips
    // to maxShares and would look affordable.
    expect(calls.placeOrder).toBe(0);
    expect(execution.executed[0]?.ok).toBe(false);
    expect(execution.logs.some((line) => /refused:.*reserve/.test(line))).toBe(true);
  });
});
