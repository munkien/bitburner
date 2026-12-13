# S4 — main integration (complete)

## Delivered
- `packages/suite/src/sleeves/launch.ts`: mirrors `contracts/launch.ts` one function at a time.
  - `SLEEVES_WORKER_SCRIPT`, `hasSleeveAccess(ResetInfoView)`, `sleeveAccessReason`.
  - Pure `planSleevesLaunch({ enabled, access, running, homeFreeRam, scriptRam })`. Its order is disabled → unavailable → running → not on home → need/free RAM.
  - `currentSleevesConfig(io, config)`.
  - `ensureSleevesWorker(ns, startupConfig)` returns `{ state, reason, pid? }` and never throws. A failure inside `getResetInfo` → `unavailable` (fail closed). A failure inside `ps`/`getServer`/`exec` → `not-launched`.
  - The status reasons carry no `sleeves:` prefix (scenario 6 pins the exact text). The print lines do carry it.
- `orchestrator/act.ts`: `ensureSleevesWorker` runs right after `ensureContractsWorker`, under the same `resetThisTick` guard, and fills `ExecutionResult.sleevesLaunch?`.
- `orchestrator/types.ts`: `Status.coordination?: SleevesCoordination` and `Status.sleeves?: { state, reason }`.
- `orchestrator/loop.ts`:
  - `sleevesStatusSlices` adds coordination while enabled. "Enabled" follows the launcher's current-config verdict; on a reset tick it follows main's config. If `buildCoordination` throws, the error becomes a status warning and coordination is left absent, which the worker reads as "paused".
  - `sleevesStateLine` prints `sleeves: unavailable|disabled — <reason>` only when the state changes. To support that, `PreviousTick.sleevesState` is carried across ticks, including reset ticks.
- `tools/push.mjs`: `sleeves/worker.ts` added to ENTRYPOINTS.
- Tests:
  - `tests/unit/sleeves-worker-launch.test.ts` (15)
  - `tests/unit/sleeves-act-launch.test.ts` (4)
  - `tests/integration/sleeves-orchestrator.test.ts` (4: SC4 BN1 + disabled, SC8 main half launched → running, and not-launched)
  - `tests/unit/sleeves-ram-boundary.test.ts` (3: main bundle clean, worker bundle has the refs, `push --dry-run` lists the worker)

## Out-of-ownership fix (required for SC9 / acceptance A7)
`config/load.ts` (owned by S1, which has finished) `mergeSleeves` contained `phases.bladeburner`. That put a `.bladeburner` member reference into `main.ts`'s bundle, so both A7 and SC9 regexes failed. I replaced it with a keyed `nested(key)` helper. Behaviour is unchanged: config-load, config-type-parity and main-entrypoint tests are green.

## Measurements
- `push --dry-run` bundle sizes: main.ts 223,757 B; sleeves/worker.ts 93,516 B, built against S3's then-uncommitted worker. The dry run does not expose `getScriptRam`. `main.ts` gains exactly one game call, `getResetInfo` (1 GB).

## Gates (at commit time, S3 still in flight)
- typecheck and lint: clean.
- `npm test`: 1312/1314 passed before S3's worker existed. The 2 failures were the worker-bundle and push-dry-run checks, which need `sleeves/worker.ts`. Both pass now that S3's file is on disk.
- `format:check`: clean for S4 files. The only warnings are in S3's in-flight `sleeves/{execute,observe,state}.ts`.
- Acceptance A7: passes. Scenario 6 waits for the S5 `viaMain` driver.
