/**
 * Headless stock-market scenario driver (A9) for the dedicated stocks worker.
 *
 * `runStockFixtureScenario` drives one cycle of `runStocksCycle` per market
 * update against the deterministic fake market; that is the exact evaluation /
 * decision / execution path `stocks/worker.ts` runs each second. The worker
 * cadence helper still gates action sets to `actEveryStockUpdates ×
 * msPerStockUpdate`, so the fixture's series length bounds the updates.
 *
 * Durable state is persisted to `/data/stocks.json` by the same helper the
 * worker uses. `resumeState` models a restart: a fresh world is built from the
 * fixture and the earlier run's stock state is loaded, so durable fallback
 * flags and tuning are re-derived, never re-probed.
 */

import type { Config } from "../config/types.ts";
import { DEFAULTS } from "../config/defaults.ts";
import { runStocksCycle } from "../stocks/run.ts";
import { loadStocksFile, saveStocksFile } from "../stocks/state.ts";
import type {
  AccessTier,
  StockAction,
  StockDecision,
  StockObservation,
  StockPortfolio,
  StockPosition,
  StocksLedger,
  StocksStatus,
} from "../stocks/types.ts";
import { createFakeNs, type CallRecord, type FakeNsHandle } from "../testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";
import type { StockFixture, StockMarketSnapshot, StockTrade } from "../testing/stockMarket.ts";

/** One observed stock cycle, before the executor touched the market. */
export interface StockScenarioCycle {
  /** Market update index (0-based) this tick ran on. */
  readonly update: number;
  readonly now: number;
  /** The immutable observation the production decision consumed. */
  readonly observation: StockObservation;
  /** The pure action set the production strategy produced. */
  readonly decision: StockDecision;
  /** Durable portfolio state before this tick, when the state had one. */
  readonly portfolioBefore?: StockPortfolio;
  /** Durable portfolio state after this tick's action set. */
  readonly portfolioAfter?: StockPortfolio;
  /** Player cash observed before the action set. */
  readonly balanceBefore: number;
  /** Player cash after the action set. */
  readonly balanceAfter: number;
  /** Market trades the fake executed during this cycle. */
  readonly trades: readonly StockTrade[];
}

export interface StockScenarioOptions {
  /**
   * Resume from stock state produced by an earlier scenario/run. The fresh
   * world starts from the fixture again, so this tests durable state instead of
   * replaying in-memory positions.
   */
  readonly resumeState?: StocksLedger;
  /** Overrides for the stock config block (thresholds, loss limits, cadence). */
  readonly stocks?: Partial<Config["stocks"]>;
  /** Explicit full config; wins over `stocks` and the fixture-derived defaults. */
  readonly config?: Config;
  /** Cap the number of market updates driven (defaults to the fixture series). */
  readonly maxUpdates?: number;
  /**
   * Consume the whole fixture series instead of stopping at the first stock
   * action set. A named fixture documents one outcome (a rally entry, a crash
   * exit, a fallback probe), so the default stops once that decision fires.
   * Property tests pass `true` to exercise the full series, including the
   * ticks after a portfolio halt.
   */
  readonly runAllUpdates?: boolean;
}

export interface StockScenarioResult {
  readonly name: string;
  /** Every pure stock action the production strategy produced, in order. */
  readonly actions: readonly StockAction[];
  /** Every fill the fake market executed, with commission and update index. */
  readonly trades: readonly StockTrade[];
  /** The durable stock state after the scenario (also in `/data/stocks.json`). */
  readonly state: StocksLedger;
  /** Player cash after the scenario (the game's own wallet). */
  readonly balance: number;
  readonly positions: readonly StockPosition[];
  /** `ns.print` / `ns.tprint` lines, including the C3 order lines. */
  readonly logs: readonly string[];
  /** Stock-port call counts, e.g. `{ buyShort: 1 }` (prefix stripped). */
  readonly calls: Readonly<Record<string, number>>;
  readonly halted: boolean;
  readonly shortsDisabled: boolean;
  readonly orderBookDisabled: boolean;
  /** Access tier at the end of the scenario. */
  readonly access: AccessTier;
  /** Number of market updates driven. */
  readonly updates: number;
  /** Per-cycle trace for invariant tests; deterministic and frozen. */
  readonly cycles: readonly StockScenarioCycle[];
}

function withStockOverrides(
  base: Config["stocks"],
  override: Partial<Config["stocks"]>,
): Config["stocks"] {
  return {
    ...base,
    ...override,
    access: { ...base.access, ...(override.access ?? {}) },
    tuning: { ...base.tuning, ...(override.tuning ?? {}) },
  };
}

/**
 * A config shaped like a real run of this fixture: the fixture's reserve is the
 * shared reserve and no augmentation reserve can override it, so every stock
 * order is gated by exactly the scenario's documented capital. The always-on
 * Hacknet module is disabled so it cannot spend the same wallet.
 */
function scenarioConfig(fixture: StockFixture, options: StockScenarioOptions): Config {
  if (options.config !== undefined) {
    return options.config;
  }
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    augmentations: { ...base.augmentations, keepReserve: N.zero },
    spending: { ...base.spending, reserve: fixture.reserve },
    stocks: withStockOverrides(base.stocks, options.stocks ?? {}),
    hacknet: { ...base.hacknet, enabled: false },
  };
}

/**
 * An isolated world: one player, the fixture's market, no servers and no
 * factions. The phase machine therefore idles and cannot move the wallet, so
 * every balance change in the result is attributable to the stock module.
 */
function createScenarioFake(fixture: StockFixture): FakeNsHandle {
  const base = loadBn1Fixture("fresh");
  return createFakeNs({
    fixture: {
      ...base,
      servers: [],
      factions: [],
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money: fixture.balance },
      stock: { ...fixture, balance: fixture.balance },
    },
    scriptRam: {},
  });
}

function seriesUpdates(fixture: StockFixture): number {
  const lengths = Object.values(fixture.symbols).map((series) => series.ticks.length);
  return lengths.length === 0 ? 0 : Math.max(...lengths);
}

function stepMsOf(ns: Pick<FakeNsHandle["ns"], "stock">): number {
  try {
    const value = ns.stock.getConstants().msPerStockUpdate;
    if (Number.isFinite(value) && value > N.zero) {
      return value;
    }
  } catch {
    // Fall back to the pinned game constant; the fake always provides it.
  }
  return N.stockMsPerUpdate;
}

/** Stock-port call counts with the `stock.` prefix stripped. */
function countCalls(calls: readonly CallRecord[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const call of calls) {
    if (!call.method.startsWith("stock.")) {
      continue;
    }
    const method = call.method.slice("stock.".length);
    counts[method] = (counts[method] ?? 0) + 1;
  }
  return Object.freeze(counts);
}

function snapshotOf(fake: FakeNsHandle): StockMarketSnapshot {
  return fake.stock.inspect();
}

/**
 * Drive one fixture through the production stocks worker cycle once per market
 * update. Exported for seeded property tests; `runStockScenario` is the public
 * fixture-name entry.
 */
export async function runStockFixtureScenario(
  fixture: StockFixture,
  options: StockScenarioOptions = {},
): Promise<StockScenarioResult> {
  const config = scenarioConfig(fixture, options);
  const fake = createScenarioFake(fixture);
  const stepMs = stepMsOf(fake.ns);
  const updates = Math.max(N.zero, Math.floor(options.maxUpdates ?? seriesUpdates(fixture)));

  let state: StocksLedger =
    options.resumeState ??
    (() => {
      const loaded = loadStocksFile(fake.ns);
      return loaded.state;
    })();
  if (options.resumeState !== undefined) {
    saveStocksFile(fake.ns, options.resumeState, undefined);
  }
  let lastActionAt: number | undefined;
  let reason: string | undefined;
  let lastStatus: StocksStatus | undefined;
  let driven = N.zero;
  const actions: StockAction[] = [];
  const cycles: StockScenarioCycle[] = [];

  for (let update = N.zero; update < updates; update += N.one) {
    const now = update * stepMs;
    const before = snapshotOf(fake);
    const portfolioBefore = state.portfolio;
    const result = runStocksCycle(fake.ns, config, now, {
      state,
      cycle: update,
      ...(lastActionAt === undefined ? {} : { lastActionAt }),
      ...(reason === undefined ? {} : { reason }),
      savingFor: null,
      bitnodeComplete: false,
      persist: (candidate) => saveStocksFile(fake.ns, candidate, lastStatus) === null,
    });
    driven += N.one;
    state = result.state;
    lastActionAt = result.actionAt ?? lastActionAt;
    reason = result.reason;
    lastStatus = result.status;
    saveStocksFile(fake.ns, state, result.status);

    const after = snapshotOf(fake);
    if (result.decision === undefined) {
      if (update + N.one < updates) {
        fake.stock.advance(N.one);
      }
      continue;
    }

    actions.push(...result.decision.actions);
    cycles.push(
      Object.freeze({
        update,
        now,
        observation: result.observation,
        decision: result.decision,
        balanceBefore: before.money,
        balanceAfter: after.money,
        trades: Object.freeze(after.trades.slice(before.trades.length)),
        ...(portfolioBefore === undefined ? {} : { portfolioBefore }),
        ...(state.portfolio === undefined ? {} : { portfolioAfter: state.portfolio }),
      }),
    );

    // A fixture documents one stock outcome. Once the production path has
    // produced its action set, stop consuming the series — unless the portfolio
    // just halted, where continuing proves the halt keeps entries stopped.
    const haltedNow = typeof state.portfolio?.haltedAt === "number";
    const stop = options.runAllUpdates !== true && result.decision.actions.length > 0 && !haltedNow;
    if (stop) {
      break;
    }
    if (update + N.one < updates) {
      fake.stock.advance(N.one);
    }
  }

  const finalSnapshot = snapshotOf(fake);
  const haltedAt = state.portfolio?.haltedAt;
  const shortsDisabled = state.shortsDisabled !== undefined;
  const orderBookDisabled = state.orderBookDisabled !== undefined;

  return Object.freeze({
    name: fixture.name,
    actions: Object.freeze([...actions]),
    trades: Object.freeze(finalSnapshot.trades.map((trade) => ({ ...trade }))),
    state,
    balance: finalSnapshot.money,
    positions: Object.freeze(finalSnapshot.positions.map((position) => ({ ...position }))),
    logs: Object.freeze([...fake.inspect().logs]),
    calls: countCalls(fake.calls),
    halted: typeof haltedAt === "number",
    shortsDisabled,
    orderBookDisabled,
    access: finalSnapshot.access,
    updates: driven,
    cycles: Object.freeze(cycles),
  });
}

/** Load a documented fixture by name and drive it through the production worker cycle. */
export async function runStockScenario(
  name: string,
  options: StockScenarioOptions = {},
): Promise<StockScenarioResult> {
  return runStockFixtureScenario(loadStockFixture(name), options);
}
