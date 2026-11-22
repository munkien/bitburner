# Decomposition: Stock Market (Milestone 2 / A9)

Run: `.tenet/runs/2026-11-22-stocks/`
Delivery: `autonomous` · Model tier: `local` (fine-grained jobs, explicit acceptance per job) · Standard mode
Readiness: passed · `eval_parallel_safe: true`

## DAG

```
S1 config ── S2 fake market + stock port ──┬─ S3 access ladder ─┐
                                           └─ S4 observe+strategy ── S5 exits/halt ──┬─ S6 fallbacks ─┐
                                                                                     └─ S7 tuning ─────┤
                                                                                                        ▼
                                                                                              S8 orchestrator wiring
                                                                                                        │
                                                                                              S9 simulation + A9 fixtures
                                                                                                        │
                                                                                              S10 acceptance verify
```

Ten jobs. S3 and S4 may run after S2 in either order; S6 and S7 may run after S5
in either order. Everything else is a strict spine. The final job is the
report-only acceptance checkpoint.

## Jobs

### S1 — `stocks-config` (dev, depends_on: none)

**Deliverable.** `stocks` config block in `packages/config-schema/schema.json`,
`packages/config-schema/src/types.ts`, `packages/config-schema/src/validate.ts`,
the three presets (`packages/config-schema/presets/`), and the structural mirror
in `packages/suite/src/config/types.ts`. Keys/bounds/defaults exactly as spec § 5
(`enabled`, `access.{enabled,netWorthMultiple,spendCap}`, `entryThreshold`,
`minFraction`, `maxFraction`, `perPositionLossLimit`, `portfolioLossLimit`,
`tuning.{enabled,minThreshold,maxThreshold,minFractionFloor,minFractionCeiling,ewmaAlpha}`,
`actEveryStockUpdates`, `limitOffsetFraction`, `statusEveryTicks`).

**Acceptance.** A valid stock config validates; each out-of-bounds key fails with
a message naming it; a preset overlay merges; the suite copy stays structurally
identical to the schema types (the existing sync test passes); `npm test` green.
No behaviour code, no stock module yet.

### S2 — `stocks-market-fake` (dev, depends_on: ["S1"])

**Deliverable.**
- `packages/suite/src/stocks/types.ts` — the pinned types from spec § 4.1.
- `packages/suite/src/orchestrator/ns.ts` — `stock: StockPort` on `NsPort`, with
  the methods in spec § 3 (reads, market orders, shorts, order book, access).
- `packages/suite/src/testing/stockMarket.ts` — deterministic fake market:
  access flags (`wse|tix|4s`), per-symbol series (price/ask/bid/forecast/maxShares),
  positions, market orders with $100k commission, `getMaxShares` clip, shorts gate
  (BN8/SF8 L2), order-book gate (BN8/SF8 L3), order lifecycle per
  `research/order-lifecycle.md`, and the documented v3.0.1 errors.
- `packages/suite/src/testing/fixtures.ts` — `loadStockFixture(name)`, and
  attach a market to the BN1 fixtures (no behaviour change to BN1 acceptance).
- Fixture data already exists: `packages/suite/src/testing/data/stocks/{rally-one,rally-five,crash,flat,thin-liquidity,short-refusing}.json`.

**Acceptance.** Unit tests prove: missing TIX throws for `getSymbols`/trades;
missing 4S API throws for forecast/volatility; shorts throw without the SF8 flag;
order book throws without its flag; commission is charged once per market order;
orders clip to `maxShares`; two loads of a fixture produce identical state; the
BN1 fresh/SF4 acceptance is unchanged (both still pass). `typecheck`, `npm test`.
No strategy logic, no orchestrator wiring.

### S3 — `stocks-access` (dev, depends_on: ["S1", "S2"])

**Deliverable.** `packages/suite/src/stocks/access.ts` — `nextAccessPurchase` and
`purchaseAccess` for the WSE → TIX → 4S TIX API ladder, using `getConstants()`,
`netWorthMultiple`, `access.spendCap`, `evaluateSpend`, one tier per cycle. Status
reason when access is absent/disabled/unaffordable.

**Acceptance.** Unit tests: buys WSE at exactly N× cost, not below; does not buy
TIX before WSE; never buys the UI-only 4S data; respects `spendCap` and reserve;
one tier per cycle; disabled/unaffordable returns a reason and no purchase; every
purchase logged with cost/balance/cap. `typecheck`, `npm test`.

### S4 — `stocks-observe-strategy` (dev, depends_on: ["S1", "S2"])

**Deliverable.** `packages/suite/src/stocks/observe.ts` (the only stock reads) and
`packages/suite/src/stocks/strategy.ts` (pure): viability, equal-weight
allocation, `capFraction` (`|V| === 1 ? 1 : clamp(1/|V|, min, max)`), per-symbol
cap, `getMaxShares`, reserve, zero-size refusal, tuned-threshold lookup.

**Acceptance.** Unit tests: `|V| === 1` → capFraction 1 and full allocatable;
`|V| === 5` → five equal targets, none above 1/5; zero edge → no action; symbol
above maxShares clipped; negative/finite guards; strategy is pure (same input →
same output, no `ns`); removed strategy module fails the tests. `typecheck`, `npm test`.

### S5 — `stocks-exits` (dev, depends_on: ["S4"])

**Deliverable.** Exits and risk brakes in `strategy.ts`/`execute.ts`: forecast
reversal, per-position loss limit, portfolio halt with `startValue`/`realizedPnl`,
clear-on-recovery, and the deterministic cycle order from spec § 7.3.

**Acceptance.** Unit tests: long/short reversal exits; per-position loss exit at
the configured limit (not before); crash fixture realizes −$3b and sets
`haltedAt`; halted run opens nothing new but still exits; halt clears at P&L ≥ 0;
exits never blocked by caps; flat fixture zero actions. `typecheck`, `npm test`.

### S6 — `stocks-fallbacks` (dev, depends_on: ["S5"])

**Deliverable.** `packages/suite/src/stocks/execute.ts` for entries/exits plus the
two durable one-probe fallbacks: shorts (`buyShort` refusal → `shortsDisabled`)
and order book (`placeOrder`/`getOrders` refusal → `orderBookDisabled`), maker
limit entries (`bid×(1−offset)` / `ask×(1+offset)`), `ledger.stocks.openOrders`
tracking, reconciliation against `getOrders`, stale cancel after 2 stock updates.
Fallbacks never throw out of the tick.

**Acceptance.** Unit/integration tests: shorts probe once, flag persists across a
resumed ledger, longs still trade, no second probe; order-book available →
limit entries + stale cancel + market exits; order-book refused → market orders +
durable flag; a refused probe does not throw; ledger writes precede the order.
`typecheck`, `npm test`.

### S7 — `stocks-tuning` (dev, depends_on: ["S5"])

**Deliverable.** `packages/suite/src/stocks/tuning.ts` — per-symbol EWMA, 5%-of-range
step, threshold/minFraction movement, clamping, persistence into
`ledger.stocks.tuning`, 200-symbol prune, one log line per change.

**Acceptance.** Unit tests: EWMA formula exact; improving edge lowers threshold and
raises minFraction; decaying edge reverses; values clamp to bounds; prune keeps the
200 most recently updated; every change logs once with before/after; tuning never
changes a cap/reserve/loss limit; survives a ledger round-trip. `typecheck`, `npm test`.

### S8 — `stocks-integration` (dev, depends_on: ["S3", "S6", "S7"])

**Deliverable.** Wire stocks into the orchestrator: `Observation.stocks`,
`Decision.stocks`, `decide()` calls `decideStocks`, `act()` executes through
`executeStocks`, `loop.ts` writes the `stocks` summary into `/data/status.json`
every `statusEveryTicks`, and the ledger carries `stocks`.

**Acceptance.** Integration tests: a full tick with stocks enabled buys and logs
C3; stocks disabled → no stock calls at all; phase machine unchanged (BN1
acceptance still passes); status.json contains the `stocks` block matching the
ledger; no network/deletion/save writes; the static safety test still passes.
`typecheck`, `npm test`, `npm run test:acceptance`.

### S9 — `stocks-simulation` (dev, depends_on: ["S8"])

**Deliverable.** `packages/suite/src/simulation/runStockScenario.ts` (load a
fixture → drive the production tick path → return `{actions, trades, ledger,
balance, positions, logs, calls, halted, shortsDisabled, orderBookDisabled}`),
plus property tests over 200 seeded markets (fixed seed list) proving no cap /
reserve / loss-limit breach and flat-market inaction.

**Acceptance.** All six acceptance tests in `tests/acceptance/stocks.test.ts` pass
with the § 13 oracles; property tests pass with 200 seeds; the simulation is
deterministic (two runs identical); `npm run test:acceptance`, `test:props`,
`npm test`. The acceptance test file must not be edited to fit the implementation.

### S10 — `stocks-acceptance` (integration_test, depends_on: ["S9"], `report_only: true`)

Run and report verbatim: `npm run typecheck`, `npm test`, `npm run test:props`,
`npm run test:sim`, `npm run test:acceptance` (twice), `npm run lint`,
`npm run format:check`; confirm `packages/ui` is still README-only (plus the
prototype subtree untouched), `.tenet/project/**` unmodified, and no BN1
regression. Report the six fixture outcomes and the property-run seed count. Do
not edit files; file a blocking finding if a failure is a product defect.

## Interface Contracts

| Boundary | Contract |
|---|---|
| S1 → all | `Config.stocks` is the only source of stock thresholds; bounds enforced by `validateConfig`. |
| S2 → S3..S7 | `NsPort.stock` is the only stock surface; the fake and the real game expose identical calls and throw the same refusals. Unmocked calls throw. |
| S4/S5/S7 → S8 | `decideStocks(obs, config, ledger): StockDecision` is pure; `executeStocks` is the only writer. |
| S6 → S2 | Fallback flags are ledger-persisted before the probe's result is acted on. |
| S8 → S9 | `Observation.stocks`/`Decision.stocks` carry the typed shapes from spec § 4.1; `runStockScenario` drives the real tick path, not a simulation-only controller. |
| S9 → S10 | The acceptance file defines the oracle; the implementation must satisfy it, never the reverse. |

## Notes

- `phases/03-visuals.md` is skipped: no UI surface in this milestone (spec § 8/§ 11).
  The `stocks` block in `/data/status.json` is the forward feed for the milestone-3 UI.
- The two run-scoped critics (`stocks-risk`, `market-fidelity`) run on every job's
  eval; see `.tenet/critics.json`.
- Per-job eval is mandatory; a failed eval blocks dependent jobs.
