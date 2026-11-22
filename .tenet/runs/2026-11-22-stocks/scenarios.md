# Scenarios: Stock Market (Milestone 2 / A9)

## Scenarios (Success)

1. **Access ladder.** With $200m–$5.2b liquid and `netWorthMultiple = 5`, the
   suite buys WSE then stops (TIX needs $26b); at $26b+ it buys TIX; at $151b+ it
   buys the 4S TIX API. No tier is bought when `access.enabled = false`, when the
   next cost exceeds `access.spendCap`, or when the purchase would breach the
   shared reserve.
2. **No access is a clean no-op.** A fresh BN1 run with access purchase disabled
   trades nothing, throws nothing, and records `stocks: no TIX access (cost …,
   balance …)`.
3. **One viable symbol takes all allocatable capital.** A rally fixture where only
   one symbol passes the entry filter yields `capFraction = 1`, a position sized
   to `allocatable = balance − reserve − committed`, clipped only by
   `getMaxShares`.
4. **Five viable symbols split evenly.** The same rally with five candidates
   yields five positions, each ≈ 1/5 of allocatable capital, none above 1/5 and
   none above its `getMaxShares`.
5. **Crash trips the portfolio stop.** A crash fixture drives realized +
   unrealized loss to `portfolioLossLimit`; the module sets
   `ledger.stocks.portfolioHalted`, opens nothing new, and still closes an
   existing position when its exit condition fires.
6. **Per-position loss exit.** A long whose price falls `perPositionLossLimit`
   below its entry average is sold without waiting for forecast reversal.
7. **Short-refusing market.** On BN1 the first `buyShort` is refused (SF8 L2
   required); `ledger.stocks.shortsDisabled` is written once, longs keep trading,
   and no second short attempt occurs in the run or after a restart.
8. **Order book available.** With SF8 L3 modelled, **long** entries are placed as
   marketable limit orders at the current ask and fill immediately per spec § 7.6.
   If an order is still open in the same cycle it is cancelled immediately — no
   order rests across ticks. **Short entries are always market orders** (a short
   limit buy is an unbounded stop-buy). Exits still use market orders.
9. **Order book refused.** On BN1 the first `placeOrder`/`getOrders` is refused
   (SF8 L3 required); `ledger.stocks.orderBookDisabled` is written once and the
   module uses market orders thereafter.
10. **Thin liquidity.** A candidate whose `getMaxShares` is below the target size
    is sized to the remaining `getMaxShares` capacity, with no error and a log line naming the size; an oversized request is refused by the fake (v3.0.1 semantics).
11. **Flat market.** A flat fixture (forecast pinned at 0.5, no movement) produces
    **zero trades**, proving inaction as strongly as the rally proves action.
12. **Tuning persists and stays bounded.** Repeated wins lower the threshold toward
    `minThreshold` and raise `minFraction` toward `minFractionCeiling`; repeated
    losses reverse both; every value stays inside the configured bounds, survives
    a restart, and logs one line per change.
13. **Restart re-derives.** Killing and restarting the orchestrator mid-position
    re-reads positions, does not duplicate an order already sent, keeps
    `shortsDisabled`/`orderBookDisabled`, and continues trading.
14. **Status feed for the future UI.** Every `statusEveryTicks` ticks `/data/status.json`
    carries a `stocks` block (access tier, open positions, total P&L, halt,
    fallback flags, tuning) that matches the live ledger and positions. No UI is
    built in this run; this is the data contract milestone 3 will consume.

## Anti-Scenarios (Failure)

1. **Cap bypass.** Any order that exceeds the per-symbol cap, `getMaxShares`, the
   portfolio halt, or the shared reserve — or any stock purchase that bypasses
   `evaluateSpend` — fails, even if the final balance looks fine.
2. **Blind trading.** Any trade placed without a fresh forecast (no 4S API) fails.
3. **Fallback retry loop.** More than one short probe or one order-book probe per
   run, or a refused capability retried after it was durably disabled, fails.
4. **Probe wedges the tick.** A refused `buyShort`/`placeOrder` that throws out of
   the tick and stops the rest of the orchestrator fails.
5. **Exit blocked.** The portfolio halt, allocation rule, or a full cap preventing
   a legitimate exit fails.
6. **Tautological fixture / oracle.** A fixture that simply encodes the
   implementation's expected output, a market that only goes up, or a test that
   passes with `stocks/strategy.ts` deleted, fails review.
7. **Literal thresholds.** A market threshold hardcoded in `stocks/**` instead of
   config, or a config value ignored, fails (C1).
8. **Cadence violation.** Acting every 1 s tick instead of per stock update, or
   placing two action sets within one market update, fails.
9. **Tuning widens a hard cap.** Any auto-tune adjustment that increases a cap,
   the reserve, or a loss limit beyond its configured bound fails.
10. **Side effects.** Any `ns.rm`, save write, network call, or `.tenet/project/**`
    edit fails immediately.
