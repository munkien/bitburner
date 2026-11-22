# S8c singularity namespace fix

type: journal
job_name: S8c-singularity
created: 2026-11-22T14:55:00.000Z

## Findings

- **root_cause**: v3.0.1 exposes `getOwnedAugmentations` only at
  `ns.singularity.getOwnedAugmentations` (`src/NetscriptFunctions/Singularity.ts:79`).
  The suite called the nonexistent top-level `ns.getOwnedAugmentations`, and
  `observe.ts`'s catch-all converted the resulting TypeError into
  `singularityAvailable = false`. Every SF4 save therefore reported
  "singularity locked: no Source-File 4" and parked in the money phase.
- **port_fix**: added `getOwnedAugmentations(purchased?)` to `SingularityPort`,
  removed it from the top-level `NsPort`, and moved `observe.ts` to
  `ns.singularity.getOwnedAugmentations(false/true)`.
- **fake_fidelity**: the fake NS no longer has a top-level
  `getOwnedAugmentations`; accessing it throws `UnmockedNsCall`. The method now
  lives under `fake.singularity` and is Source-File 4 gated exactly like the
  real API.
- **error_narrowing**: only a message containing "requires Source-File 4" sets
  `singularityAvailable = false`. Any other singularity error is recorded in
  `observation.singularityError` and surfaced by `loop.ts` as
  `singularity error: <message>` in `/data/status.json` warnings, so a suite
  defect cannot masquerade as a locked save (Iron Law 7).
- **regression_tests**: added to `tests/unit/observe-singularity-locked.test.ts`
  (SF4 fake observes factions/augmentations, fresh fake stays locked, unrelated
  `boom` is surfaced through status warnings, top-level call fails loudly) and
  updated `orchestrator-observe`, `harness-fake-ns`, and
  `harness-fake-ns-coverage`.
- **in_game_bundle**: regenerated `game-upload/main.ts` with
  `node tools/push.mjs`; the upload now calls
  `ns.singularity.getOwnedAugmentations`. `game-upload/` is gitignored, so the
  bundle is a local operator artifact, not part of the commit.
