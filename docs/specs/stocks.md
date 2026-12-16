---
delivery_mode: autonomous
---

# Spec: Bitburner v3 — Stock Market (Milestone 2 / A9)

Mode: Standard · Model tier: local · Delivery: autonomous
Interview: `interview.md` (clarity 0.84, passed)
Research: `research/stock-api-v3.md` (source-verified against pinned v3.0.1)

## 1. Purpose

Add a stock-trading system to the headless suite: buy market access through the
single budget, trade the game's own forecast signal with opportunity-driven
position caps, auto-tune the entry policy in a durable ledger, support shorts and
order-book limit orders where the game allows them (with durable one-probe
fallbacks where it does not), and exit on forecast reversal or configured loss
limits. Stocks run as an always-on module alongside the hacking economy, sharing
one reserve and one spending gate.

A9 acceptance is mock-market based: six volatile fixtures with exact expected
outcomes plus seeded property tests over 200 markets.

## 2. Tech Stack

Unchanged from the accepted suite (see `packages/suite/src/**`, `package.json`):
TypeScript 7.0.2, Node 22.22.3, Vitest 5.1.1, fast-check 4.10.3, ajv 8.20.0.
No new dependency is required for this milestone.

## 3. Game API Surface (v3.0.1, verified)

Everything is `ns.stock.*`; there is no singularity requirement. See
`research/stock-api-v3.md` for the source evidence.

| Call | Requires | Use |
|---|---|---|
| `hasWseAccount` / `purchaseWseAccount` | — | access ladder, $200m |
| `hasTixApiAccess` / `purchaseTixApi` | WSE | access ladder, $5b |
| `has4SDataTixApi` / `purchase4SMarketDataTixApi` | TIX | forecast API, $25b |
| `getConstants` | — | access costs, commission |
| `getSymbols`, `getPrice`, `getAskPrice`, `getBidPrice`, `getMaxShares`, `getPurchaseCost`, `getSaleGain`, `getPosition` | TIX | quotes, sizing |
| `getForecast`, `getVolatility` | 4S TIX API | signals |
| `buyStock`, `sellStock` | TIX | market orders |
| `buyShort`, `sellShort` | TIX + (BN8 or SF8 L2) | shorts (probe once) |
| `placeOrder`, `cancelOrder`, `getOrders` | TIX + (BN8 or SF8 L3) | limit orders (probe once) |

Timing: the market updates every 6 s (`msPerStockUpdate`), so the module acts at
most once per stock update, not once per 1 s orchestrator tick.

## 4. Module Layout

New: `packages/suite/src/stocks/`

- `types.ts` — `StockObservation`, `StockAction`, `StockDecision`, `StockLedger`, `AccessTier`.
- `observe.ts` — `observeStocks(ns): StockObservation`: the only stock reads. Never throws for a missing capability; records `access` flags and a `reason`.
- `access.ts` — `nextAccessPurchase(obs, config, ledger): AccessPlan | null` and `purchaseAccess(...)`: the ladder, net-worth multiple, access spend cap, budget gate.
- `strategy.ts` — pure `decideStocks(obs, config, ledger): StockDecision`: viability, allocation, entries, exits, shorts, limit orders, loss halts, tuning updates. No `ns` access.
- `tuning.ts` — pure EWMA update + bounded threshold/minFraction adjustment, persisted into `ledger.stocks.tuning`.
- `execute.ts` — `executeStocks(decision, ns, config, ledger): StockExecution`: the only stock writes; one-probe fallbacks for shorts/order book; C3 log line per order; ledger-before-trade persistence.
- `index.ts` — public exports.

### 4.0 Worker extraction (#16)

Stocks now run in `stocks/worker.ts` (pushed entrypoint) rather than inside
`orchestrator/worker.ts`. The worker owns `ns.stock.*` and the single-writer
`/data/stocks.json` (`{ version: 1, state: StocksLedger, status?: StocksStatus }`);
the orchestrator only launches it and merges its `status` block into
`/data/status.json` without overwriting the module file. Launch requires the
script on `home` with enough free home RAM; the supervisor kills and restarts
it on bridge restarts. It re-reads `/data/config.json` every 1 s poll, acts at
most once per `stocks.actEveryStockUpdates × msPerStockUpdate`, and writes the
status slice every `stocks.statusEveryTicks` worker cycles. It reads
`/data/status.json` (`savingFor`, `bitnodeComplete`) and holds new entries and
access purchases while main is saving for an augmentation; exits still run.
Every access purchase and entry re-checks live money, so a concurrent phase
purchase cannot breach the shared reserve or a cap.

### 4.1 Pinned types

```ts
type AccessTier = "none" | "wse" | "tix" | "4s";

interface StockQuote {
  readonly symbol: string;
  readonly price: number;
  readonly ask: number;
  readonly bid: number;
  readonly maxShares: number;
  readonly forecast: number | null;   // null without 4S TIX API
  readonly volatility: number | null; // null without 4S TIX API
}

interface StockPosition {
  readonly symbol: string;
  readonly longShares: number;
  readonly longAvgPrice: number;
  readonly shortShares: number;
  readonly shortAvgPrice: number;
}

interface StockObservation {
  readonly now: number;
  readonly access: AccessTier;
  readonly costs: { readonly wse: number; readonly tix: number; readonly fourS: number };
  readonly quotes: readonly StockQuote[];
  readonly positions: readonly StockPosition[];
  readonly shortsDisabled: boolean;
  readonly orderBookDisabled: boolean;
  readonly openOrders: readonly OpenOrder[];
  readonly reason?: string; // e.g. "no TIX access (cost 5200000000, balance 1000)"
}

type StockAction =
  | { readonly kind: "enterLong" | "enterShort"; readonly symbol: string; readonly shares: number; readonly limitPrice: number | null }
  | { readonly kind: "exitLong" | "exitShort"; readonly symbol: string; readonly shares: number; readonly reason: string }
  | { readonly kind: "placeLimit"; readonly order: OpenOrder }
  | { readonly kind: "cancelOrder"; readonly order: OpenOrder; readonly reason: string }
  | { readonly kind: "buyAccess"; readonly tier: Exclude<AccessTier, "none"> };

interface StockDecision {
  readonly actions: readonly StockAction[];
  readonly halt: "none" | "portfolio";
  readonly reason?: string;
  readonly tuning: Readonly<Record<string, TuningState>>;
}

interface OpenOrder {
  readonly symbol: string;
  readonly shares: number;
  readonly price: number;
  readonly type: "LimitBuy" | "LimitSell";
  readonly position: "Long" | "Short";
  readonly submittedAt: number;
}
```

Integration: the pre-#16 orchestrator wiring below is historical; § 4.0
supersedes it with the dedicated worker and `/data/stocks.json` ownership.

| File | Change |
|---|---|
| `orchestrator/ns.ts` | add `stock: StockPort` to `NsPort` (reads + writes used above) |
| `orchestrator/types.ts` | `Observation.stocks?: StockObservation`; `Decision.stocks?: StockDecision`; `StockLedger` lives under `Ledger.stocks?: StocksLedger` |
| `orchestrator/observe.ts` | populate `observed.stocks` when `config.stocks.enabled` |
| `orchestrator/decide.ts` | call `decideStocks(...)` and attach the result; the phase machine is unchanged |
| `orchestrator/act.ts` | execute `decision.stocks` through `executeStocks`; stocks actions never block the phase machine |
| `testing/fakeNs.ts` | implement the stock port backed by a deterministic fake market |
| `testing/stockMarket.ts` (new) | the fake market engine |
| `testing/fixtures.ts` | `loadStockFixture(name)` + attach a market to `loadBn1Fixture` |
| `simulation/runBn1Simulation.ts` | advance the market, record stock trades/P&L, expose them in the result |

## 5. Config Schema

Add `stocks` to `packages/config-schema/schema.json`,
`packages/config-schema/src/{types,validate}.ts` and the three presets, and mirror
it structurally in `packages/suite/src/config/types.ts` (the existing sync test in
`packages/config-schema/tests/` must keep passing).

| Key | Type | Default | Bounds |
|---|---|---|---|
| `stocks.enabled` | boolean | `true` | — |
| `stocks.access.enabled` | boolean | `true` | — |
| `stocks.access.netWorthMultiple` | number | `5` | ≥ 1 |
| `stocks.access.spendCap` | number | `50000000000` | ≥ 0 |
| `stocks.entryThreshold` | number | `0.10` | 0.01–0.40 |
| `stocks.minFraction` | number | `0.02` | 0.001–0.20 |
| `stocks.maxFraction` | number | `0.50` | 0.05–1 |
| `stocks.perPositionLossLimit` | number | `0.10` | 0.01–0.50 |
| `stocks.portfolioLossLimit` | number | `0.20` | 0.05–0.80 |
| `stocks.tuning.enabled` | boolean | `true` | — |
| `stocks.tuning.minThreshold` | number | `0.05` | < default threshold |
| `stocks.tuning.maxThreshold` | number | `0.25` | > default threshold |
| `stocks.tuning.minFractionFloor` | number | `0.01` | ≤ `minFraction` |
| `stocks.tuning.minFractionCeiling` | number | `0.10` | ≥ `minFraction` |
| `stocks.tuning.ewmaAlpha` | number | `0.20` | 0.01–1 |
| `stocks.actEveryStockUpdates` | integer | `1` | ≥ 1 |
| `stocks.limitOffsetFraction` | number | `0.002` | 0–0.05 (reserved for resting orders; unused by the marketable-only design in § 7.6) |
| `stocks.statusEveryTicks` | integer | `1` | ≥ 1 (writes the `stocks` summary into `/data/status.json`) |

No stock threshold may be a literal in module code (C1 is enforced by
`tests/unit/c1-suite-threshold-literals.test.ts`; the deletion/network scanner is
`tests/unit/suite-safety-static.test.ts`).

## 6. Durable State Schema

Persisted as `state` in `/data/stocks.json` (`{ version: 1, state, status? }`)
since #16; the earlier `ledger.stocks` location is migration-only and is removed
once the worker file exists. The state shape (all optional, defaults derived):

```ts
interface StocksLedger {
  readonly shortsDisabled?: { reason: string; at: number };
  readonly orderBookDisabled?: { reason: string; at: number };
  readonly portfolio?: {
    /** cash + position value at the first evaluation with TIX access. */
    readonly startValue: number;
    /** signed realized P&L since startValue was taken. */
    readonly realizedPnl: number;
    readonly haltedAt: number | null;
  };
  readonly openOrders?: readonly OpenOrder[]; // our submissions, with submittedAt
  readonly lastTradeAt?: number;
  readonly tuning: Record<string, {
    edge: number;
    threshold: number;
    minFraction: number;
    samples: number;
    updatedAt: number;
  }>;
}
```

Rules: ledger writes happen before an irreversible order (existing
`persistLedger`), tuning is global per symbol, and the map is pruned to at most
200 symbols (oldest `updatedAt` first). The fallback flags survive restarts and
runs and are never retried once set. `portfolio.startValue` is taken once per
BitNode (reset when the ledger's BitNode status flips to `complete`), and
`realizedPnl` accrues on every exit. `openOrders` is reconciled against
`getOrders` each cycle: entries absent from `getOrders` are dropped (filled or
cancelled elsewhere).

## 7. Behaviour

### 7.1 Access ladder (`access.ts`)

Tiers in order with cumulative costs from `getConstants()`:

| Tier | Cumulative cost | Buys |
|---|---|---|
| `wse` | $200m | WSE account |
| `tix` | $5.2b | TIX API |
| `4s` | $30.2b | 4S Market Data TIX API (forecasts) |

Buy the next tier only when **all** hold: `stocks.access.enabled`, balance ≥
`netWorthMultiple × cumulativeCost`, `cumulativeCost ≤ access.spendCap`, and
`evaluateSpend` (`packages/suite/src/orchestrator/budget.ts`) allows it against
the shared reserve. Never buy the UI-only 4S data ($1b). One tier per tick.

When access is absent, disabled, or unaffordable: **no-op** — no trades, no
errors, one status line in the observation (`stocks: no TIX access (cost …,
balance …)`). Without the 4S API there is no forecast, so the module waits; it
does not trade blind.

### 7.2 Signals and viability (`observe.ts`, `strategy.ts`)

- `forecast` ∈ [0,1]; `edge = forecast − 0.5`.
- Viable set `V`: `|edge| ≥ threshold`, `maxShares > 0`, price > 0, and the side
  is permitted (`short` requires shorts not disabled). `threshold` is the
  symbol's tuned threshold from `ledger.stocks.tuning[symbol].threshold`,
  initialised to `config.stocks.entryThreshold` when absent. There is one
  comparison rule, used by entries, exits and tuning: the tuned threshold.
- Long candidates: `edge > 0`; short candidates: `edge < 0`.
- `getVolatility` is recorded and logged but does not gate entries in this
  milestone (documented; the forecast is the only signal used).

### 7.3 Allocation (`strategy.ts`)

Deterministic cycle order (one action set per stock update):

1. observe quotes/positions/access;
2. execute exits (market orders) and accrue `realizedPnl`;
3. evaluate the portfolio halt from `realizedPnl + unrealizedPnl` (set or clear);
4. reconcile open orders (drop absent, cancel stale);
5. open entries **only if not halted**;
6. update tuning;
7. write the status summary.

The halt is therefore evaluated after the exit's realized loss in the same cycle,
so the crash fixture deterministically halts on the exit tick.

- `allocatable = balance − effectiveReserve(config) − committedPositionValue`.
- `capFraction = |V| === 1 ? 1 : clamp(1 / |V|, minFraction, maxFraction)`.
- Multiple viable symbols are **equal weight**: each target value is
  `capFraction × allocatable`, and entries are ordered by `|edge|` descending
  until allocatable capital is exhausted. No symbol may exceed its `capFraction`
  of allocatable capital, its `getMaxShares`, or the reserve.
- "Buy it all" applies only at `|V| === 1`: `capFraction = 1` and the position may
  take all allocatable capital, still inside the reserve, per-symbol cap, and
  portfolio halt rules.
- Zero-sized target (edge below threshold, liquidity exhausted, or cap rounds to
  zero shares) → place nothing and log why.

### 7.4 Exits (`strategy.ts`)

- Long exit when `edge ≤ −entryThreshold` (forecast reversed past the threshold
  on the other side) or the position loss ≥ `perPositionLossLimit × entryValue`.
- Short exit when `edge ≥ entryThreshold` or the position loss ≥ the same limit.
- Portfolio halt: `totalPnl = realizedPnl + unrealizedPnl`, where `unrealizedPnl`
  is `Σ(current value − cost basis)` over open positions and `startValue` is
  `ledger.stocks.portfolio.startValue` (cash + positions at the first evaluation
  with TIX access). When `totalPnl ≤ −portfolioLossLimit × startValue`, set
  `ledger.stocks.portfolio.haltedAt` and stop **opening** positions; exits remain
  allowed. Clear the halt and record it when `totalPnl ≥ 0`.
- Exits are never blocked by the allocation rule or by the halt.

### 7.5 Shorts (`execute.ts`)

Probe once per run with `buyShort` when a short candidate is selected. If the
call throws the SF8/BitNode-8 refusal (or the API is absent), set
`ledger.stocks.shortsDisabled = { reason, at }`, log once, and continue long-only.
Never retry in the same run; neither the probe nor the fallback may throw out of
the tick.

### 7.6 Order book (`execute.ts`)

Probe once per run on the first entry: if `placeOrder`/`getOrders` throws the
SF8 L3 refusal, set `ledger.stocks.orderBookDisabled = { reason, at }`, log once,
and use market orders thereafter. When available:

- **Limit entries are long-only and marketable.** A long entry is placed at
  `limitPrice = ask` so it fills immediately at the ask; the reservation is
  exactly `shares × ask + commission`. Short entries are **always market orders**
  (`buyShort`).
- **No order may rest across ticks.** A long limit buy fills on `price ≤ limit`
  but executes at the ask, so a resting order could fill at an ask above its
  reservation; and a short limit buy is an unbounded stop-buy. Therefore, after
  placing a long limit, read `getOrders` in the same cycle: if it is still open,
  `cancelOrder` it immediately and treat the entry as unfilled. Never leave an
  open order for the next tick.
- v3.0.1 fills a limit order when `price ≤ limit` (long buy), executes at the
  current market price, and charges the normal commission; `getOrders` returns no
  timestamps. See `research/order-lifecycle.md`.
- Submissions are recorded in `ledger.stocks.openOrders` for reconciliation; any
  entry still present after the same-cycle check is removed from the ledger when
  cancelled.
- Exits remain market orders (closing must not wait for a fill).
- When `orderBookDisabled` is set, never call `placeOrder`/`getOrders`/
  `cancelOrder`; log once and use market orders. Never retry a refused
  `placeOrder`; the durable flag ends the attempt.

### 7.7 Auto-tune (`tuning.ts`)

Definitions (pinned):

- `realizedEdge` per closed trade: `(exitPrice − entryPrice) / entryPrice` for a
  long, `(entryPrice − exitPrice) / entryPrice` for a short (positive = win).
- `edge ← alpha × realizedEdge + (1 − alpha) × previousEdge`, `alpha =
  tuning.ewmaAlpha`; a symbol with no history starts at `0`.
- Step = **5% of the allowed range per adjustment per symbol per stock cycle**:
  `thresholdStep = (maxThreshold − minThreshold) × 0.05`,
  `fractionStep = (minFractionCeiling − minFractionFloor) × 0.05`.
- If `|edge| ≥ threshold` (the signal is at least as good as the gate), move
  `threshold` down by `thresholdStep` toward `minThreshold` and `minFraction` up
  by `fractionStep` toward `minFractionCeiling`; otherwise move both the other way.

Every adjustment is clamped to the config bounds, persists in the ledger, and
logs once per change with the rule and numbers. Tuning never widens a hard cap,
the reserve, or a loss limit.

### 7.8 Logging (C3)

Every order logs: `symbol`, `side`, `shares`, `price`, `expected edge`, `cap`,
`reserve`. Every tuning change logs the before/after numbers. Every fallback logs
once with its reason. The run recorder records these lines.

### 7.9 Forward-compatible telemetry (no UI in this run)

Every `stocks.statusEveryTicks` ticks, write a `stocks` block into
`/data/status.json` alongside the existing status fields:

```json
{ "stocks": { "access": "4s", "openPositions": 3, "totalPnl": 1234,
  "halted": false, "shortsDisabled": false, "orderBookDisabled": true,
  "tuning": { "AAPL": { "edge": 0.08, "threshold": 0.1 } } } }
```

This is the data feed the milestone-3 UI will read through the bridge. It adds no
UI, no network, and no new dependency; it exists so the later UI does not have to
reverse-engineer state from logs.

## 8. Design Direction And Auth

- **No UI surface in this milestone.** Stocks are an in-game module; the only
  observable surface is the simulation result and the run recorder. `phases/03-visuals.md`
  is therefore skipped, and `docs/design.md` (React UI conventions)
  does not apply. Recorded in `scenarios.md` and `harness.md`.
- **No user auth.** The only permission model is the game's own stock API ladder
  (§ 7.1): WSE → TIX → 4S TIX API, plus the BN8/SF8 gates on shorts and the order
  book. Those gates are modelled in the fake and probed once at runtime.

## 9. Success Criteria

1. All existing gates stay green (`typecheck`, `npm test`, `test:props`,
   `test:sim`, `test:acceptance`, `lint`, `format`).
2. Access ladder buys WSE → TIX → 4S API only when balance ≥ N × cumulative cost,
   within `spendCap` and the shared reserve; never buys the UI-only 4S data; no
   access = no-op with a status reason.
3. Viability and allocation: `|V| === 1` → `capFraction = 1` and the position may
   take all allocatable capital; `|V| === 5` → equal split, none above 1/5.
4. Caps: no order exceeds the per-symbol cap, `getMaxShares`, the reserve, or the
   portfolio halt; property tests over 200 seeded markets find no violation.
5. Exits: forecast reversal and per-position/portfolio loss limits close
   positions; exits are allowed while entries are halted; a flat market makes
   zero trades.
6. Shorts: one probe per run; an SF8 refusal durably disables shorts while longs
   keep trading; no retry loop.
7. Order book: limit orders when available; an SF8 L3 refusal durably disables
   the book and falls back to market orders; stale orders are cancelled.
8. Tuning: EWMA and adjusted threshold/minFraction persist in the ledger across
   restarts and runs, stay inside configured bounds, and never widen a hard cap.
9. Six fixture cases pass with their exact expected outcomes (see
   `scenarios.md`), and the simulation exposes stock trades/P&L for inspection.
10. C3 logging present for every order and every tuning change.
11. `/data/status.json` carries a `stocks` summary (access tier, positions, P&L,
    halt, fallback flags, tuning) every `statusEveryTicks`, as the forward feed
    for the milestone-3 UI.

## 10. Test Layers

| Layer | What | How |
|---|---|---|
| unit | strategy/access/tuning purity, caps, exits, viability, EWMA bounds | Vitest, fake market fixtures |
| integration | access ladder, order execution, fallbacks, ledger persistence, C3 lines | fake NS + fake market |
| simulation | `runBn1Simulation` with stocks enabled: market advances, trades happen, cap invariants hold | deterministic fixtures |
| property | 200 seeded markets: no cap/reserve breach, loss limits hold, flat market inert | fast-check, fixed seeds |
| acceptance | six named fixtures with exact outcomes | `npm run test:acceptance` |
| interaction-e2e | **not applicable** — no browser/CLI/API surface; the public surface is the simulation | declared, not skipped by accident |
| Playwright | not required (no UI) | — |

## 11. Out of Scope

- Order-book trading on BN1 (the game refuses it without SF8 L3); the fallback is
  the deliverable, not BN1 limit fills.
- Shorts on BN1 (SF8 L2); the durable fallback is the deliverable.
- The UI-only 4S Market Data purchase.
- Stock strategies specialized per BitNode multiplier beyond the generic policy.
- The bridge/UI, any network call, save writes, file deletion.
- Visual artifacts: no UI surface in this milestone, so `phases/03-visuals.md` is
  skipped and recorded here.

## 12. Known Risks

- **Forecast API cost.** $30.2b of access means stocks are late-game; the module
  must be a clean no-op before that, never a blocker.
- **Fixture fidelity.** A market fake that always trends up would prove nothing;
  the gate requires volatile and flat fixtures plus seeded property tests.
- **Order-book gating.** BN1 cannot exercise limit fills; the fake must model both
  the refusal and the available path so the fallback is proven.
- **Tuning drift.** Persisted learning could over-tighten over runs; bounds and
  one-line-per-change logging are mandatory.

## 13. Fixture Oracles (A9)

Fixtures live in `packages/suite/src/testing/data/stocks/<name>.json`: a
documented tick series (`price`, `ask`, `bid`, `forecast`, `maxShares`) per
symbol, plus access flags. Commission is `$100,000`; reserve `$1b`; the orchestrator
tick is 1 s, the market updates every 6 s. Tests compute expected values from the
formula below (not from the implementation), so the oracle cannot drift with the
code.

`allocatable = balance − reserve`; `perSymbolBudget = capFraction × allocatable`;
`expectedShares = floor((perSymbolBudget − commission) / ask)` clipped to
`maxShares`; `capFraction = |V| === 1 ? 1 : clamp(1/|V|, minFraction, maxFraction)`.

| Fixture | Inputs | Expected outcome (exact) |
|---|---|---|
| `rally-one` | 4S access; balance $100b; one viable (forecast 0.80, ask $10.01, maxShares 20b) | `capFraction = 1`; exactly one `enterLong`; shares `floor((99e9 − 1e5)/10.01) = 9,890,099,900`; cash after = `99e9 − shares×10.01 − 1e5`; reserve intact |
| `rally-five` | 4S access; balance $100b; five viable (forecast 0.80, ask $10.01, maxShares 5b each) | five `enterLong`; `capFraction = 0.2`; each shares `floor((19.8e9 − 1e5)/10.01)`; none above `0.2 × 99e9`; every position ≤ maxShares |
| `crash` | 4S access; start long 1e9 ECP @ $10 (cost $10b); balance $5b; startValue $15b; series 10 → 7 with forecast 0.2 (no other viable symbol) | on the tick where loss ≥ 10%: exactly one `exitLong` of 1e9 at $7; realized loss $3b; `portfolio.haltedAt` set because $3b = 20% of $15b; zero new entries in that and subsequent ticks |
| `flat` | 4S access; balance $100b; five symbols, forecast 0.5, price constant, volatility ≤ 0.02 | zero actions of every kind; tuning unchanged; status block records `totalPnl = 0` |
| `thin-liquidity` | 4S access; balance $100b; one viable (forecast 0.80, ask $10, maxShares 100) | exactly one `enterLong` of **100 shares**; one log line naming the `getMaxShares` sizing; no error |
| `short-refusing` | 4S access; `buyShort` throws SF8 L2; symbol A forecast 0.20, symbol B forecast 0.80 | at most one `buyShort` probe; `shortsDisabled` written once with a reason; `enterLong` on B still executes; after restart, zero additional `buyShort` calls |

Order-book availability is covered by integration tests (scenario 8/9), not these
six fixtures.
