# S4 retry 2: runOrchestrator test for carrying launcher state across reset ticks

type: journal
job: S4 Main integration (retry #2)
created: 2026-12-13

## Gap closed
test_critic round 2 found that nothing tested `loop.ts:734` (`result.status.sleeves?.state ?? previous?.sleevesState`). This retry closes that gap with tests only. No product code changed.

## Tests added (`tests/integration/sleeves-orchestrator.test.ts`)
- **Fixture `installWorld`:** BN10. CyberSec sells GEN and GEN2. The augmentation priority is empty and the purchase cap is 1, so after the player buys one augmentation between ticks, the real planner issues `installAugmentations` on the next tick. Over 7 ticks, ticks 3 and 4 are back-to-back reset ticks.
- **Override-false (`bitnodeOverrides.10.enabled: false`):**
  - two installs happen;
  - no `status.sleeves` on the reset ticks;
  - no `status.coordination` on any of the 7 ticks;
  - `disabled` with the override reason on every launch-check tick;
  - exactly one `sleeves:` state line in total;
  - zero worker execs and zero sleeve calls.
- **Override-true with the base off (enabled carry-forward):** coordination is present, and stamped with `updatedAt`, on every tick, including both reset ticks. The worker relaunches after the resets.

## Mutation check
I dropped `?? previous?.sleevesState` at loop.ts:734. Both new tests fail:
- override-false: coordination is written on reset tick 4;
- override-true: coordination is missing on tick 4.

The file was then restored.

## Gates
- `npm test`: 99 files, 1409 tests, green.
- lint and format:check: clean.
- `push --dry-run`: exits 0 (`sleeves/worker.ts`, 98,090 bytes).
- Acceptance A7: green.
- `npm run typecheck` fails in the working tree only because of uncommitted, concurrent S3 edits to `sleeves/{execute,run,status}.ts`, which this job does not own. On a clean HEAD worktree with this test added, typecheck is clean and the file passes 12/12.
