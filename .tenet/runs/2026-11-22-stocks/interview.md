# Interview: Stocks (Milestone 2 / A9)

Date: 2026-11-22
Mode: Standard
Rounds: 1

## Mode Selection

- Prompt shown: "Recommended: Standard. Rationale: the architecture, harness, and config system are already proven and the stock scope + trading policy are written down in roadmap.md and stocks-policy.md; the unknowns are strategy/fixture details, not project structure. Standard gives a compact 3-5 question interview plus full spec/harness/readiness gates. Which mode?" Options: Standard / Full / Quick.
- User response: Standard
- Selected mode: standard
- Selection basis: explicit_user_choice

## Clarity Score

- Round 1: Goal 0.70, Constraints 0.75, Success 0.65 -> 0.70 (below gate). Gaps: fixture cases not enumerated with expected behaviour, no numeric defaults, order-book semantics unresearched, no-access behaviour assumed, tuning scope assumed, no cadence/metrics, policy criteria not restated, property scale vague.
- Round 2 (final): Goal 0.90, Constraints 0.75, Success criteria 0.85 -> **0.84 / 0.80 required. PASSED.**
- Residual (non-blocking, carried to spec): allocation weights among multiple viable symbols; limit-order lifecycle details and an A9 limit-order fixture; enumerated config bounds; loss-limit trip/exit semantics; net-worth vs liquid-balance definition and reserve interaction.

## Round 1

### Questions Asked

1. **What does "done" mean for stocks (A9)?** Roadmap scope was: WSE/TIX purchase, forecast-driven longs, auto-tuned caps, shorts with fallback, exits, 6-fixture gate.
   > "Add order-book limit orders" — include the v3 order-book calls (`placeOrder`/`cancelOrder`) for entries/exits, in addition to the roadmap scope. No further systems.

2. **How should the stock module run relative to the hacking economy?**
   > "Always-on parallel module, single budget (Recommended)" — evaluate every tick alongside hacking, spend through the one budget function, shared reserve, config toggle. Stock profit funds the economy and vice versa.

3. **How should the volatile market fixtures be built?**
   > "Deterministic documented series + seeded generator (Recommended)" — hand-built forecast/price/volatility series for the six required cases, pinned to v3.0.1 API semantics, plus a seeded random-walk generator for property tests (loss limits hold across many markets).

4. **Auto-tune persistence and defaults (policy open question 1+2).**
   > "Persist across runs + configurable defaults (Recommended)" — EWMA edge and tuned threshold live in the ledger (survive restart and runs); documented defaults for minFraction/maxFraction/entry threshold in the config schema with bounds, all overridable.

5. **When may the suite buy WSE + TIX access (policy open question 3)?**
   > "Net-worth multiple + configured cap (Recommended)" — buy access only when liquid balance ≥ N × combined WSE+TIX cost (N configurable, default 5), and the spend still passes the access cap and reserve.

### Decisions Made

- A9 deliverable = roadmap scope **plus** order-book limit orders (`placeOrder`, `cancelOrder`); no other systems.
- Stocks is an always-on parallel module with a single shared budget and reserve; config toggle; no separate phase.
- Fixtures: deterministic documented series for the six A9 cases + a seeded generator for property tests.
- Auto-tune state persists in the ledger across restarts and runs; defaults and bounds live in the config schema.
- WSE/TIX access is gated on a net-worth multiple (configurable, default 5× combined cost) plus the configured access cap and reserve.
- Shorts: on by default with the one-probe durable fallback already specified in `stocks-policy.md`.
- Exits, per-position and portfolio loss limits, and the flat-market inaction case all remain as specified in `stocks-policy.md`.
- No network, no save writes, no file deletion (existing Iron Laws).

### Remaining Ambiguities

- Exact v3.0.1 order-book semantics (order lifecycle, tick placement, fill rules, cancellation on reset) — researched in `research/stock-api-v3.md`; fill/partial-fill and commission-on-fill details carry into the spec.

## Round 2

Targeted the clarity gate's gaps (score 0.70). Research: `research/stock-api-v3.md`
(source-verified against pinned v3.0.1).

### Questions Asked

1. **Order-book reality check:** v3.0.1 requires BitNode-8 or SF8 Level 3 for `placeOrder`/`cancelOrder`/`getOrders`; on BN1 they throw.
   > "Probe once, fall back to market orders (Recommended)" — first attempt probes; on the SF8 refusal set `stocks.orderBookDisabled` in the ledger (durable) and use market orders. Same pattern as shorts. Limit orders work when available (BN8/SF8+).

2. **Numeric defaults.** Proposed: minFraction 0.02, maxFraction 0.50 (|V|==1 still allows 1.0), entry when |forecast−0.5| ≥ 0.10, per-position loss limit 10%, portfolio loss limit 20%, net-worth multiple N=5, act at most once per 6 s stock update.
   > "Accept these defaults (Recommended)" — all config-overridable with bounds.

3. **No-access behavior** (TIX absent and access purchase disabled or unaffordable).
   > "Tick as a no-op with a status reason (Recommended)" — no trades, no errors; status line like `stocks: no TIX access (cost …, balance …)`. Rest of the suite unaffected.

4. **Auto-tune learning scope.**
   > "Global, keyed by symbol (Recommended)" — one EWMA per symbol in the ledger, reused across BitNodes and runs.

5. **A9 gate as testable criteria.** Six fixtures: one-viable → capFraction 1 and takes all allocatable capital; five-viable → split, none > 1/5; crash → portfolio loss limit trips and stops new entries; short-refusing → shorts durably disabled, longs still trade; thin liquidity → clipped to `getMaxShares`; flat → zero trades. Plus seeded property tests over 200 deterministic markets proving no cap/reserve breach and loss limits hold.
   > "Accept all six + 200 seeded markets (Recommended)."

### Decisions Made

- Order-book limit orders are implemented but probe-once/fallback: BN1 (no SF8) records `stocks.orderBookDisabled` durably and uses market orders; BN8/SF8 L3 uses limit orders.
- Shorts likewise probe once (`stocks.shortsDisabled`), as already specified.
- Defaults: minFraction 0.02, maxFraction 0.50, entry |forecast−0.5| ≥ 0.10, per-position loss 10%, portfolio loss 20%, N=5, cadence ≤ once per 6 s stock update. All config-overridable with bounds.
- No TIX access (or purchase disabled/unaffordable) = no-op tick with a status reason.
- Auto-tune state is global per symbol in the ledger, persisted across restarts and runs.
- A9 gate = the six fixture cases with exact outcomes + 200 seeded markets property test.

### Remaining Ambiguities

- Limit-order fill/partial-fill and cancel-on-reset semantics: model the documented lifecycle in the fake; confirm against source in spec (does not block).
- Whether commission applies to limit fills as well as market orders (source suggests a per-trade commission; confirm in spec).
- Whether shorts share `getMaxShares` or have a separate cap (source uses the same stock `maxShares`; treat as shared).

## Model Tier Decision

- Prompt shown: "Which model tier will execute the implementation jobs? frontier = fewer, larger goal-oriented jobs; local = more, smaller jobs with explicit per-job acceptance criteria."
- User response: local
- Selected model_tier: local
- Selection basis: explicit_user_choice

## Summary

Milestone 2 adds a stock-trading system to the existing headless suite: buy WSE + TIX access when a configurable net-worth multiple and the access cap allow; trade long and short on the game's forecast API with auto-tuned, opportunity-count-driven position caps; use order-book limit orders as well as plain buys/sells; exit on forecast reversal or loss limits; persist tuning in the ledger across restarts and runs. It runs as an always-on module sharing the single budget/reserve with the hacking economy, and is proven by six volatile-market fixtures plus seeded property tests.
