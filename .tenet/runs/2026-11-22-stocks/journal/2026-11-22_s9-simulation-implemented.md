# s9 simulation implemented

type: journal
job_name: stocks-simulation
created: 2026-11-22T13:20:05.000Z

## Findings

- **deliverable**: `packages/suite/src/simulation/runStockScenario.ts`
  - `runStockScenario(name, opts?)` loads `testing/data/stocks/<name>.json` and
    drives the production `runTick` path (observe → decide → act → persist) on
    the deterministic fake market.
  - result: `{actions, trades, ledger, balance, positions, logs, calls, halted,
    shortsDisabled, orderBookDisabled, access, updates, cycles}`.
  - `runStockFixtureScenario(fixture, opts?)` exposes the same engine to seeded
    property tests; `resumeLedger`, `stocks`, `config`, `maxUpdates` and
    `runAllUpdates` options supported.
  - `cycles` records the immutable stock observation, pure decision, portfolio
    before/after, cash before/after and the trades of each update, so invariant
    tests assert production output rather than re-running strategy logic.
- **scenario stop rule**: a named fixture documents one outcome, so the runner
  stops at the first stock action set unless the portfolio just halted (then it
  drains the series to prove entries stay stopped) or `runAllUpdates: true`
  (property tests). This is why `short-refusing` reports one long across its two
  identical ticks while the crash trace still includes the post-halt update.
- **property tests**: fixed 200-seed list (`20261122..20261321`), fast-check
  samples a volatile market per seed. Invariants: per-symbol cap
  (`capFraction × allocatable`), `getMaxShares` capacity, aggregate allocatable,
  reserve after filled entries, no entries while halted, every post-limit
  position exited, portfolio-halt transition justified by realized+unrealized
  P&L. A second 200-seed flat-market run proves zero actions/trades/tuning.
- **determinism**: two runs of every fixture serialise byte-identically
  (`tests/sim/stocks-simulation.sim.test.ts`).
- **restart**: `resumeLedger` on a fresh world keeps `shortsDisabled`; the
  resumed `short-refusing` run makes zero `buyShort` calls and still trades the
  positive-edge long.

## Gates

- `npm run typecheck`: 0
- `npm test`: 61 files / 736 tests
- `npm run test:props`: 5 files / 11 tests (200 + 200 seeded scenarios)
- `npm run test:sim`: 3 files / 15 tests
- `npm run test:acceptance`: 2 files / 17 tests (all six A9 fixtures)
- `npm run lint`: 0
- `npm run format:check`: 0
- `tests/acceptance/stocks.test.ts`: unchanged

## Notes

- No `.tenet/project/**` edits. No new dependency. No `ns.rm`, save writes,
  network calls or UI surface.
- `runStockScenario` uses the fixture's reserve via `spending.reserve` and
  zeroes `augmentations.keepReserve`, so the scenario's capital is exactly the
  documented reserve rather than the BN1 defaults.
