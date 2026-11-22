# S6 fallbacks r2: execution-time reserve gate, game enums and short probe ordering

type: journal
job_name: Shorts and order-book fallbacks
created: 2026-11-22T13:05:00.000Z

## Findings

- **market entries were unguarded**: `runMarketEntry` now calls `evaluateSpend` at execution time with the live `ns.getPlayer().money`, the live `effectiveReserve(config)` and the game's `getPurchaseCost` (or a `price × shares + commission` fallback). Pending maker notional is subtracted first. A refusal logs `symbol/side/shares/price/edge/cap/reserve` and places nothing. This closes the BN1 fallback path (`orderBookDisabled` → `limitPrice: null`) and the observe→act balance change; exits remain exempt.
- **maker gate unified**: `tryMakerEntry` uses the same `gateEntry` helper (and additionally reserves the full limit notional, because a short maker fills at a market price at or above its limit). No entry path can reach the game without the gate.
- **short probe ordering**: the first short entry of a run is always a market `buyShort` probe. A success records `ledger.stocks.shortsProbedAt`; only afterwards may a short use `placeOrder`. A refusal sets `shortsDisabled` durably. A short maker can no longer open exposure on a market that refuses shorts.
- **enum fidelity**: the port, fake, strategy, executor, ledger and tests now use the v3.0.1 script-visible values (`OrderType`: `Limit Buy Order` / `Limit Sell Order` / `Stop Buy Order` / `Stop Sell Order`; `PositionType`: `L` / `S`, verified in `src/StockMarket/Enums.ts` and `NetscriptDefinitions.d.ts`). The fake validates them like the game's enum helper and throws `Invalid OrderType/PositionType` for internal member names such as `LimitBuy`. `orderKey`, reconciliation and the observe row filter use the same strings.
- **impossible fixture rejected**: `createStockMarket` now refuses `orderBookAvailable: true` with `shortsAvailable: false` (SF8 L3 implies L2), so the short-maker-without-probe repro cannot be constructed.
- **C3**: market, maker and exit lines each carry `symbol=`, `side=`, `shares=`, `price=`, `edge=`, `cap=`, `reserve=`. The entry `cap` is the applied `capFraction` carried on the action (1 for `|V| = 1`), not the `maxFraction` ceiling; exits log `cap=exit`.
- **research note**: `.tenet/runs/2026-11-22-stocks/research/order-lifecycle.md` and `stock-api-v3.md` use the internal enum member names. The script-visible values above are authoritative for `StockPort`; no run artifact was edited.
- **tests added**: short-capable market entry (probe once, position open, C3); two-short-candidate refusal (one probe, one flag log); two-entry order-book refusal (one `placeOrder`, both entries fill, flag once); short maker after probe (`Limit Buy Order`/`S`, `submittedAt`, market exits); market-entry and exit C3 field assertions; live-balance refusal between observe and act; oversized hand-built market/maker refusals; fake enum rejection for the old strings; fake rejection of book-without-shorts fixtures.
- **gates**: typecheck 0; `npm test` 56 files / 654 tests; lint 0; format:check 0; BN1 acceptance 11/11.
