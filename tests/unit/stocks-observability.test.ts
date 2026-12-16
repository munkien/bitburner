/**
 * Stock module observability in the dedicated stocks worker.
 *
 * These tests drive the real worker loop/cycle and assert:
 * - `stocks.reason` lands in `/data/stocks.json` (and therefore in status.json
 *   when the orchestrator merges it);
 * - exactly one `stocks: decision …` print line per stock evaluation, never per
 *   one-second poll;
 * - a throwing decision becomes a failed-evaluation reason and recovers;
 * - a refused trade still logs the planned action count.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load.ts";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns.ts";
import { runStocksCycle } from "../../packages/suite/src/stocks/run.ts";
import { loadStocksFile } from "../../packages/suite/src/stocks/state.ts";
import type { StockPort } from "../../packages/suite/src/stocks/types.ts";
import { runStocksWorker } from "../../packages/suite/src/stocks/worker.ts";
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
    hacknet: { ...base.hacknet, enabled: false },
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

function decisionLines(logs: readonly string[]): string[] {
  return logs.filter((line) => line.startsWith("stocks: decision "));
}

/** The text after `reason=` on a decision line, verbatim. */
function reasonOf(line: string): string {
  const marker = "reason=";
  const index = line.indexOf(marker);
  return index < 0 ? "" : line.slice(index + marker.length);
}

describe("stock decision reason observability", () => {
  it("records the no-viable reason in /data/stocks.json and logs exactly one decision line", () => {
    const fake = fakeFor("flat");
    const config = stockConfig();
    fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    const reason = result.decision?.reason;
    expect(reason).toBeTruthy();
    expect(reason).toContain("no viable symbol");
    expect(result.status?.reason).toBe(reason);
    expect(result.status?.openPositions).toBe(0);

    const lines = decisionLines(fake.inspect().logs);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`stocks: decision access=4s actions=0 reason=${reason}`);
  });

  it("reports the rally entry reason and the planned action count", () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    const decision = result.decision;
    expect(decision?.actions).toHaveLength(1);
    expect(decision?.reason).toContain("entries 1");
    expect(decision?.reason).not.toContain("no viable symbol");
    expect(result.status?.reason).toBe(decision?.reason);
    expect(result.status?.openPositions).toBe(1);

    const lines = decisionLines(fake.inspect().logs);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`stocks: decision access=4s actions=1 reason=${decision?.reason}`);
  });

  it("logs one line per stock update, not per 1 s worker poll, with distinct reasons", async () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
    let nowMs = 1_000;
    let lastAdvanceAt = nowMs;
    await runStocksWorker(fake.ns, {
      maxCycles: 7,
      now: () => nowMs,
      sleep: async () => {
        nowMs += 1_000;
        if (nowMs - lastAdvanceAt >= 6_000) {
          fake.stock.advance(1);
          lastAdvanceAt += 6_000;
        }
      },
    });

    const lines = decisionLines(fake.inspect().logs);
    expect(lines).toHaveLength(2);
    const reasons = lines.map(reasonOf);
    expect(reasons[0]).toContain("entries 1");
    expect(reasons[1]).toContain("no allocatable capital");
    expect(reasons[0]).not.toBe(reasons[1]);
    expect(fake.stock.inspect().update).toBe(1);
    expect(loadStocksFile(fake.ns).status?.reason).toBe(reasons[1]);
  });

  it("drives a throwing evaluation through the cycle, logs the failure and recovers", () => {
    const fake = fakeFor("rally-one");
    const failing = configWithThrowingEvaluation(stockConfig());
    const first = runStocksCycle(fake.ns, failing.config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });
    expect(decisionLines(fake.inspect().logs)[0]).toBe(
      "stocks: decision access=4s actions=0 reason=evaluation failed: boom",
    );
    expect(first.status?.reason).toBe("evaluation failed: boom");

    failing.heal();
    const second = runStocksCycle(fake.ns, failing.config, 7_000, {
      state: first.state,
      cycle: 1,
      ...(first.actionAt === undefined ? {} : { lastActionAt: first.actionAt }),
    });
    const lines = decisionLines(fake.inspect().logs);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("reason=entries 1");
    expect(second.status?.reason).toBe(reasonOf(lines[1] as string));
  });

  it("logs the planned action count even when execution refuses the trade", () => {
    const fake = fakeFor("rally-one");
    const config = stockConfig();
    const ns = nsWithStock(fake, { buyStock: () => 0 });
    const result = runStocksCycle(ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });

    expect(result.decision?.actions).toHaveLength(1);
    expect(fake.stock.inspect().trades).toEqual([]);
    expect(result.status?.openPositions).toBe(0);

    const lines = decisionLines(fake.inspect().logs);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`stocks: decision access=4s actions=1 reason=${result.decision?.reason}`);
  });

  it("omits the reason before the first evaluation instead of writing an empty string", () => {
    const fake = fakeFor("flat");
    const config = stockConfig();
    const result = runStocksCycle(fake.ns, config, 1_000, {
      state: { tuning: {} },
      cycle: 0,
      // A prior action set 900 ms ago means this cycle is between stock updates.
      lastActionAt: 900,
    });

    expect(result.status).toBeDefined();
    expect(Object.hasOwn(result.status as object, "reason")).toBe(false);
    expect(decisionLines(fake.inspect().logs)).toHaveLength(0);
  });
});
