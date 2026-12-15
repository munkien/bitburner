# Stock Trading Policy (Milestone 2)

Decisions given by the operator, 2026-11-21. These are the rules the stock module must implement; they are behavioural, so most become tests.

## 1. Allocation: concentrate late, diversify early

> "Only cap position while you have other options to buy. After that, buy it all. Auto-tune this."

Formally:

1. Build the **viable set** `V` = symbols passing the entry filter (forecast magnitude ≥ threshold, tradable, below `getMaxShares`).
2. Per-symbol cap fraction is derived from opportunity count, not fixed:
   `capFraction = clamp(1 / max(1, |V|), minFraction, maxFraction)`
3. When only one viable symbol remains (`|V| == 1`), `capFraction = 1` — the position may take **all allocatable capital**.
4. "Allocatable" = balance − reserve − capital already committed to open positions. The reserve and the portfolio loss limit still bind; "buy it all" never means "spend past a cap" (C2).

**Auto-tune**: `minFraction` and the entry threshold are not constants in code. The module keeps an EWMA of realised edge per symbol in the ledger and adjusts both within configured bounds:
- edge improving → threshold drifts down toward its floor, `minFraction` up toward its ceiling;
- edge decaying (loss limit hit, forecast reversal) → threshold drifts up, `minFraction` down.

Tuning is bounded, persistent (survives restart), and logged once per change with the rule and the numbers that caused it. No tuning may widen a hard cap.

## 2. Shorts: on by default, with a durable fallback

> "Shorts in but with a fallback to out."

- Attempt shorts when the forecast is sufficiently negative and the symbol is shortable.
- **Probe once per run**: on the first short attempt, if the API is unavailable, the permission is absent, or the call fails in a way that is not an ordinary unfilled order, set `shortsDisabled = true` for the rest of the run.
- The fallback is written to the ledger (`stocks.shortsDisabled`, with the reason), so a restart does not retry a capability the game has already refused.
- Longs are unaffected. A run that falls back must still pass the A9 gate.
- Never retry a refused short in a loop; one probe, one log line, done.

## 3. Spend: whatever the best order is, within limits

> "The suite may spend what is determined to be the best order."

- Order size is chosen to maximise expected edge subject to: reserve, per-symbol cap, `getMaxShares(sym)`, and available cash.
- Liquidity caps the order: never request more shares than the market allows.
- Every order logs `symbol`, `side`, `shares`, `price`, `expected edge`, `cap`, `reserve` (C3).
- If the best order is zero-sized (edge below threshold or liquidity exhausted), place nothing and say why — no minimum-size fudging.

## 4. Exits

- Exit when the forecast reverses past the threshold, or the position hits its loss limit.
- Loss limit is per position and per portfolio; both from config, never literals.
- Exits are not capped by the allocation rule — closing a position is always allowed.

## 5. Gate (A9) and fixtures

A9's gate is a mock-market test on **volatile** fixtures. Required cases:

| Fixture | Proves |
|---|---|
| Rally with one viable symbol | `capFraction = 1`, position takes all allocatable capital |
| Rally with five viable symbols | split across positions, none over `1/5` |
| Crash | loss limit fires, portfolio stops opening new positions |
| Short-refusing market | fallback disables shorts, longs still trade, ledger records it |
| Thin liquidity | order clipped to `getMaxShares`, no error |
| Flat market | **no trades at all** (flat fixtures prove nothing else, but must prove inaction) |

## Open questions deferred to its interview

- Whether auto-tune may learn **across runs** (ledger-persisted) or only within one run.
- The initial `minFraction` / `maxFraction` / entry threshold defaults, and the config keys' schema shape.
- Whether WSE + TIX purchase is gated on net worth (e.g. only buy access when balance ≥ N × cost) or on the configured access cap alone.
