# S4 retry 1: per-BitNode override in the launcher, stronger SC8/state-line/RAM tests

type: journal
job: S4 Main integration (retry #1)
created: 2026-12-13

## Scope ruling cited
`packages/suite/src/config/load.ts` now belongs to S4 (decomposition File Ownership table, ratified 2026-12-13). The keyed `phases.bladeburner` helper from `3b38216` is kept unchanged: A7/SC9 need it, and it does not change behaviour. The earlier scope_conflict is resolved.

## Fixes
1. **product_bug, override ignored.** `sleeves/launch.ts` gains a pure `sleevesEnablement(sleeves, currentNode)`. It resolves `bitnodeOverrides["<node>"].enabled` inline: only a boolean counts, and malformed values are ignored. It does not import `sleeves/config.ts`, so the RAM boundary holds.
   - `ensureSleevesWorker` now reads `getResetInfo` first (1 GB, never a sleeve call) and then applies the override.
   - An override-false node returns `disabled` with reason `sleeves.bitnodeOverrides.<n>.enabled is false` (same text as the worker), and makes no ps/exec call.
   - An override-true node launches even when the base is off.
   - If `getResetInfo` throws, the base value decides between `disabled` and `unavailable`.
   - `loop.ts` `sleevesStatusSlices`: on a reset tick (no launch result) it follows the previous tick's launcher state, and falls back to the base config only before the first check. So an override-disabled node never writes coordination.
2. **SC8 main half.** `tests/integration/sleeves-orchestrator.test.ts` adds hand-derived planner fixtures:
   - a rep phase with NiteSec and CyberSec;
   - a resumed ledger owning Y, which drops CyberSec;
   - a saving tick (`savingFor = GEN @ 7e7`).

   A hardcoded `savingFor: null` or an ignored ledger now fails. Override-false and override-true runOrchestrator tests are added too.
3. **State line, exec pid 0, coordination throw.**
   - `tests/unit/sleeves-status-slices.test.ts` covers `sleevesStateLine`: it re-prints on a change and is quiet on an unchanged state and on reset ticks. It also covers `sleevesStatusSlices`: the warning when `buildCoordination` throws, and the reset-tick rule.
   - An integration test runs nine ticks through unavailable → disabled → unavailable and expects exactly three lines.
   - `sleeves-worker-launch.test.ts` checks that exec returning 0 gives `not-launched` with the reason `exec returned 0 (need … free …)`, with no pid.
4. **RAM boundary.** `ALLOWED_FROM_MAIN` no longer lists `sleeves/types.ts`. The test asserts that the `sleeves/` bundle inputs equal exactly `{launch.ts, coordination.ts}` and that `types.ts` is absent. Mutation check: adding a value import of `GAME_CONSTANTS` from `types.ts` in launch.ts makes the test fail.

## Gates
typecheck, lint and `npm test` (99 files, 1393 tests) are green. `push --dry-run` exits 0 and lists `sleeves/worker.ts` (97,068 bytes). Acceptance: A7 is green. Scenario 2 (×4) and Scenario 6 still fail only with `viaMain is not implemented until S5`, as planned. `format:check` flags only `tests/unit/sleeves-observe.test.ts`, which belongs to the concurrent S3 retry and is uncommitted, not S4.

## Cross-job finding (for S3 / S5)
The worker (`sleeves/run.ts:131`) treats the module as disabled when `!config.sleeves.enabled || !resolution.config.enabled`. So the base flag stays a hard off switch even when an override for the current node sets `enabled: true`. Under spec § 5.2 / § 7.8 the override replaces the base (an override leaf "overrides the base"), and this retry's brief requires an override-true node whose base is off to launch. The launcher now does that. Until the worker matches, such a node would see the worker exit at its first evaluation and be relaunched every tick. Fix belongs in S3's `run.ts`: use `resolution.config.enabled` alone.
