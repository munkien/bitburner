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
 * - aggregate entries in one cycle never exceed allocatable capital,
 * - no entries open while the portfolio halt is active,
 * - a position at or past the per-position loss limit is always exited,
 * - a newly-tripped portfolio halt is justified by realized + unrealized P&L,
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

type Entry = Extract<StockScenarioResult["actions"][number], { kind: "enterLong" | "enterShort" }>;
type Exit = Extract<StockScenarioResult["actions"][number], { kind: "exitLong" | "exitShort" }>;

function assertEntries(
  observation: StockObservation,
  reserve: number,
  entries: readonly Entry[],
): void {
  const allocatable = Math.max(0, observation.balance - reserve - committedValue(observation));
  let aggregate = 0;

  for (const entry of entries) {
    const quote = findQuote(observation, entry.symbol);
    const position = findPosition(observation, entry.symbol);
    const held = (position?.longShares ?? 0) + (position?.shortShares ?? 0);
    const capacity = Math.max(0, quote.maxShares - held);

    expect(entry.shares).toBeGreaterThan(0);
    expect(entry.shares).toBeLessThanOrEqual(capacity);

    const price = entry.kind === "enterLong" ? quote.ask : quote.bid;
    expect(Number.isFinite(price) && price > 0).toBe(true);
    const notional = entry.shares * price + N.stockCommission;
    const cap = entry.capFraction * allocatable;
    expect(notional).toBeLessThanOrEqual(cap + tolerance(cap));

    expect(entry.capFraction).toBeGreaterThan(0);
    if (entry.capFraction !== 1) {
      // A multi-symbol split is bounded by the configured hard ceiling and the
      // tuning floor can only lower the per-symbol minimum, never raise the cap.
      expect(entry.capFraction).toBeLessThanOrEqual(
        STOP_LIMITS.maxFraction + tolerance(STOP_LIMITS.maxFraction),
      );
      expect(entry.capFraction).toBeGreaterThanOrEqual(
        STOP_LIMITS.tuning.minFractionFloor - tolerance(STOP_LIMITS.tuning.minFractionFloor),
      );
    }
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
  const before = cycle.portfolioBefore;
  const after = cycle.portfolioAfter;
  const wasHalted = typeof before?.haltedAt === "number";
  const isHalted = typeof after?.haltedAt === "number";

  if (isHalted && !wasHalted && after !== undefined) {
    const closedLong = new Set(
      cycle.decision.actions.flatMap((action) =>
        action.kind === "exitLong" ? [action.symbol] : [],
      ),
    );
    const closedShort = new Set(
      cycle.decision.actions.flatMap((action) =>
        action.kind === "exitShort" ? [action.symbol] : [],
      ),
    );
    let unrealized = 0;
    for (const position of observation.positions) {
      const quote = findQuote(observation, position.symbol);
      const mark = quote.price > 0 ? quote.price : undefined;
      if (
        !closedLong.has(position.symbol) &&
        position.longShares > 0 &&
        position.longAvgPrice > 0
      ) {
        unrealized +=
          ((mark ?? position.longAvgPrice) - position.longAvgPrice) * position.longShares;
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
    const totalPnl = after.realizedPnl + unrealized;
    const threshold = STOP_LIMITS.portfolioLossLimit * after.startValue;
    expect(totalPnl).toBeLessThanOrEqual(-threshold + tolerance(threshold));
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

    assertEntries(observation, fixture.reserve, entries);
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
