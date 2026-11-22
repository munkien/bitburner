/**
 * O2: the stock module explains itself.
 *
 * These tests drive the real `runTick`/`decide` path and assert observable
 * outcomes: the `stocks.reason` written to `/data/status.json`, the single
 * `stocks: decision …` log line per evaluation (never per 1 s tick), and the
 * synthesized failure decision when an evaluation throws.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { decide } from "../../packages/suite/src/orchestrator/decide.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act.ts";
import { createLedger, STATUS_PATH } from "../../packages/suite/src/orchestrator/ledger.ts";
import { observe } from "../../packages/suite/src/orchestrator/observe.ts";
import { runTick, stocksDecisionLine } from "../../packages/suite/src/orchestrator/loop.ts";
import type { Ledger } from "../../packages/suite/src/orchestrator/types.ts";
import type { StockObservation, StockQuote } from "../../packages/suite/src/stocks/types.ts";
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

function tickContext(config: Config, fake: FakeNsHandle, tick: number, now: number, extra = {}) {
  return {
    ns: fake.ns,
    config,
    ledger: createLedger("run-stocks", 0),
    runId: "run-stocks",
    tick,
    now,
    executor: createActionExecutor(fake.ns, { config }),
    ...extra,
  };
}

function decisionLines(fake: FakeNsHandle): string[] {
  return fake.inspect().logs.filter((line) => line.startsWith("stocks: decision "));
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

/**
 * Drive several real ticks with an explicit clock, threading the loop-local
 * stock state exactly as `runOrchestrator` does.
 */
async function runSequence(
  fake: FakeNsHandle,
  config: Config,
  nows: readonly number[],
  initialLedger: Ledger = createLedger("run-stocks", 0),
): Promise<Awaited<ReturnType<typeof runTick>>[]> {
  const executor = createActionExecutor(fake.ns, { config });
  const results: Awaited<ReturnType<typeof runTick>>[] = [];
  let ledger = initialLedger;
  let lastStockActionAt: number | undefined;
  let stockReason: string | undefined;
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
      ...(stockReason === undefined ? {} : { stockReason }),
    });
    ledger = result.ledger;
    lastStockActionAt = result.stockActionAt ?? lastStockActionAt;
    if (result.decision.stocks !== undefined) {
      stockReason = result.decision.stocks.reason;
    }
    results.push(result);
  }
  return results;
}

describe("stock decision reason observability", () => {
  it("records the no-viable reason in status and logs exactly one decision line", async () => {
    const fake = fakeFor("flat");
    const config = stockConfig();
    const result = await runTick(tickContext(config, fake, 0, 1_000));

    const reason = result.decision.stocks?.reason;
    expect(reason).toBeTruthy();
    expect(reason).toContain("no viable symbol");

    const status = statusFrom(fake);
    expect(status.stocks?.reason).toBe(reason);
    expect(status.stocks?.openPositions).toBe(0);

    const lines = decisionLines(fake);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`stocks: decision access=4s actions=0 reason=${reason}`);
  });

  it("reports the rally entry reason and the executed action count", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const result = await runTick(tickContext(config, fake, 0, 1_000));

    const decision = result.decision.stocks;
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

  it("logs once per stock update, not once per 1s tick, and persists the reason across status ticks", async () => {
    const fake = fakeFor("flat");
    // The stocks block is written every other tick; the reason must survive the
    // ticks in between even though the market is not evaluated on them.
    const config = stockConfig({ statusEveryTicks: 2 });
    // 1 s apart, well below the 6 s market cadence: only tick 0 evaluates.
    const results = await runSequence(fake, config, [1_000, 2_000, 3_000, 4_000]);

    const lines = decisionLines(fake);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("access=4s actions=0 reason=no viable symbol");

    const reason = results[0]?.decision.stocks?.reason;
    expect(reason).toBeTruthy();
    // Tick 0 and tick 2 are status-cadence ticks; tick 2 reuses tick 0's reason.
    expect(results[0]?.status.stocks?.reason).toBe(reason);
    expect(results[1]?.status.stocks).toBeUndefined();
    expect(results[2]?.status.stocks?.reason).toBe(reason);
    expect(results[3]?.status.stocks).toBeUndefined();
  });

  it("omits the reason before the first evaluation instead of writing an empty string", async () => {
    const fake = fakeFor("flat");
    const config = stockConfig();
    // A prior action set 900 ms ago means this tick is between stock updates:
    // the module observes but never evaluates, so no decision line exists yet.
    await runTick(tickContext(config, fake, 0, 1_000, { lastStockActionAt: 900 }));

    const status = statusFrom(fake);
    expect(status.stocks).toBeDefined();
    expect(Object.hasOwn(status.stocks as object, "reason")).toBe(false);
    expect(decisionLines(fake)).toHaveLength(0);
  });

  it("turns a throwing evaluation into the failure line and keeps the next tick alive", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const observation = observe(fake.ns, { stocks: { enabled: true } });
    const stocks = observation.stocks as StockObservation;

    // A getter that throws when the strategy reads quotes: a genuine exception
    // raised inside `decideStocks`, caught by the decide wrapper.
    const throwing: StockObservation = {
      ...stocks,
      get quotes(): readonly StockQuote[] {
        throw new Error("boom");
      },
    };

    const failed = decide({ ...observation, stocks: throwing }, config, createLedger("run", 0));
    expect(failed.stocks?.actions).toHaveLength(0);
    expect(failed.stocks?.halt).toBe("none");
    expect(failed.stocks?.reason).toBe("evaluation failed: boom");
    expect(stocksDecisionLine(throwing.access, failed.stocks!)).toBe(
      "stocks: decision access=4s actions=0 reason=evaluation failed: boom",
    );

    // The loop persists the failure text into the next status tick even though
    // that tick is between stock updates, and the tick itself completes.
    const statusTick = await runTick(
      tickContext(config, fake, 0, 1_000, {
        lastStockActionAt: 900,
        stockReason: failed.stocks?.reason,
      }),
    );
    expect(statusTick.decision.stocks).toBeUndefined();
    expect(statusFrom(fake).stocks?.reason).toBe("evaluation failed: boom");

    // The wrapper did not throw, so a later due tick still decides normally.
    const recovered = await runTick(tickContext(config, fake, 1, 2_000));
    expect(recovered.decision.stocks?.actions.length).toBeGreaterThan(0);
    expect(recovered.decision.stocks?.reason).toContain("entries");
  });
});
