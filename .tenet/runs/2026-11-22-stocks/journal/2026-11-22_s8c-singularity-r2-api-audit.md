# S8c round 2: v3.0.1 singularity name/signature audit

type: journal
job_name: S8c-singularity-r2
base: 12ff95c
created: 2026-11-22T15:10:00.000Z

## Findings

- **root_cause_1**: v3.0.1 has no `ns.singularity.getFactionInvitations`.
  `observe.ts` called it first, so the SF4 save threw before the owned-augmentation
  reads and factions/augmentations stayed empty even after the narrowed catch.
  The real call is `checkFactionInvitations(): FactionName[]`, which triggers the
  invitation check and returns outstanding invitations.
- **root_cause_2**: v3.0.1 has no `ns.singularity.destroyW0r1dD43mN`. The real
  call is `destroyW0r1dD43m0n(nextBN, callbackScript?, bitNodeOptions?): void`:
  it sets `backdoorInstalled`, calls `enterBitNode`, and can kill the script. A
  post-call boolean/backdoor re-read is impossible in the real game.
- **fix_1**: renamed the port, observe, fake and every test helper to
  `checkFactionInvitations`; updated the comments to the v3.0.1 semantics.
- **fix_2**: ported `destroyW0r1dD43m0n` as `void`. Added
  `DestroyContext.commit(): { ledger, ok }`. `destroyWorldDaemon` now validates
  level/Red Pill/singularity/path/admin, calls `commit()` (which records
  `world_daemon_destroyed` + `completeBitnode` and persists), refuses without
  calling the game when the write fails, then calls the void API and returns
  `destroyed: true`. The post-call backdoor check is gone.
- **act_wiring**: the executor's `commit` is idempotent; the engaged write still
  happens first, the completion write happens exactly once (inside the boundary
  hook on the real path, after the hook only if a custom hook signalled success
  without committing). No double milestones or writes.
- **fake_parity**: the fake exposes only the real names; the old names now throw
  `UnmockedNsCall`. `destroyW0r1dD43m0n` is a void no-op on unmet gates and sets
  `backdoorInstalled` + `bitNodeFinished` on success. `joinFaction` also returns
  `false` for an existing member, matching v3.0.1.
- **bundle**: `npm run push` regenerated `game-upload/main.ts`; it now calls
  `checkFactionInvitations` and `destroyW0r1dD43m0n`.

## API audit (SingularityPort vs v3.0.1)

All 17 port members were compared against the 64 keys in
`src/NetscriptFunctions/Singularity.ts` at v3.0.1. No remaining name or
signature mismatch.

| Port member | v3.0.1 | Status |
|---|---|---|
| `getOwnedAugmentations(purchased?)` | same | OK |
| `checkFactionInvitations()` | same | renamed from `getFactionInvitations` |
| `getFactionRep` / `getFactionFavor` | same | OK |
| `getAugmentationsFromFaction` | same | OK |
| `getAugmentationPrice` / `getAugmentationRepReq` / `getAugmentationPrereq` | same | OK |
| `joinFaction` | same | OK (fake now returns false when already a member) |
| `workForFaction(name, type)` | `(faction, workType, focus?)` | OK (optional focus omitted) |
| `purchaseAugmentation` | same | OK |
| `installAugmentations(callback?)` | same | OK |
| `purchaseTor` / `purchaseProgram` | same | OK |
| `getUpgradeHomeRamCost` / `upgradeHomeRam` | same | OK |
| `destroyW0r1dD43m0n(nextBN, callbackScript?, bitNodeOptions?)` | same | renamed + `void` |

## Tests added/updated

- `completion-worlddaemon`: commit-before-destroy order with the completion in
  the persisted ledger; commit failure refuses without calling the game; locked
  singularity refuses without a call; unmet-gate and success paths.
- `harness-fake-ns`: void `destroyW0r1dD43m0n` success/no-op branches, locked
  SF4 throw; `checkFactionInvitations` through the fake.
- `harness-fake-ns-coverage`: every port member present, old names absent and
  throwing `UnmockedNsCall`.
- `orchestrator-act`: boundary refusal leaves the ledger in_progress; completion
  is persisted before "destroy" and recorded exactly once.

## Gates

typecheck 0; npm test 62 files/747 tests; props 5 files/11 tests; sim 3 files/15
tests; acceptance 2 files/17 tests; lint 0; format 0.
