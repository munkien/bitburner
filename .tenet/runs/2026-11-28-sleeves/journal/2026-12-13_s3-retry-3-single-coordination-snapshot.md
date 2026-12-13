# S3 retry 3 — single coordination snapshot for status

type: journal
job: S3 Worker runtime (retry 3)
created: 2026-12-13

## Fix (code_critic round-3 product_bug)

- `SleeveExecution.coordination` (new): the coordination snapshot `paused` was derived
  from. It starts as the evaluation-start read (`context.coordination`). When the executor's
  one live re-read runs, it becomes the re-read's snapshot (null when unavailable/stale).
  The exception is a re-read that finds no pause while the plan's evaluation-start pause
  still applies; then the start snapshot is kept, so the snapshot and the pause still agree.
- `sleevesStatusSummary` builds `status.coordination` from `execution.coordination`. The
  separate `coordination` input was removed, and `run.ts` no longer passes `read.coordination`.
  No second read was added.

## Tests

- `tests/integration/sleeves-runtime.test.ts`, describe "Spec § 7.10: paused, pauseReason and
  coordination come from one coordination snapshot": `savingFor` set between the reads, stale at
  the re-read, changed-but-not-paused at the re-read, and the no-re-read path. These cover the
  persisted status beyond the paused degrade.
  Mutation: returning `context.coordination` instead of the snapshot fails the first three.
- `tests/unit/sleeves-execute.test.ts` "starting-money headroom … binds when live money lags a
  charge" pins the `obs.money − charged − uncharged` term (stale `getPlayer`, out-of-bounds
  share 2 so the cap is not binding). Mutation: dropping the term fails it. Note: with
  `maxSpendShare ≤ 1` this term is implied by the cap check (defense in depth).

## Gates

typecheck, npm test (1425), test:props (15), lint, format:check all pass. Acceptance: 62 pass,
5 red = Scenario 2 (×4) and Scenario 6 (`viaMain`, S5 scope).
