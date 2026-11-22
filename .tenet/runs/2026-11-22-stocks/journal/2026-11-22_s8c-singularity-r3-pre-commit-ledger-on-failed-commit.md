# S8c round 3: failed completion write returns the pre-commit ledger

type: journal
job_name: S8c-singularity-r3
base: b4b5b4f
created: 2026-11-22T15:15:00.000Z

## Findings

- **root_cause**: `act.ts` `destroy()` returned `committed.ledger` even when
  `commit()` failed. `commit()` applies `recordMilestone(world_daemon_destroyed)`
  and `completeBitnode` in memory before `persistLedger`, so a failed write
  returned a "complete" ledger that disk never received. `loop.ts` adopted it,
  `decide()` idled with "ledger records BitNode 1 as complete", and
  `singularity.destroyW0r1dD43m0n` was never called.
- **fix**: derive `persistedLedger = committed?.ok === true ? committed.ledger :
  engaged` after the hook. The refusal branch and a failed post-hook completion
  now return `engaged` (matching disk) with no completion events; only a durable
  `ok: true` commit exposes `committed.ledger`.
- **fake_parity**: the fake `destroyW0r1dD43m0n` now validates `nextBN` against
  v3.0.1 `validBitNodes` (1..15) and throws `Invalid BitNode: <n>.` before any
  requirement check, matching `src/NetscriptFunctions/Singularity.ts` at v3.0.1.
- **join_faction**: the fake already returned `false` for an already-joined
  member; a regression test now pins that v3.0.1 behaviour.

## Tests added

- `orchestrator-act`: failure of the *second* (completion) write keeps
  `bitnodes["1"].status === "in_progress"`, emits no completion events, never
  calls the game, and the next `decide()` re-issues `hackWorldDaemon` rather
  than reporting completion. Verified this test fails (status "complete") when
  the fix is reverted.
- `orchestrator-act`: a custom hook that signals success without calling
  `commit()` still produces exactly two ledger writes (engaged + one
  completion), a complete in-memory and on-disk ledger, and one
  `world_daemon_destroyed` milestone.
- `completion-worlddaemon`: asserts `destroyW0r1dD43m0n` receives
  `gates.nextBitnode`; a failing completion write refuses and leaves durable
  state `in_progress`.
- `harness-fake-ns`: invalid `nextBN` (0, 16) throws `Invalid BitNode` with no
  backdoor/finish side effects; `joinFaction` returns `false` when already a
  member.

## Gates

typecheck 0; npm test 62 files/752 tests; props 5 files/11 tests; sim 3 files/15
tests; acceptance 2 files/17 tests; lint 0; format 0.
