# H3 retry 1 — savingFor by price, hash headroom, stronger tests

type: journal
job: H3 (retry 1)
created: 2026-11-28

## Product fixes (spec § 4.2 and § 7.4 amendments)

- `decide.ts` `unaffordableAugmentation`: `savingFor` only when the planner's
  next augmentation is rep-ready **and `money < price`**. A planner held back
  only by the global reserve → `null`. Cap reached → `null` (unchanged).
- Join-then-buy (`progressionDecision` purchase case, seller not a member) and
  the Red Pill non-member purchase step now carry `savingFor` on the join
  decision.
- `hacknet/strategy.ts`: overflow target =
  `max(0, min(threshold × capacity, capacity − hashRate × secondsUntilNextEvaluation))`;
  trigger uses the same target; interval production ≥ capacity → sell all
  sellable and `decision.hashWarnings` → executor prints
  `hacknet: hashes: capacity < one interval of production …`.
  `secondsUntilNextEvaluation` flows `runOrchestrator.tickDelayMs` →
  `TickContext.tickDelayMs` → `DecideOptions` → `HacknetContext` (default 0).
- `act.ts` passes the refreshed `spendState.balance` into
  `executeHacknet(…, { startMoney })`, so the cycle cap is derived from the
  wallet the phase actions actually left (a purchase charged above its planned
  price no longer inflates the cap). This makes `refreshSpendState` load-bearing
  and testable.

## Test changes

- Unit `orchestrator-hacknet-decide`: join-then-buy, Red Pill join,
  global-reserve-only hold → null + Hacknet buys, cap reached + unaffordable
  next aug → null + Hacknet buys (with an uncapped control).
- Unit `hacknet-strategy`: interval headroom target (minimal count), threshold
  still binds for small intervals, capacity < interval → sell all + print line.
- Integration `hacknet-orchestrator`: exact `lastReason === stopReason`;
  cap-before-limit run ($10.1m, balanced, cap $25k, < 50 writes); refresh test
  ($1m planned vs $4m charged → cap 2.5e4).
- Sim: sf4 balanced + $20m overlay (§ 14.6) — no `paused` decision in the
  first 5 ticks and buys from tick 0.
- Acceptance: Scenario 1 passes `hacknet: { maxBuysPerCycle: 1000 }` (schema
  max; new optional `runHacknetScenario` option) so the $12m/$500k cycle stops
  on `cap:` after 237 buys; A6 asserts `hashesWasted === 0`.
- Runner: Scenario 3's saving target is now an augmentation priced above the
  scenario money (price-only rule).

## Observed (sf4, 3000 ticks, no overlay)

1378/2075 decisions are still `paused: saving for …`, but each one is while
money < the next augmentation's price (Neurotrainer I $4m, then BitWire $10m);
Hacknet buys once money passes the price. That is amended rule (b), not
anti-scenario 2.

## Mutation checks (separate worktree, removed)

All 8 killed: price-only rule, join-then-buy, Red Pill join, capReached,
interval headroom, refreshSpendState, loop tickDelayMs threading, executor cap.
