# s6 fallbacks r4: marketable-only long limits, no resting orders

type: journal
job_name: Shorts and order-book fallbacks
created: 2026-11-22

## What changed

Spec § 7.6 was amended to remove resting orders entirely: a long limit entry is
placed at `limitPrice = ask` (marketable), and any submission still open when
read back in the same cycle is cancelled immediately.

- `strategy.ts`: `limitPriceFor` returns the current **ask** for long entries
  when the book is usable, and `null` for shorts (always `buyShort`). The
  `limitOffsetFraction` resting-price path is gone from the module; the config
  key remains for S1 compatibility but no longer produces a resting price.
- `execute.ts`:
  - `settleLongLimit` reads `getOrders()` in the same cycle as `placeOrder`.
    Filled (absent) → success; still open → `cancelOrder`, drop the submission,
    treat the entry as unfilled. `getOrders`/`cancelOrder` refusal sets the
    durable `orderBookDisabled` flag and never retries.
  - The executed submission is removed from `openOrders` on every path, so no
    order rest or stack exists across ticks.
  - `pendingNotional` removed: with nothing resting, every entry is gated
    against the live balance after the previous same-cycle fill.
  - `reconcileOrders` now cancels any leftover tracked order on sight (not only
    after two updates), because no order we place is allowed to rest.
  - Shorts remain market-only; exits remain market orders; cancels never call
    the game once `orderBookDisabled` is set.

## Tests added/updated

- Book-capable long limit at the ask: fills in the same cycle; C3 `side=limit-long`
  line asserts `cap=1` and not `cap=0.5` (mutation to `maxFraction` fails).
- Marketable long limit fills exactly once: position, cash
  (`shares × ask + commission`) and a single trade, with no open order.
- Non-marketable long limit: same-cycle `cancelOrder`, submission removed from
  `openOrders`, no position/cash change, `reason=unfilled`.
- Cross-cycle reserve: one limit + one market entry fill in one cycle; wallet
  stays `>= reserve` and `openOrders` is empty afterwards.
- Leftover-order reconciliation cancels on sight; each cycle settles its own
  marketable entry so nothing stacks.
- Updated S4 strategy tests from the old bid-offset limit to the marketable ask.
- Short-market-only and C3 coverage tests retained.

## Gates

- typecheck 0
- npm test: 56 files / 662 tests passed
- lint 0
- format:check clean
- BN1 acceptance: 11/11 passed
