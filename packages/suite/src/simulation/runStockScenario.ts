/**
 * Headless stock-market scenario driver (A9).
 *
 * `runStockScenario(name)` loads one of the documented fixtures from
 * `testing/data/stocks/` and drives the *production* tick path — `runTick`,
 * which is observe → decide → act → persist — against the deterministic fake
 * market. Nothing here re-implements the strategy: the fixture supplies a
 * market scenario, the real module decides and executes, and the result exposes
 * what actually happened (trades, balance, positions, durable ledger, logs and
 * stock call counts) so acceptance and property tests can assert observable
 * outcomes.
 *
 * Cadence mirrors the game: the market advances once per `msPerStockUpdate`
 * and the orchestrator evaluates the stock module once per market update. The
 * fixture's series length bounds the number of updates, so a scenario never
 * invents ticks the fixture did not document.
 *
 * `resumeLedger` models a restart: a fresh world is built from the same fixture
 * and the earlier run's ledger is loaded, exactly as `loadLedger` would on a
 * real relaunch. Durable capability flags (shorts/order book) and tuning are
 * therefore re-derived, never re-probed.
 */

import type { Config } from "../config/types.ts";
import { DEFAULTS } from "../config/defaults.ts";
import { createActionExecutor } from "../orchestrator/act.ts";
import { createLedger } from "../orchestrator/ledger.ts";
import { runTick } from "../orchestrator/loop.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import type { Ledger } from "../orchestrator/types.ts";
import type {
  AccessTier,
  StockAction,
  StockDecision,
  StockObservation,
  StockPortfolio,
  StockPosition,
} from "../stocks/types.ts";
import { createFakeNs, type CallRecord, type FakeNsHandle } from "../testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";
import type { StockFixture, StockMarketSnapshot, StockTrade } from "../testing/stockMarket.ts";

const RUN_ID = "stock-scenario";

/** One observed stock cycle, before the executor touched the market. */
export interface StockScenarioCycle {
  /** Market update index (0-based) this tick ran on. */
  readonly update: number;
  readonly now: number;
  /** The immutable observation the production decision consumed. */
  readonly observation: StockObservation;
  /** The pure action set the production strategy produced. */
  readonly decision: StockDecision;
  /** Durable portfolio state before this tick, when the ledger had one. */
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
   * Resume from a ledger produced by an earlier scenario/run. The fresh world
   * starts from the fixture again, so this tests the durable-state path rather
   * than replaying in-memory positions.
   */
  readonly resumeLedger?: Ledger;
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
  /** The durable orchestrator ledger after the scenario. */
  readonly ledger: Ledger;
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

function stepMsOf(ns: Pick<NsPort, "stock">): number {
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
 * Drive one fixture through the production tick path.
 *
 * Exported for seeded property tests that synthesise a scenario rather than
 * loading a named file; `runStockScenario` is the public fixture-name entry.
 */
export async function runStockFixtureScenario(
  fixture: StockFixture,
  options: StockScenarioOptions = {},
): Promise<StockScenarioResult> {
  const config = scenarioConfig(fixture, options);
  const fake = createScenarioFake(fixture);
  const executor = createActionExecutor(fake.ns, { config });
  const stepMs = stepMsOf(fake.ns);
  const updates = Math.max(N.zero, Math.floor(options.maxUpdates ?? seriesUpdates(fixture)));

  let ledger: Ledger = options.resumeLedger ?? createLedger(RUN_ID, N.zero);
  let lastStockActionAt: number | undefined;
  let driven = N.zero;
  const actions: StockAction[] = [];
  const cycles: StockScenarioCycle[] = [];

  for (let update = N.zero; update < updates; update += N.one) {
    const now = update * stepMs;
    const before = snapshotOf(fake);
    const portfolioBefore = ledger.stocks?.portfolio;
    const result = await runTick({
      ns: fake.ns,
      config,
      ledger,
      runId: RUN_ID,
      tick: update,
      now,
      executor,
      ...(lastStockActionAt === undefined ? {} : { lastStockActionAt }),
    });
    driven += N.one;
    ledger = result.ledger;
    lastStockActionAt = result.stockActionAt ?? lastStockActionAt;

    const observation = result.observation.stocks;
    const decision = result.decision.stocks;
    const after = snapshotOf(fake);
    if (observation === undefined || decision === undefined) {
      // Stocks are disabled or the tick was not a stock update; the market
      // still advances so the fixture's series is consumed exactly once.
      if (update + N.one < updates) {
        fake.stock.advance(N.one);
      }
      continue;
    }

    actions.push(...decision.actions);
    cycles.push(
      Object.freeze({
        update,
        now,
        observation,
        decision,
        balanceBefore: before.money,
        balanceAfter: after.money,
        trades: Object.freeze(after.trades.slice(before.trades.length)),
        ...(portfolioBefore === undefined ? {} : { portfolioBefore }),
        ...(result.ledger.stocks?.portfolio === undefined
          ? {}
          : { portfolioAfter: result.ledger.stocks.portfolio }),
      }),
    );

    // A fixture documents one stock outcome. Once the production path has
    // produced its action set, stop consuming the series — unless the portfolio
    // just halted, where continuing proves the halt keeps entries stopped.
    const haltedNow = typeof result.ledger.stocks?.portfolio?.haltedAt === "number";
    const stop = options.runAllUpdates !== true && decision.actions.length > 0 && !haltedNow;
    if (stop) {
      break;
    }
    if (update + N.one < updates) {
      fake.stock.advance(N.one);
    }
  }

  const finalSnapshot = snapshotOf(fake);
  const haltedAt = ledger.stocks?.portfolio?.haltedAt;
  const shortsDisabled = ledger.stocks?.shortsDisabled !== undefined;
  const orderBookDisabled = ledger.stocks?.orderBookDisabled !== undefined;

  return Object.freeze({
    name: fixture.name,
    actions: Object.freeze([...actions]),
    trades: Object.freeze(finalSnapshot.trades.map((trade) => ({ ...trade }))),
    ledger,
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

/** Load a documented fixture by name and drive it through the production tick path. */
export async function runStockScenario(
  name: string,
  options: StockScenarioOptions = {},
): Promise<StockScenarioResult> {
  return runStockFixtureScenario(loadStockFixture(name), options);
}
