# S3 retry 2 — cumulative reserve headroom, executed-status, override relaunch

type: journal
job: S3 Worker runtime (retry 2)
created: 2026-12-13

## Fixes

1. **Cumulative reserve (Iron Law 5, spec § 7.5).** `execute.ts` `admit()` now checks
   `min(live − uncharged, obs.money − charged − uncharged)` against `sleeves.reserve`, where
   `uncharged` = gym reservations admitted this evaluation (the game bills them per second, so
   live money never shows them) and `charged` = travel/purchases already paid. Live money is
   still re-read before every spend. The zero-cost rule (evaluateSpend allows cost 0) and the
   strict stop (the first refused positive cost stops positive spending) are unchanged.
   Pinned repros: live 1.02e7 / reserve 1e7 with two $144k gyms + $100k aug → one gym, one crime,
   no aug; live 1.1e7 with $144k gym + $900k aug → aug refused; + $800k aug → both pass.
2. **Status matches execution (spec § 7.9/7.10).** `SleeveExecution` now returns
   `assignments` (post-degrade) and `paused` (the live re-read's pause, else the plan's).
   `status.ts` builds `sleeves[]`, `paused`, `pauseReason` and `reason` from them. A refused
   travel now also degrades to the best crime (still the single write) instead of a bare skip.
3. **run.ts relaunch churn.** The disabled decision uses `resolution.config.enabled` only, so an
   override that enables sleeves over a disabled base keeps the worker running.
4. **Property tests.** The hostile-plan property no longer reads `execution.gymReservations`:
   gym spend is counted from the fake's CLASS tasks, and it asserts
   `liveMoney − charged − trained × reservation ≥ reserve`. A new 200-seed property
   ("cumulative reserve across gym reservations and purchases") derives the exact expected gyms
   and augs from live money, reserve and plan via the spec priority rule (integers, exact).
   Coverage: partialGyms 15, multiGymThenBuy 42, augRefusedByGyms 18, zeroAfterStop 65.

## Mutation checks (all killed)

- `effective = balance` (old per-item check): 2 unit repros + the cumulative property fail.
- status built from `decision.assignments` / `decision.paused`: the runtime status test fails.
- `!config.sleeves.enabled || !resolution.config.enabled`: the override-on/base-off worker test fails.

## Gates

typecheck, lint, format:check, `npm test` (99 files / 1420 tests), `npm run test:props`: pass.
Acceptance: 62/67. The 5 sleeves failures are the `viaMain` Scenario 2 / Scenario 6 cases owned
by S5; the count is unchanged from before this retry.
