# S5 retry 2 — main crash vs worker failure attribution

type: journal
job: S5 Final assembly (retry 2)
created: 2026-12-13

## Problem (round-2 code_critic)
`sleeves-scenario-viamain-crash.test.ts` threw from `runSleevesOnce`, which runs in the
loop's post-tick `sleep`. The loop's catch emitted an `exception` event, and the driver recorded
it as `main crashed: …`. So the test pinned the wrong wording, and no test crashed main's own tick.

## Fix
- `runSleevesScenario` viaMain catches a `runSleevesOnce` throw and records it as
  `workerFailure { evaluation, message }` before rethrowing. While a worker failure is recorded,
  `onEvent` does not count the resulting `exception` event as a main crash. The restart sleep then
  throws `tick N: worker evaluation N failed (main did not crash): <msg>`, so no further tick or
  evaluation runs.
- `mainRunFailure(..., workerFailure?)` reports the worker first (this covers a watchdog stop
  with no restart sleep). It is exported together with `workerFailureReason`.
- New optional test-only option `mainShouldCrash` → `runOrchestrator({ shouldCrash })`.
- Tests:
  - `sleeves-scenario-viamain-crash.test.ts` (main): `shouldCrash` at tick 1 →
    `tick 1: main crashed: orchestrator: simulated crash at tick 1` with exactly 1 worker
    evaluation. A `decide` throw inside `runTick` at tick 2 → `tick 2: main crashed: injected
    decide failure` with 2 evaluations. Both assert the message has no "worker evaluation".
  - `sleeves-scenario-viamain-worker-failure.test.ts` (renamed from the old crash test): a
    failure at evaluation 1 or 0 gives the worker wording with no "main crashed", and no later
    evaluation is attempted.
  - A unit test in `sleeves-scenario-driver-checks.test.ts` checks that the worker wins over the
    exception event.
- Mutation check: removing the attribution makes both worker-failure tests fail with
  `main crashed: injected evaluation failure`.

## Gates
typecheck, npm test (1453), props (15), sim (21), acceptance 67/67, lint, format,
push --dry-run: all pass. The retry-1 fixes are untouched (coordination checks,
walletAdjustments, 73.2 GB derived worker RAM).
