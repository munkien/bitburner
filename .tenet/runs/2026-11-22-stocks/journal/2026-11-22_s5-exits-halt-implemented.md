# S5 exits and risk brakes implemented

type: journal
job_name: Exits and risk brakes
created: 2026-11-22T12:05:00.000Z

## Findings

- **worker**: exits (forecast reversal + per-position loss), portfolio halt, realized P&L, cycle-order rewrite in `stocks/strategy.ts`; new `stocks/execute.ts` market exit path; 15 behavioural tests in `tests/unit/stocks-exits.test.ts`.
- **gates**: typecheck 0; `npm test` 55 files/613 tests; lint 0; format 0.
- **cycle order**: exits are planned before the halt and allocation rules, so a full book, an exhausted reserve or a persisted halt can never block a close. The halt is evaluated after this cycle's exits by moving their P&L from unrealized to realized (excluded from the mark) — counting both would double a loss and trip the halt early.
- **portfolio contract**: `StockDecision.portfolio` carries `{startValue, realizedPnl, haltedAt}` because the pinned `StockDecision` had no ledger-write channel; the executor adopts it only when every planned exit succeeded, so a refused exit retries instead of double-counting. `decideStocks` takes an optional `{bitnodeComplete}` fourth argument to reset the baseline on a BitNode completion; S8 must pass it.
- **oracle checks**: crash fixture realizes exactly `(7 - 10) × 1e9 = -$3b`, i.e. `-20% × $15b`, and sets `haltedAt` on the exit tick; the next tick opens nothing. Flat fixture stays inert over two market updates with `realizedPnl = 0`.
- **followups**: S6 replaces the executor's market entry with the order-book probe/maker limit and adds the durable short/order-book flags plus the full C3 edge/cap line; S8 persists `decision.portfolio` before orders and passes `bitnodeComplete`.
