/**
 * O2: the stock module explains itself.
 *
 * These tests drive the real `runOrchestrator` shell and assert observable
 * outcomes: the `stocks.reason` written to `/data/status.json`, exactly one
 * `stocks: decision …` line per stock evaluation (never per 1 s tick), the
 * synthesized failure decision when an evaluation throws, and the planned
 * action count even when execution refuses the trade.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act.ts";
import { createLedger, STATUS_PATH } from "../../packages/suite/src/orchestrator/ledger.ts";
import { runOrchestrator, runTick } from "../../packages/suite/src/orchestrator/loop.ts";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns.ts";
import type { Status } from "../../packages/suite/src/orchestrator/types.ts";
import type { StockPort } from "../../packages/suite/src/stocks/types.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";
import type { StockFixture } from "../../packages/suite/src/testing/stockMarket.ts";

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

/**
 * An isolated world: one player, no servers and no factions. The phase decision
 * is therefore a harmless `idle`, so only the stock module can move the wallet.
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

function fakeFor(name: string): FakeNsHandle {
  return isolatedFake(loadStockFixture(name));
}

/** The fake NS with one or more stock-port members replaced. */
function nsWithStock(fake: FakeNsHandle, overrides: Partial<StockPort>): NsPort {
  const stock = new Proxy(fake.ns.stock, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && Object.hasOwn(overrides, prop)) {
        return Reflect.get(overrides, prop);
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return new Proxy(fake.ns as unknown as NsPort, {
    get(target, prop, receiver) {
      if (prop === "stock") {
        return stock;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

/**
 * Make the stock evaluation itself throw on its first read of the entry
 * threshold, then heal it. `observeStocks` deliberately converts every *stock
 * read* failure into observation data, so a genuine throw can only originate
 * inside `decideStocks`; this injects one there. The loop's `withStocks` wrapper
 * must convert it into the failure decision, print it and keep the tick alive.
 */
function configWithThrowingEvaluation(config: Config): {
  config: Config;
  heal: () => void;
} {
  const entryThreshold = config.stocks.entryThreshold;
  let fail = true;
  const stocks = Object.defineProperty({ ...config.stocks }, "entryThreshold", {
    configurable: true,
    enumerable: true,
    get(): number {
      if (fail) {
        throw new Error("boom");
      }
      return entryThreshold;
    },
  }) as Config["stocks"];
  return {
    config: { ...config, stocks },
    heal: () => {
      fail = false;
    },
  };
}

function decisionLines(fake: FakeNsHandle): string[] {
  return fake.inspect().logs.filter((line) => line.startsWith("stocks: decision "));
}

/** The text after `reason=` on a decision line, verbatim. */
function reasonOf(line: string): string {
  const marker = "reason=";
  const index = line.indexOf(marker);
  return index < 0 ? "" : line.slice(index + marker.length);
}

function statusFrom(fake: FakeNsHandle): {
  stocks?: {
    access: string;
    openPositions: number;
    reason?: string;
  };
} {
  return JSON.parse(fake.fs.read(STATUS_PATH)) as ReturnType<typeof statusFrom>;
}

describe("stock decision reason observability", () => {
  it("records the no-viable reason in status and logs exactly one decision line", async () => {
    const fake = fakeFor("flat");
    const run = await runOrchestrator({
      ns: fake.ns,
      config: stockConfig(),
      runId: "run-stocks",
      now: () => 1_000,
      maxTicks: 1,
    });

    const reason = run.finalDecision?.stocks?.reason;
    expect(reason).toBeTruthy();
    expect(reason).toContain("no viable symbol");

    const status = statusFrom(fake);
    expect(status.stocks?.reason).toBe(reason);
    expect(status.stocks?.openPositions).toBe(0);

    const lines = decisionLines(fake);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`stocks: decision access=4s actions=0 reason=${reason}`);
  });

  it("reports the rally entry reason and the planned action count", async () => {
    const fake = fakeFor("rally-one");
    const run = await runOrchestrator({
      ns: fake.ns,
      config: stockConfig(),
      runId: "run-stocks",
      now: () => 1_000,
      maxTicks: 1,
    });

    const decision = run.finalDecision?.stocks;
    expect(decision?.actions).toHaveLength(1);
    expect(decision?.reason).toContain("entries 1");
    expect(decision?.reason).not.toContain("no viable symbol");

    const status = statusFrom(fake);
    expect(status.stocks?.reason).toBe(decision?.reason);
    expect(status.stocks?.openPositions).toBe(1);

    const lines = decisionLines(fake);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`stocks: decision access=4s actions=1 reason=${decision?.reason}`);
  });

  it("persists the reason across status ticks between stock updates (runOrchestrator)", async () => {
    const fake = fakeFor("flat");
    let nowMs = 1_000;
    const run = await runOrchestrator({
      ns: fake.ns,
      config: stockConfig(),
      runId: "run-stocks",
      maxTicks: 2,
      now: () => nowMs,
      tickDelayMs: 1_000,
      sleep: async (ms) => {
        nowMs += ms;
      },
    });

    // Tick 0 evaluates; tick 1 is 1 s later, inside the same market update, so
    // it produces no stock decision of its own.
    expect(run.ticks).toBe(2);
    const lines = decisionLines(fake);
    expect(lines).toHaveLength(1);
    const reason = reasonOf(lines[0] as string);
    expect(reason).toContain("no viable symbol");

    // Tick 1 still writes the stocks block on its status cadence. The reason can
    // only come from the loop-local threading: the tick itself never decided.
    expect(run.status.stocks?.reason).toBe(reason);
    expect(statusFrom(fake).stocks?.reason).toBe(reason);
  });

  it("logs one line per stock update, not per 1 s tick, with distinct reasons", async () => {
    const fake = fakeFor("rally-one");
    let nowMs = 1_000;
    let lastAdvanceAt = nowMs;
    const run = await runOrchestrator({
      ns: fake.ns,
      config: stockConfig(),
      runId: "run-stocks",
      maxTicks: 7,
      now: () => nowMs,
      tickDelayMs: 1_000,
      // Each 6 s of loop time is one market update: advance the fake market so
      // the second evaluation sees a genuinely later update.
      sleep: async (ms) => {
        nowMs += ms;
        if (nowMs - lastAdvanceAt >= 6_000) {
          fake.stock.advance(1);
          lastAdvanceAt += 6_000;
        }
      },
    });

    expect(run.ticks).toBe(7);
    const lines = decisionLines(fake);
    expect(lines).toHaveLength(2);
    const reasons = lines.map(reasonOf);
    expect(reasons[0]).toContain("entries 1");
    // The position now consumes the allocatable capital: a later, different
    // explanation proves the second evaluation really ran and was logged.
    expect(reasons[1]).toContain("no allocatable capital");
    expect(reasons[0]).not.toBe(reasons[1]);
    expect(fake.stock.inspect().update).toBe(1);
    expect(run.status.stocks?.reason).toBe(reasons[1]);
  });

  it("drives a throwing evaluation through the loop, logs the failure and recovers", async () => {
    const fake = fakeFor("rally-one");
    const failing = configWithThrowingEvaluation(stockConfig());
    let nowMs = 1_000;
    const statuses: Status[] = [];
    const run = await runOrchestrator({
      ns: fake.ns,
      config: failing.config,
      runId: "run-stocks",
      maxTicks: 2,
      now: () => nowMs,
      tickDelayMs: 6_000,
      sleep: async (ms) => {
        nowMs += ms;
        // The fault is transient: the next stock update evaluates normally.
        failing.heal();
      },
      stopWhen: ({ status }) => {
        statuses.push(status);
        return false;
      },
    });

    expect(run.ticks).toBe(2);
    expect(run.stoppedBecause).toBe("maxTicks");
    expect(run.status.runState).toBe("running");

    const lines = decisionLines(fake);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("stocks: decision access=4s actions=0 reason=evaluation failed: boom");
    expect(lines[1]).toContain("reason=entries 1");

    // The failed evaluation is surfaced in the status feed, not swallowed...
    expect(statuses[0]?.stocks?.reason).toBe("evaluation failed: boom");
    // ...and the next update evaluates normally.
    expect(run.status.stocks?.reason).toBe(reasonOf(lines[1] as string));
  });

  it("logs the planned action count even when execution refuses the trade", async () => {
    const fake = fakeFor("rally-one");
    const ns = nsWithStock(fake, { buyStock: () => 0 });
    const run = await runOrchestrator({
      ns,
      config: stockConfig(),
      runId: "run-stocks",
      now: () => 1_000,
      maxTicks: 1,
    });

    // The decision planned one entry, but the game refused it: the logged count
    // must describe the plan, not the (zero) number that executed.
    const decision = run.finalDecision?.stocks;
    expect(decision?.actions).toHaveLength(1);
    expect(fake.stock.inspect().trades).toEqual([]);
    expect(statusFrom(fake).stocks?.openPositions).toBe(0);

    const lines = decisionLines(fake);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`stocks: decision access=4s actions=1 reason=${decision?.reason}`);
  });

  it("omits the reason before the first evaluation instead of writing an empty string", async () => {
    const fake = fakeFor("flat");
    const config = stockConfig();
    // A prior action set 900 ms ago means this tick is between stock updates:
    // the module observes but never evaluates, so no decision line exists yet.
    await runTick({
      ns: fake.ns,
      config,
      ledger: createLedger("run-stocks", 0),
      runId: "run-stocks",
      tick: 0,
      now: 1_000,
      executor: createActionExecutor(fake.ns, { config }),
      lastStockActionAt: 900,
    });

    const status = statusFrom(fake);
    expect(status.stocks).toBeDefined();
    expect(Object.hasOwn(status.stocks as object, "reason")).toBe(false);
    expect(decisionLines(fake)).toHaveLength(0);
  });
});
