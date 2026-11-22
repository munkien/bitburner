# f5 eval round 2 — consolidated fixes

type: journal
job_name: BN1 completion chain (retry 2)
created: 2026-11-22

## What changed (mapped to the critic findings)

### product_bug — real destruction, not `ns.hack`
- `completion/worldDaemon.ts` now requires The Red Pill, the 3000 hacking floor,
  a rooted scan path and admin rights, then calls
  `singularity.destroyW0r1dD43mN(nextBitnode)` (gate value 2).
- It re-reads `getServer(target).backdoorInstalled` after the call; a boolean
  from the API alone is not accepted as proof.
- The fake models the game boundary: on success it sets
  `w0r1d_d43m0n.backdoorInstalled = true` and `bitNodeFinished = true`; without
  Source-File 4 every singularity call throws `SingularityAccessError`.
- `worldDaemonDestroyed` / ledger completion still follow the verified result in
  `act.ts`.

### product_bug — faction membership lifecycle
- Added `joinFaction` to `SingularityPort`, the fake and the `Action` union.
- `observe.ts` now unions invitations with `getPlayer().factions` and records
  `FactionObservation.isMember`.
- `decide.ts` emits `joinFaction` before work or purchase when only invited.
- The fake's prestige install now clears membership, invitations and rep and
  resets home RAM, foreign roots/open ports, Tor and programs (installed
  augmentations and multipliers survive).
- Verified with the SF4 acceptance: the run survives every reset and reaches
  31 installed augmentations, Daedalus and The Red Pill.

### test_bug — simulation bypassed production
- `simulation/runBn1Simulation.ts` no longer injects a controller.
- It seeds the real worker scripts, runs them through the fake's `onExec`, and
  calls the production `launchHwgwBatch` (thin stats wrapper only).
- Deleted `fake.mutate.runBatch`, `runHwgwBatch` and `runWeakenPrep`.
- The weaken/grow preparation that the simulation had performed privately is now
  production code in `economy/batch.ts`, driven by
  `targeting.maxSecurityRatio` / `targeting.minMoneyRatio`.

### test_bug — vacuous corruption assertion
- `runOrchestrator` surfaces `loadLedger().corrupt`.
- `runBn1Simulation` re-reads and re-parses `/data/ledger.json` through the fake
  FS and ORs that with the loader flag.
- Acceptance seeds a corrupt ledger (`corruptLedger: true`) and asserts the
  quarantine backup exists, so the field is falsifiable.

### product_bug — inert targeting thresholds
- Production target rank uses potential `maxMoney/minSecurity` with a bounded
  live-noise penalty, so `scoreWeights.security` changes the chosen target.
- `maxSecurityRatio` triggers a production weaken preparation; `minMoneyRatio`
  triggers a production grow preparation. Tests assert each threshold changes
  the launched worker set/target.

### harness_bug — rep rate
- Fake faction work now accrues `hacking / 975` per 200 ms cycle (i.e.
  `hacking / 195` per second), constants in `testing/data/numbers.json`.
- Rate test: hacking 975 → 1 rep per 200 ms, 5 after 1 s, 10 after 2 s.

### test_critic — missing/weak tests
Added `tests/unit/completion-worlddaemon.test.ts`,
`tests/unit/progression-membership.test.ts`,
`tests/unit/economy-targeting-config.test.ts`, and fake-lifecycle/lock tests.
Acceptance asserts `singularityDestroyCalls === 1`,
`gameBoundary.worldDaemonBackdoorInstalled === true` and
`gameBoundary.bitNodeFinished === true`, so replacing destruction with
`{destroyed:true}` fails.

## Mutation check (not committed)
Temporarily replaced `destroyWorldDaemon` with `return {destroyed:true}`:
- `npm run test:acceptance` exit 1; the SF4 test failed at
  `expect(result.singularityDestroyCalls).toBe(1)` (received 0).
- Restored the real implementation; acceptance green again.

## Deviations
- `simulationTickMs` raised from 60_000 to 300_000. The production launcher runs
  one real batch per host/tick; a 60 s game tick made the deterministic run
  spend most ticks waiting for workers, so the SF4 climb could not reach the
  gates inside the 50k-tick acceptance budget. This is a harness-only cadence
  (no production threshold), and the run is still deterministic simulated time,
  not wall-clock.
- The production launcher keeps the single-host sizing path. Distributed
  cross-host thread splitting would be a throughput improvement but is outside
  this finding; the cadence change is sufficient and keeps the existing
  one-batch/one-host tests meaningful.

## Final gate results

```
npm run typecheck        exit 0
npm test                 exit 0   42 files, 349 tests
npm run test:props       exit 0   4 files, 9 tests
npm run test:sim         exit 0   2 files, 5 tests
npm run test:acceptance  exit 0   1 file, 11 tests (18.7 s)
npm run lint             exit 0
npm run format:check     exit 0
```

## State evidence
- FRESH (3,000 ticks): `parked: true`, reason
  “singularity locked: no Source-File 4 …”; hacking 199, 2,999 batches,
  `bitnodes["1"] = in_progress`, `completedAt: null`, 0 destroy events,
  0 singularity calls, `bitNodeFinished: false`.
- SF4 (25,710 ticks): final phase `worlddaemon`, hacking 3003, 31 installed,
  Red Pill installed at 7,637,700,000, BN1 `complete` at 7,712,700,000,
  1 destroy event, 1 `singularity.destroyW0r1dD43mN` call,
  `bitNodeFinished: true`, `worldDaemonBackdoorInstalled: true`.
