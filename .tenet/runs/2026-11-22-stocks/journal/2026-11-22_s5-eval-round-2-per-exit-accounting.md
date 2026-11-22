# S5 retry round 2: per-exit accounting and BitNode reset at every access tier

type: journal
job_name: Exits and risk brakes
created: 2026-11-22T12:15:00.000Z

## Findings

- **worker**: fixed both round-1 product bugs. Exit actions now carry their own
  `realizedPnl`; `executeStocks` accrues a delta only when that exit fills. A
  partial failure persists the previous baseline plus the successful deltas,
  keeps `haltedAt` unchanged and retries the still-visible position next cycle;
  the halt is then re-evaluated from the persisted realized P&L. `lastTradeAt`
  advances only on a filled trade.
- **BitNode reset**: `decideStocks` derives a fresh `{startValue, realizedPnl: 0,
  haltedAt: null}` before the access early-return, for `none`, `wse`, `tix` and
  `4s` (and for the disabled/unknown-exposure paths), so an old BitNode's
  baseline or halt can never leak into the new one.
- **tests**: added 11 behavioural tests in `tests/unit/stocks-exits.test.ts`:
  two exits one refused (successful delta accrued, retry, cumulative halt),
  refused exit containment, C3 exit line + `lastTradeAt`, winning/losing short
  realized through `executeStocks`, short unrealized halt, recovering short
  clears at 0, halt stickiness between -limit and 0, entries resume after clear,
  TIX baseline reuse after 4S, BitNode reset at all four tiers. The crash fixture
  test now pins zero entries (long or short) on the exit tick.
- **gates**: typecheck 0; `npm test` 55 files / 624 tests; lint 0; format 0;
  `tests/acceptance/bn1-completion.test.ts` 11 tests pass.
