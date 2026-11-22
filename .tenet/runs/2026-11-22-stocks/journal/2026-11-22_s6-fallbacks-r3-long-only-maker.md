# s6 fallbacks r3: long-only maker, applied cap, disabled-book cancel

type: journal
job_name: Shorts and order-book fallbacks
created: 2026-11-22

## What changed

Spec § 7.6 amended: maker limit entries are **long-only**. A long `Limit Buy
Order` fills at `price <= limit`, so the reservation bounds its cost; a short
limit buy is a stop-buy with an unbounded fill price and could breach the
reserve between ticks.

- `strategy.ts`: `limitPriceFor` returns `null` for every short candidate, so a
  short entry is always a market order. Long maker pricing is unchanged.
  Capacity-clamped entries now emit a `getMaxShares` note.
- `execute.ts`:
  - `tryMakerEntry` accepts long entries only; an explicit `placeLimit` with a
    short position (or non-limit-buy type) is refused without calling the book.
  - `makerPossible` is long-only; hand-built short actions with a limit price
    still execute as `buyShort`.
  - `placeLimit` carries `capFraction` on the action and the C3 line logs that
    applied value, never `config.stocks.maxFraction`.
  - `cancelOrder` never calls the game once `orderBookDisabled` is set; it drops
    the tracked row, logs `cancel skipped` and marks the action skipped. A
    cancel that does trigger the refusal sets the durable flag and persists it.
  - Strategy notes (including `getMaxShares` sizing) are logged for the S9
    thin-liquidity acceptance.
- `types.ts`: `placeLimit` action carries `capFraction`; short/long limit-price
  documentation reflects the amended rule.

Round-2 invariants kept: live-reserve entry gate, v3.0.1 order enums, first
short market probe, full C3 fields, ledger-before-order.

## Tests added

- A resting long maker fills at a lower price and the wallet stays >= reserve.
- A book-capable market never emits `placeLimit` for shorts and always uses
  `buyShort`, including after the probe and with a hand-built limit price.
- An explicit short `placeLimit` is refused without a book call.
- `placeLimit` C3 line logs the action's applied `capFraction` (0.2, not 0.5).
- `cancelOrder` skips the game when `orderBookDisabled` is durable.
- A cancel refusal sets and persists the durable flag without throwing.
- Thin-liquidity sizing logs a `getMaxShares` capacity note.

## Gates

- typecheck 0
- npm test: 56 files / 660 tests passed
- lint 0
- format:check clean
- BN1 acceptance: 11/11 passed
