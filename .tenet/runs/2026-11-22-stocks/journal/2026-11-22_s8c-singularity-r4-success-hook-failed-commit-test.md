# S8c round 4: success-path custom hook + failed completion commit regression

type: journal
job_name: S8c-singularity-r4
base: 21a440b
created: 2026-11-22T15:25:00.000Z

## Findings

- **finding (test_bug)**: the round-3 fix returns `persistedLedger` when the
  executor's post-hook `commit()` fails, but only the default-hook refusal
  branch (`outcome.destroyed === false`) was tested. A custom hook that reports
  `{ destroyed: true }` without calling `commit`, followed by a failed
  completion write, took the untested branch; mutating `act.ts:338` to return
  `completion.ledger` left all orchestrator-act + completion-worlddaemon tests
  green.
- **test added**: `tests/unit/orchestrator-act.test.ts` — custom
  `destroyWorldDaemon` hook returning `{ destroyed: true, reason: "custom
  boundary" }` with `failingWriteAfter(fake.ns, 1)` (engaged write succeeds,
  completion write fails). Asserts `ok: false`, the "not durable" warning,
  `events: []`, `bitnodes["1"].status === "in_progress"` / `completedAt: null`,
  no `world_daemon_destroyed` milestone, on-disk `in_progress`, and that the next
  `decide()` does not report "BitNode 1 as complete" and re-issues
  `hackWorldDaemon`.
- **mutation check**: `act.ts:338` `ledger: persistedLedger` → `ledger:
  completion.ledger` fails the new test with
  `expected { status: 'complete', …(2) } to match object { status: 'in_progress', …(1) }`
  (1 failed | 19 passed). Restored, file byte-identical to HEAD.

## Gates

typecheck 0; npm test 62 files/753 tests; props 5 files/11 tests; sim 3
files/15 tests; acceptance 2 files/17 tests (twice); lint 0; format 0.
