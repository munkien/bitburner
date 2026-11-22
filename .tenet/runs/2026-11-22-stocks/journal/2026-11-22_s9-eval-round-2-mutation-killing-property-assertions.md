# s9 eval round 2 mutation-killing property assertions

type: journal
job_name: stocks-simulation (S9 retry, round 2)
created: 2026-11-22T14:47:00.000Z

## Why

Round 1 code_critic failed S9 on two mutation-blind property assertions. The
worker deliverable was otherwise green. This retry is test-only: no production
file changed (`git diff -- packages/suite/src/stocks` is empty at the end).

## Changes (test-only)

`tests/prop/stocks-simulation.prop.test.ts`

1. **Independent cap oracle.** Recomputed the spec's viable set `V` from the
   cycle's observation + policy + `DEFAULTS.stocks`:
   usable forecast, `|edge| >= tuned threshold`, `price > 0`,
   `maxShares > 0`, side permitted (`shortsDisabled` blocks shorts).
   `expectedCap = |V| === 1 ? 1 : clamp(1/|V|, minFraction, maxFraction)`.
   Each entry must:
   - belong to the recomputed `V`;
   - carry `capFraction` equal to `expectedCap` (tolerance 1e-9);
   - when `|V| > 1`, have `capFraction <= maxFraction` **and** `< 1`;
   - when `|V| === 1`, have `capFraction === 1`;
   - have notional `shares*price + commission <= expectedCap*allocatable`
     (the action's own `capFraction` is no longer the cap input).
   Also asserts at most one entry per symbol and `entries.length <= |V|`.

2. **Bidirectional halt oracle.** `assertHalt` now computes
   `totalPnl = after.realizedPnl + closed-side-aware unrealized` independently
   of the implementation's halt flag and asserts:
   - `totalPnl <= -portfolioLossLimit*startValue` ⇒ `after.haltedAt` is non-null
     (breach ⇒ halt; previously missing);
   - `totalPnl >= 0` ⇒ `after.haltedAt` is null (recovery clearing);
   - a newly-tripped halt is still justified by the same breach
     (halt ⇒ justified, retained).

## Mutation checks (run, observed, restored)

1. `packages/suite/src/stocks/strategy.ts`: `const capFraction = 1;`
   (replaces the `|V| === 1 ? 1 : clamp(...)` expression).
   Property run FAILED on the first seed:
   `Error: seed 20261122: action capFraction 1 must equal spec 0.5
   (|V|=2) for S01: expected 0.5 to be less than or equal to 1e-9`

2. `packages/suite/src/stocks/strategy.ts`: `evaluatePortfolio` returns
   `{ startValue, realizedPnl, haltedAt: null }` (portfolio halt disabled).
   Property run FAILED on seed 20261125:
   `Error: seed 20261125: portfolio halt missing: total PnL
   -14827121268.349472 <= -12875127695.2 (portfolioLossLimit 0.2,
   startValue 64375638476): expected false to be true // Object.is equality`

Both mutations were reverted with `git checkout --`; the tree has only the
property test changed.

## Gates

- `npm run typecheck`: exit 0
- `npm test`: 62 files / 741 tests, exit 0
- `npm run test:props`: 5 files / 11 tests (200 volatile + 200 flat seeds), exit 0
- `npm run test:sim`: 3 files / 15 tests, exit 0
- `npm run test:acceptance`: 2 files / 17 tests, exit 0 (run twice)
- `npm run lint`: exit 0
- `npm run format:check`: exit 0

## Invariants

- Six acceptance fixtures untouched; `tests/acceptance/stocks.test.ts`
  untouched.
- No `.tenet/project/**`, `packages/bridge/src` or `packages/ui` edits.
- No production stock module change; no assertions weakened/deleted/skipped.
