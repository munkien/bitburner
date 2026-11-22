# s5 exits round 3: defer entries when a clearing exit is refused

type: journal
job_name: Exits and risk brakes
created: 2026-11-22T12:25:00.000Z
base_commit: 28456a6

## Fix

`executeStocks` now collects entry actions (`enterLong`, `enterShort`,
`placeLimit`) and only runs them after every planned exit has been attempted.
If any exit fails (throws or returns a non-finite/zero price), all entries are
deferred to the next cycle with an explicit `deferred: N exits refused` detail
and log line. The persisted portfolio is not advanced on a partial failure, so a
profitable clearing exit that was refused can never lift the durable
`haltedAt` and let an entry through on the same tick. Exits remain independent
and are retried next cycle against a fresh observation.

## Regression tests added (`tests/unit/stocks-exits.test.ts`)

- `halted clearing-exit refusal > suppresses the entry and keeps the durable halt when the clearing exit is refused`
  - startValue 1e11, realizedPnl -2e10, haltedAt 42; AAA 2e9@10 marked $20 with
    a bearish forecast (clearing exit +2e10); BBB forecast 0.80; balance 5e10.
  - `sellStock` throws: `buyStock` is never called, ledger `haltedAt` stays 42,
    entry is reported deferred, AAA still held.
  - Next cycle with a working `sellStock`: exit fills, halt clears, entry buys.
- `halted clearing-exit refusal > executes entries in the same cycle when every exit succeeds`
  - same market without a persisted halt: exit + entry both execute in one cycle.

## Gates

typecheck 0; npm test 55 files / 626 tests; lint 0; format:check 0;
BN1 acceptance 11/11.
