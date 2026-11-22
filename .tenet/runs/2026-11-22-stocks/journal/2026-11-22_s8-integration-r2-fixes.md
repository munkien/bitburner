# s8 integration r2: reserve refresh, cadence gate, ledger normalisation

type: journal
job_name: S8-integration-r2
base_commit: dc9ecbd
gates: typecheck 0; 59 files/724 tests; props 4 files/9 tests; sim 2 files/5 tests; BN1 acceptance 11/11; lint 0; format 0

## Product fixes

- **Shared reserve in one tick.** `orchestrator/act.ts` now calls
  `refreshSpendState` after the access ladder and after `executeStocks`, before
  any phase action. A same-tick `purchaseAugmentation` is evaluated against the
  live `getPlayer().money`, so access + stocks + phase spending cannot jointly
  breach the shared reserve. Two executor tests reproduce both reported variants
  (stock entry + 250m augmentation; WSE $200m + 250m augmentation at a $600m
  reserve) and assert the phase purchase is refused.
- **`actEveryStockUpdates` honoured.** `runTick` computes `stocksActionDue` from
  `now - lastStockActionAt >= actEveryStockUpdates × msPerStockUpdate`
  (`msPerStockUpdate` is now carried on `StockObservation` from
  `getConstants()`). The observation is still read every tick for the status
  feed, but `decide` receives `stocksActionDue` and omits both the access plan and
  the stock action set between stock updates. `runOrchestrator` threads
  `lastStockActionAt`/`stockActionAt` through the loop. Tests cover three 1s ticks
  in one 6s update, the next update acting again, `actEveryStockUpdates = 2`,
  one entry action set per update, and the real `runOrchestrator` loop.
- **Partial ledger normalised.** `normalizeStocksLedger` in `stocks/types.ts`
  fills the defaulted `tuning` map (and the empty ledger default) for any partial
  `ledger.stocks`. `decideStocks`, `executeStocks`, act and the status summary all
  use it. A test passes `{ shortsDisabled }` alone through both `decideStocks`
  and a full `runTick` and asserts defaults, no throw, and a correct status block.
- **Persisted tuning clamped.** `tunedThreshold` clamps to
  `[tuning.minThreshold, tuning.maxThreshold]`; `tunedMinFraction` clamps to
  `[minFractionFloor, min(minFractionCeiling, maxFraction)]`. The old test used an
  out-of-bounds 0.3; it now uses an in-bounds 0.10–0.30 configured ceiling, and a
  new test proves a stale 0.90/0.30 entry is clamped.

## Test strengthening

Status tests now assert: crash exit realized −$3b, halted true, pre/post position
counts; realized + marked unrealized total; tuning edge/threshold non-zero after a
filled exit; fallback flags in the status block; disk-persisted tuning re-read
from `LEDGER_PATH`; refused exit leaves tuning unchanged with no tuning log line;
`statusEveryTicks = 2` writes on multiples and omits the block between.
