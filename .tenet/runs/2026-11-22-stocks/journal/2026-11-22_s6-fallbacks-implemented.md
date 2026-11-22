# S6 fallbacks implemented

type: journal
job_name: Shorts and order-book fallbacks
created: 2026-11-22T12:50:00.000Z

## Findings

- **worker**: `packages/suite/src/stocks/execute.ts` now owns both durable one-probe capabilities plus the order lifecycle. Shorts: the first `buyShort` is the probe; an SF8 L2 refusal writes `ledger.stocks.shortsDisabled` once, logs once and continues long-only; a ledger already carrying the flag skips the short action without calling the game. Order book: entries are maker `LimitBuy` submissions at the strategy's `limitPrice`; a `placeOrder`/`getOrders`/`cancelOrder` refusal writes `ledger.stocks.orderBookDisabled` once, logs once and falls back to market orders (no retry of the refused call). Neither probe path throws out of the tick.
- **order lifecycle**: submissions carry `submittedAt` in `ledger.stocks.openOrders`; each cycle they are reconciled against `getOrders` (absent → filled/cancelled elsewhere, dropped), and orders `>= 2 × msPerStockUpdate` old are cancelled. A duplicate maker for the same symbol/side is skipped while one is pending, so the strategy re-emitting its target every update cannot stack fills past the cap. A market-entry cash guard keeps pending maker notional plus the new order inside `cash − reserve`.
- **ledger before order**: `StockExecutionOptions.persist` is called with the projected stock ledger before every maker *and* market entry; a failed write refuses that order (no order without a durable record). Exits stay market orders and are never gated, because refusing to close exposure is worse than a lost write.
- **C3**: limit/market entries and exits log `symbol`, `side`, `shares`, `price`, `edge`, `cap`, `reserve` (and `balance` for entries). `StockDecision.edges` carries the decision-time forecast edge so the executor does not re-read the market. Fallbacks log their reason exactly once.
- **tests**: 14 behavioural tests in `tests/unit/stocks-fallbacks.test.ts` cover: one short probe + durable flag + longs keep trading; no probe after a serialized-ledger restart; pre-disabled short is skipped; maker submission with `submittedAt`; stale cancel at two updates (not one); dropped phantom orders; refused `getOrders`; market exits with the book available; explicit cancel; refused book → market fallback + durable flag + no second probe; ledger-write ordering for maker and market; failed pre-order write refuses the order; duplicate-maker suppression across updates.
- **gates**: typecheck 0; `npm test` 56 files / 642 tests; lint 0; format:check 0. `test:acceptance` remains red only for the S9 module that does not exist yet (`simulation/runStockScenario.ts`); the BN1 acceptance suite passes 11/11.
