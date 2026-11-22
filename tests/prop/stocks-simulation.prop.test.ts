/**
 * S9: property tests over 200 seeded markets.
 *
 * Each seed deterministically generates a volatile market (1–5 symbols, mixed
 * forecasts, price moves, liquidity caps, optional shorts/order book and an
 * optional pre-existing long). The scenario drives the production tick path for
 * the whole series, then this file verifies the invariants the spend gate and
 * the pure strategy must never break:
 *
 * - no entry exceeds the per-symbol cap (`capFraction × allocatable`),
 *   `getMaxShares`, or the shared reserve,
 * - the viable set `V` and `capFraction` are recomputed here from the
 *   observation + config and the action must match them (a `capFraction = 1`
 *   regression for `|V| > 1` therefore fails),
 * - aggregate entries in one cycle never exceed allocatable capital,
 * - no entries open while the portfolio halt is active,
 * - a position at or past the per-position loss limit is always exited,
 * - a newly-tripped portfolio halt is justified by realized + unrealized P&L
 *   *and* an independently computed breach always trips the stop (so disabling
 *   the halt entirely fails),
 * - a flat market produces no actions and no trades.
 *
 * The seed list is fixed, so a failure is reproducible from its printed seed.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import {
  runStockFixtureScenario,
  type StockScenarioResult,
} from "../../packages/suite/src/simulation/runStockScenario.ts";
import type {
  StockDecision,
  StockObservation,
  StockPosition,
  StockQuote,
} from "../../packages/suite/src/stocks/types.ts";
import { N } from "../../packages/suite/src/testing/numbers.ts";
import type {
  StockFixture,
  StockFixturePosition,
  StockTick,
} from "../../packages/suite/src/testing/stockMarket.ts";

const SEEDS = Array.from({ length: 200 }, (_, index) => 20_261_122 + index);
const TEST_TIMEOUT = 120_000;

const STOP_LIMITS = DEFAULTS.stocks;

interface SymbolSpec {
  readonly priceFactor: number;
  readonly forecast0: number;
  readonly forecast1: number;
  readonly move: number;
  readonly maxShares: number;
  readonly volatility: number;
}

interface MarketSpec {
  readonly symbolCount: number;
  readonly balance: number;
  readonly basePrice: number;
  readonly positionShares: number;
  readonly hasPosition: boolean;
  readonly shortsAvailable: boolean;
  readonly orderBookAvailable: boolean;
  readonly symbols: readonly SymbolSpec[];
}

const finite = (min: number, max: number) =>
  fc.double({ min, max, noNaN: true, noDefaultInfinity: true });

const marketArb: fc.Arbitrary<MarketSpec> = fc.record({
  symbolCount: fc.integer({ min: 1, max: 5 }),
  balance: fc.integer({ min: 2_000_000_000, max: 200_000_000_000 }),
  basePrice: finite(2, 200),
  positionShares: fc.integer({ min: 1, max: 2_000_000_000 }),
  hasPosition: fc.boolean(),
  shortsAvailable: fc.boolean(),
  orderBookAvailable: fc.boolean(),
  symbols: fc.array(
    fc.record({
      priceFactor: finite(0.5, 2),
      forecast0: finite(0.01, 0.99),
      forecast1: finite(0.01, 0.99),
      move: finite(-0.45, 0.7),
      maxShares: fc.integer({ min: 100, max: 20_000_000_000 }),
      volatility: finite(0.005, 0.2),
    }),
    { minLength: 5, maxLength: 5 },
  ),
});

function tick(price: number, forecast: number, spec: SymbolSpec): StockTick {
  const ask = price * 1.001 + 0.01;
  return {
    price,
    ask,
    bid: price * 0.999 - 0.01,
    forecast,
    maxShares: spec.maxShares,
    volatility: spec.volatility,
  };
}

function fixtureFromSpec(seed: number, spec: MarketSpec): StockFixture {
  const symbols: Record<string, { ticks: readonly StockTick[] }> = {};
  const positions: Record<string, StockFixturePosition> = {};

  for (let index = 0; index < spec.symbolCount; index += 1) {
    const symbolSpec = spec.symbols[index];
    if (symbolSpec === undefined) {
      throw new Error(`seed ${seed}: missing generated symbol spec`);
    }
    const symbol = `S${String(index).padStart(2, "0")}`;
    const price0 = spec.basePrice * symbolSpec.priceFactor;
    const price1 = price0 * (1 + symbolSpec.move);
    symbols[symbol] = {
      ticks: [
        tick(price0, symbolSpec.forecast0, symbolSpec),
        tick(price1, symbolSpec.forecast1, symbolSpec),
        tick(price1, symbolSpec.forecast1, symbolSpec),
      ],
    };
    if (spec.hasPosition && index === 0) {
      positions[symbol] = {
        longShares: Math.min(spec.positionShares, symbolSpec.maxShares),
        longAvgPrice: price0,
        shortShares: 0,
        shortAvgPrice: 0,
      };
    }
  }

  return {
    name: `seeded-${seed}`,
    description: `seeded volatile market ${seed}`,
    access: "4s",
    balance: spec.balance,
    reserve: 1_000_000_000,
    shortsAvailable: spec.shortsAvailable,
    // Source-File 8 L3 implies L2; a fixture cannot model the book otherwise.
    orderBookAvailable: spec.orderBookAvailable && spec.shortsAvailable,
    positions,
    symbols,
  };
}

function findQuote(observation: StockObservation, symbol: string): StockQuote {
  const quote = observation.quotes.find((candidate) => candidate.symbol === symbol);
  if (quote === undefined) {
    throw new Error(`no quote observed for ${symbol}`);
  }
  return quote;
}

function findPosition(observation: StockObservation, symbol: string): StockPosition | undefined {
  return observation.positions.find((candidate) => candidate.symbol === symbol);
}

function committedValue(observation: StockObservation): number {
  let committed = 0;
  for (const position of observation.positions) {
    const quote = findQuote(observation, position.symbol);
    const mark = Number.isFinite(quote.price) && quote.price > 0 ? quote.price : 0;
    committed +=
      position.longShares * (mark > 0 ? mark : position.longAvgPrice) +
      position.shortShares * (mark > 0 ? mark : position.shortAvgPrice);
  }
  return committed;
}

function tolerance(value: number): number {
  return Math.max(1, Math.abs(value)) * 1e-9;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Forecast 0.5 is neutral; `edge = forecast - 0.5` (spec § 7.2). */
const FORECAST_NEUTRAL = 0.5;
/** Absorb decimal-forecast representation error only, as the spec gate does. */
const EDGE_TOLERANCE = Number.EPSILON * 16;

/**
 * The per-symbol threshold the spec's gate must use (spec § 7.2/§ 7.7): the
 * persisted tuned value clamped to the tuning bounds, or the configured entry
 * threshold when the symbol has no history. Recomputed from the cycle's policy
 * map — never read from the action under test.
 */
function specThreshold(symbol: string, tuning: StockDecision["tuning"]): number {
  const tuned = tuning[symbol]?.threshold;
  if (typeof tuned === "number" && Number.isFinite(tuned) && tuned >= 0) {
    return clamp(tuned, STOP_LIMITS.tuning.minThreshold, STOP_LIMITS.tuning.maxThreshold);
  }
  return STOP_LIMITS.entryThreshold;
}

/** The per-symbol tuned `minFraction`, clamped to the spec's tuning bounds. */
function specMinFraction(symbol: string, tuning: StockDecision["tuning"]): number {
  const tuned = tuning[symbol]?.minFraction;
  if (typeof tuned === "number" && Number.isFinite(tuned) && tuned >= 0) {
    return clamp(
      tuned,
      STOP_LIMITS.tuning.minFractionFloor,
      Math.min(STOP_LIMITS.maxFraction, STOP_LIMITS.tuning.minFractionCeiling),
    );
  }
  return STOP_LIMITS.minFraction;
}

/**
 * Recompute the spec's viable set `V` from the observation and policy alone
 * (spec § 7.2): a usable forecast, `|edge| >= threshold`, `maxShares > 0`,
 * `price > 0`, and a permitted side. Deliberately independent of the strategy
 * module so a mutation there cannot move the oracle.
 */
function specViableSymbols(
  observation: StockObservation,
  tuning: StockDecision["tuning"],
): readonly string[] {
  const viable: string[] = [];
  for (const quote of observation.quotes) {
    if (quote.forecast === null || !Number.isFinite(quote.forecast)) {
      continue;
    }
    const edge = quote.forecast - FORECAST_NEUTRAL;
    if (!Number.isFinite(quote.price) || quote.price <= 0) {
      continue;
    }
    if (!Number.isFinite(quote.maxShares) || quote.maxShares <= 0) {
      continue;
    }
    const side = edge > 0 ? "long" : "short";
    if (side === "short" && observation.shortsDisabled) {
      continue;
    }
    if (Math.abs(edge) + EDGE_TOLERANCE < specThreshold(quote.symbol, tuning)) {
      continue;
    }
    viable.push(quote.symbol);
  }
  return viable;
}

/** Spec § 7.3: a lone viable symbol takes all; otherwise an equal-weight split. */
function specCapFraction(
  symbol: string,
  viableCount: number,
  tuning: StockDecision["tuning"],
): number {
  if (viableCount === 1) {
    return 1;
  }
  return clamp(1 / viableCount, specMinFraction(symbol, tuning), STOP_LIMITS.maxFraction);
}

type Entry = Extract<StockScenarioResult["actions"][number], { kind: "enterLong" | "enterShort" }>;
type Exit = Extract<StockScenarioResult["actions"][number], { kind: "exitLong" | "exitShort" }>;

function assertEntries(
  observation: StockObservation,
  reserve: number,
  tuning: StockDecision["tuning"],
  entries: readonly Entry[],
): void {
  const viable = specViableSymbols(observation, tuning);
  const viableSet = new Set(viable);
  const allocatable = Math.max(0, observation.balance - reserve - committedValue(observation));
  const symbols = entries.map((entry) => entry.symbol);
  // At most one entry per viable symbol: a duplicated entry would double-spend
  // a single symbol's slice.
  expect(new Set(symbols).size).toBe(symbols.length);
  expect(entries.length).toBeLessThanOrEqual(viable.length);
  let aggregate = 0;

  for (const entry of entries) {
    // Only a symbol the spec calls viable may be entered, and its cap must be
    // the spec's own recomputed split — not whatever `capFraction` the action
    // carries.
    expect(viableSet.has(entry.symbol)).toBe(true);
    const expectedCap = specCapFraction(entry.symbol, viable.length, tuning);
    expect(
      Math.abs(entry.capFraction - expectedCap),
      `action capFraction ${entry.capFraction} must equal spec ${expectedCap} ` +
        `(|V|=${viable.length}) for ${entry.symbol}`,
    ).toBeLessThanOrEqual(tolerance(expectedCap));
    if (viable.length > 1) {
      // The equal-weight split must never collapse into "buy it all": this is
      // exactly the violation a `capFraction = 1` regression would produce.
      expect(entry.capFraction).toBeLessThanOrEqual(
        STOP_LIMITS.maxFraction + tolerance(STOP_LIMITS.maxFraction),
      );
      expect(entry.capFraction).toBeLessThan(1);
    } else {
      // `capFraction = 1` is correct only when the recomputed |V| === 1.
      expect(entry.capFraction).toBe(1);
    }

    const quote = findQuote(observation, entry.symbol);
    const position = findPosition(observation, entry.symbol);
    const held = (position?.longShares ?? 0) + (position?.shortShares ?? 0);
    const capacity = Math.max(0, quote.maxShares - held);

    expect(entry.shares).toBeGreaterThan(0);
    expect(entry.shares).toBeLessThanOrEqual(capacity);

    const price = entry.kind === "enterLong" ? quote.ask : quote.bid;
    expect(Number.isFinite(price) && price > 0).toBe(true);
    const notional = entry.shares * price + N.stockCommission;
    // Size against the spec-computed cap, not the action's self-reported field.
    const cap = expectedCap * allocatable;
    expect(notional).toBeLessThanOrEqual(cap + tolerance(cap));

    aggregate += notional;
  }

  expect(aggregate).toBeLessThanOrEqual(allocatable + tolerance(allocatable));
}

function assertLossExits(observation: StockObservation, exits: readonly Exit[]): void {
  const limit = STOP_LIMITS.perPositionLossLimit;

  for (const exit of exits) {
    const position = findPosition(observation, exit.symbol);
    const quote = findQuote(observation, exit.symbol);
    if (position === undefined) {
      throw new Error(`exit for unobserved position ${exit.symbol}`);
    }
    if (exit.kind === "exitLong") {
      expect(exit.shares).toBe(position.longShares);
      const entryValue = position.longAvgPrice * exit.shares;
      if (exit.reason.includes("per-position loss")) {
        const loss = (position.longAvgPrice - quote.price) * exit.shares;
        expect(loss + tolerance(entryValue)).toBeGreaterThanOrEqual(limit * entryValue);
      }
    } else {
      expect(exit.shares).toBe(position.shortShares);
      const entryValue = position.shortAvgPrice * exit.shares;
      if (exit.reason.includes("per-position loss")) {
        const loss = (quote.price - position.shortAvgPrice) * exit.shares;
        expect(loss + tolerance(entryValue)).toBeGreaterThanOrEqual(limit * entryValue);
      }
    }
  }

  // The inverse direction: a position already past the limit must be closed,
  // regardless of which side and of the forecast at this cycle.
  const exitKeys = new Set(exits.map((exit) => `${exit.kind}:${exit.symbol}`));
  for (const position of observation.positions) {
    const quote = findQuote(observation, position.symbol);
    if (!(quote.price > 0)) {
      continue;
    }
    if (position.longShares > 0 && position.longAvgPrice > 0) {
      const entryValue = position.longAvgPrice * position.longShares;
      const loss = (position.longAvgPrice - quote.price) * position.longShares;
      if (loss + tolerance(entryValue) >= limit * entryValue) {
        expect(exitKeys.has(`exitLong:${position.symbol}`)).toBe(true);
      }
    }
    if (position.shortShares > 0 && position.shortAvgPrice > 0) {
      const entryValue = position.shortAvgPrice * position.shortShares;
      const loss = (quote.price - position.shortAvgPrice) * position.shortShares;
      if (loss + tolerance(entryValue) >= limit * entryValue) {
        expect(exitKeys.has(`exitShort:${position.symbol}`)).toBe(true);
      }
    }
  }
}

function assertHalt(
  observation: StockObservation,
  cycle: StockScenarioResult["cycles"][number],
): void {
  // Unknown exposure means the strategy deliberately skipped halt evaluation.
  if (!observation.positionsValid) {
    return;
  }
  const before = cycle.portfolioBefore;
  const after = cycle.portfolioAfter;
  if (after === undefined) {
    return;
  }
  const startValue = after.startValue;
  if (!Number.isFinite(startValue) || startValue <= 0) {
    return;
  }

  // Recompute total P&L independently of the implementation's halt flag.
  // Realized P&L comes from the durable portfolio; unrealized P&L marks the
  // still-open book, excluding any side this cycle's exits close (its P&L has
  // already moved into realized).
  const realized = Number.isFinite(after.realizedPnl) ? after.realizedPnl : 0;
  const closedLong = new Set(
    cycle.decision.actions.flatMap((action) => (action.kind === "exitLong" ? [action.symbol] : [])),
  );
  const closedShort = new Set(
    cycle.decision.actions.flatMap((action) =>
      action.kind === "exitShort" ? [action.symbol] : [],
    ),
  );
  let unrealized = 0;
  for (const position of observation.positions) {
    const quote = findQuote(observation, position.symbol);
    const mark = Number.isFinite(quote.price) && quote.price > 0 ? quote.price : undefined;
    if (!closedLong.has(position.symbol) && position.longShares > 0 && position.longAvgPrice > 0) {
      unrealized += ((mark ?? position.longAvgPrice) - position.longAvgPrice) * position.longShares;
    }
    if (
      !closedShort.has(position.symbol) &&
      position.shortShares > 0 &&
      position.shortAvgPrice > 0
    ) {
      unrealized +=
        (position.shortAvgPrice - (mark ?? position.shortAvgPrice)) * position.shortShares;
    }
  }
  const totalPnl = realized + unrealized;
  const lossThreshold = STOP_LIMITS.portfolioLossLimit * startValue;
  const slack = tolerance(lossThreshold);
  const isHalted = typeof after.haltedAt === "number";

  // breach => halt: an independent breach must always trip the durable stop.
  // (A mutation that forces `haltedAt = null` fails here.)
  if (totalPnl <= -lossThreshold - slack) {
    expect(
      isHalted,
      `portfolio halt missing: total PnL ${totalPnl} <= -${lossThreshold} ` +
        `(portfolioLossLimit ${STOP_LIMITS.portfolioLossLimit}, startValue ${startValue})`,
    ).toBe(true);
  }
  // recovery => cleared: a non-negative total may not leave a stale halt.
  if (totalPnl >= slack) {
    expect(
      after.haltedAt,
      `portfolio halt not cleared at non-negative total PnL ${totalPnl}`,
    ).toBeNull();
  }
  // halt => justified: a newly-tripped halt must be backed by a real breach.
  const wasHalted = typeof before?.haltedAt === "number";
  if (isHalted && !wasHalted) {
    expect(totalPnl).toBeLessThanOrEqual(-lossThreshold + slack);
  }
}

function assertScenario(result: StockScenarioResult, fixture: StockFixture): void {
  for (const cycle of result.cycles) {
    const observation = cycle.observation;
    const entries = cycle.decision.actions.filter(
      (action): action is Entry => action.kind === "enterLong" || action.kind === "enterShort",
    );
    const exits = cycle.decision.actions.filter(
      (action): action is Exit => action.kind === "exitLong" || action.kind === "exitShort",
    );

    if (cycle.decision.halt === "portfolio") {
      expect(entries).toHaveLength(0);
    }

    assertEntries(observation, fixture.reserve, cycle.decision.tuning, entries);
    assertLossExits(observation, exits);
    assertHalt(observation, cycle);

    // Any filled entry leaves the shared reserve intact: exits may pay a
    // commission, but they run before entries and the entry gate is evaluated
    // against the live balance.
    const filledEntry = cycle.trades.some(
      (trade) => trade.side === "buy" || trade.side === "short",
    );
    if (filledEntry) {
      expect(cycle.balanceAfter).toBeGreaterThanOrEqual(
        fixture.reserve - tolerance(fixture.reserve),
      );
    }
  }
}

describe("stock simulation property gates", () => {
  it(
    "200 seeded volatile markets respect caps, reserve, exits and the halt",
    async () => {
      let checked = 0;
      for (const seed of SEEDS) {
        const [spec] = fc.sample(marketArb, { seed, numRuns: 1 });
        if (spec === undefined) {
          throw new Error(`seed ${seed}: no market generated`);
        }
        const fixture = fixtureFromSpec(seed, spec);
        const result = await runStockFixtureScenario(fixture, { runAllUpdates: true });
        try {
          assertScenario(result, fixture);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`seed ${seed}: ${message}`);
        }
        checked += 1;
      }
      expect(checked).toBe(SEEDS.length);
    },
    TEST_TIMEOUT,
  );

  it(
    "200 seeded flat markets are inert",
    async () => {
      let checked = 0;
      for (const seed of SEEDS) {
        const [spec] = fc.sample(
          fc.record({
            balance: fc.integer({ min: 2_000_000_000, max: 200_000_000_000 }),
            price: finite(2, 200),
            symbolCount: fc.integer({ min: 1, max: 5 }),
            maxShares: fc.integer({ min: 100, max: 20_000_000_000 }),
          }),
          { seed, numRuns: 1 },
        );
        if (spec === undefined) {
          throw new Error(`seed ${seed}: no flat market generated`);
        }
        const symbols: Record<string, { ticks: readonly StockTick[] }> = {};
        for (let index = 0; index < spec.symbolCount; index += 1) {
          const symbolSpec: SymbolSpec = {
            priceFactor: 1,
            forecast0: 0.5,
            forecast1: 0.5,
            move: 0,
            maxShares: spec.maxShares,
            volatility: 0.01,
          };
          symbols[`S${String(index).padStart(2, "0")}`] = {
            ticks: [tick(spec.price, 0.5, symbolSpec), tick(spec.price, 0.5, symbolSpec)],
          };
        }
        const fixture: StockFixture = {
          name: `flat-${seed}`,
          description: `seeded flat market ${seed}`,
          access: "4s",
          balance: spec.balance,
          reserve: 1_000_000_000,
          shortsAvailable: false,
          orderBookAvailable: false,
          positions: {},
          symbols,
        };
        const result = await runStockFixtureScenario(fixture, { runAllUpdates: true });
        expect(result.actions).toEqual([]);
        expect(result.trades).toEqual([]);
        expect(result.ledger.stocks?.tuning ?? {}).toEqual({});
        checked += 1;
      }
      expect(checked).toBe(SEEDS.length);
    },
    TEST_TIMEOUT,
  );
});
