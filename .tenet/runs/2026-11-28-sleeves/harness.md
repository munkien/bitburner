# Harness: Sleeves (A8)

This is the run-local quality contract. It is derived from `spec.md` and `.tenet/project/testing.md` and follows the hacknet-contracts harness (`.tenet/runs/2026-11-26-hacknet-contracts/harness.md`). Where this file and project doctrine disagree, this file wins for this run, and the disagreement goes in a doctrine-drift note.

**Start condition: met.** Run `2026-11-26-hacknet-contracts` has finished, and branch `tenet/2026-11-28-sleeves` was cut from it at `2fa3278`; HEAD is `9d2c782`. This run edits shared files: `orchestrator/act.ts`, `orchestrator/loop.ts`, `orchestrator/ns.ts`, `orchestrator/types.ts`, `testing/fakeNs.ts`, `testing/fixtures.ts`, the config files and `tools/push.mjs`. Within this run, jobs that touch the same shared file are serialized (decomposition DAG).

## Formatting & Linting

- `npm run typecheck` → `tsc -b --noEmit`, zero errors.
- `npm run format:check` → Prettier clean.
- `npm run lint` → ESLint clean: no floating promises, no `console.log` in suite code, no `any` in exported signatures.
- No numeric threshold literal in `packages/suite/src/sleeves/**` outside the cited `GAME_CONSTANTS` in `sleeves/types.ts` (spec § 5.4). `tests/unit/c1-suite-threshold-literals.test.ts` is extended:
  - its pragma pin list gains `src/sleeves/types.ts`, and no other new file;
  - its tree-scan test asserts that `src/sleeves/strategy.ts` is scanned.
- `tests/unit/suite-safety-static.test.ts` keeps proving no deletion, no writes outside `/data/`, and no network, and it scans `sleeves/**`. `SLEEVES_PATH` must be traceable to the `/data` allow-list.

## Testing

| Command | Scope | Gate |
|---|---|---|
| `npm test` | unit + integration + sim + prop + bridge | must pass |
| `npm run test:props` | spending-guard property test, fixed seed list (spec § 9.2) | must pass |
| `npm run test:sim` | 24 h BN10 sleeve sim (spec § 9.10) plus the existing sims | must pass; the sleeve sim takes < 60 s |
| `npm run test:acceptance` | existing files + `tests/acceptance/sleeves.test.ts` | must pass (the new file is red until the final job) |
| `node tools/push.mjs --dry-run` | bundles, including `sleeves/worker.ts` | exit 0 |
| `npm run typecheck` / `lint` / `format:check` | — | must pass |

Rules:

- **Every test asserts an observable outcome.** That means calls recorded on the fake, TaskKeys, money values, `/data/sleeves.json` or `/data/status.json` contents, or log lines on the `print` channel. "Did not throw" is never enough on its own.
- **The A8 gate is a table, not a sample.** The phase-table test covers every phase, every conflict rule and every tie-break listed in spec § 7.4 (spec § 9.1).
- **Expected values are independent.** Crime rankings and success chances in tests are computed in the test from the cited source table (or are hand-checked numbers such as Shoplift 0.041 at stats 1). They never come from calling `sleeves/crime.ts`.
- **The fake is deterministic and fails loudly.** Seeded RNG only. Any `ns.sleeve`, `ns.bladeburner`, `ns.gang` or top-level member not in spec § 3 throws `UnmockedNsCall`.
- **The fake models the real gates** (spec § 13):
  - the access-error throw without SF10/BN10;
  - the BN10-only throws on `purchaseSleeve`/`upgradeMemory`;
  - the three `setToFactionWork` throws, and false for an unoffered type;
  - travel idles the sleeve;
  - recovery idles at shock 0 and synchro at sync 100;
  - the aug list is not shock-filtered but the purchase is refused at shock > 0, and a successful purchase resets exp;
  - `prestige()` effects on reset.

  A permissive fake is a defect.
- **Property tests fuzz game state** (sleeve counts, shock, stats, money, BN, coordination), not only config. Seeds are a fixed, committed list of at least 200.
- **A guard test that passes with the guard deleted is a defect.** Each spending guard and each conflict rule has a mutation check (spec § 9.2).
- **Channel fidelity:** assertions about `tail` output read the fake's `printLogs` only.
- **Clock:** manual-window tests use the fake clock (`packages/suite/src/testing/clock.ts`). No test sleeps in real time.

## Architecture Rules

- `sleeves/observe.ts` is the only reader of `ns.sleeve`, `ns.bladeburner` and `ns.gang`. `sleeves/execute.ts` is the only writer. `sleeves/state.ts` is the only writer of `/data/sleeves.json`.
- `sleeves/strategy.ts`, `crime.ts`, `config.ts`, `coordination.ts` (the parse/build functions) and `status.ts` are pure: no `ns`, no clock, no module-level state. `now` arrives as a parameter.
- **`main.ts`'s import graph must not reach any `ns.sleeve`, `ns.bladeburner` or `ns.gang` reference** (spec § 4.4, § 9.9). `main.ts` may import from `sleeves/` only `launch.ts`, `coordination.ts` and type-only `types.ts`. All sleeve calls run in `sleeves/worker.ts`.
- `main.ts` gains exactly one game call: `getResetInfo`. The phase machine and `decide()` are unchanged. Sleeves is not a phase and adds no `with*` wrapper. `Decision.savingFor` is read, never recomputed, and gates spending only.
- `status.coordination.repFactions` is built in pure `sleeves/coordination.ts` from the existing exports `evaluateNextAugmentation`, `detectInvites` and `nextRepGoal` (spec § 4.3). `progression/**` is not modified, and the faction phase never reads `savingFor`.
- Phase order is fixed at the front: recovery, then sync to `phases.sync.target` (enabled by default, target 50). Only after that come the ranked phases (faction (rep target) > Bladeburner > crime) and gym. No ranked or gym write goes to a sleeve below the sync target.
- Every sleeve purchase and travel goes through `evaluateSpend` with `sleeves.reserve` on live money and is checked against the evaluation cap. `spending.reserve` and `hacknet.reserve` are never read by sleeves code.
- Covenant calls appear only behind the `currentNode === 10 && covenantMember` guard. Aug purchases appear only behind the `shock === 0` guard.
- `setToFactionWork` is called only after the pure conflict check (member, not gang, not occupied, and at most `phases.faction.maxSleevesOnPlayerFaction` (default 1) sleeves on the player's faction — spec § 7.4.3) passes.
- Only the exact v3.0.1 API names and enum strings are used (spec § 3, `research/sleeve-api-v3.0.1.md` § 3). No invented members.

## Code Principles

- Pure decision plus a thin imperative shell, as in `hacknet/` and `stocks/`. Follow `hacknet/`'s file naming and idioms.
- Errors are values in decision code. Exceptions exist only at the `ns` boundary, where they are caught and turned into per-sleeve reasons.
- Every write, buy, hold, pause, skip and manual transition logs one line naming its rule and threshold (spec § 7.9).
- Tie-breaks are explicit and deterministic, with one named test per tie-break.
- No retry inside an evaluation. Recovery happens by re-observing next evaluation.

## Danger Zones (never modify)

- `.tenet/project/**`: doctrine is read-only for implementation jobs.
- `.tenet/runs/**`: run artifacts. Jobs write only their own journal entries under `.tenet/runs/2026-11-28-sleeves/journal/`.
- `.tenet/critics.json`, `.tenet/critics/**`: owned by the orchestrator.
- `packages/bridge/**`, `packages/ui/**`: out of scope.
- `packages/suite/src/stocks/**`, `packages/suite/src/hacknet/**`, `packages/suite/src/contracts/**`: accepted work, behaviour unchanged. H5's launcher (`contracts/launch.ts`) is contracts-specific. Sleeves copies its pattern into `sleeves/launch.ts` and must not edit `contracts/**`.
- `packages/suite/src/completion/**`, `progression/**`: accepted BN1 work, unchanged.
- `orchestrator/decide.ts`: unchanged except type imports. `savingFor` derivation stays H3's.
- `**/saves/**`, `**/*.save`, `.tenet/.state/**`: never touched.
- `/home/munkien/.local/share/bitburner-src-3.0.1/**`: read-only reference. Tests must not depend on `/tmp`.

## Iron Laws

1. No module-level mutable state in suite code.
2. No file deletion. `ns.rm` is never called, and a corrupt `/data/sleeves.json` is overwritten, not deleted.
3. No save-file writes. The suite writes only `/data/*.json`.
4. No network access.
5. Sleeve spending never leaves money below `sleeves.reserve` and never exceeds `maxSpendShare × (money − reserve)` per evaluation, travel and gym reservations included. Exception: a $0 purchase is always allowed (no reserve or pause blocks it); a negative or non-finite cost is always refused.
6. Zero positive-cost sleeve purchases, travel or gym while `savingFor !== null` or coordination is unavailable. Covenant spending allows at most one buy per evaluation, in this order: a memory step for a sleeve below `memoryFloor` (cheapest first), then the next new sleeve, then memory up to `memoryCap`. It is strict: an unaffordable chosen buy stops Covenant spending for that evaluation.
7. Zero `ns.sleeve` calls without SF10/BN10 access. Zero Covenant calls outside BN10 or without Covenant membership.
8. At most one task write per sleeve per evaluation, written only on change. No write to a sleeve in a manual window.
9. Never let the game throw on a faction conflict the suite could have predicted. Never put more than `maxSleevesOnPlayerFaction` (default 1) sleeves on `playerFaction`, more than one sleeve on any other faction, or any sleeve on the gang faction.
10. Fail loudly on unknown state: a missing capability no-ops with a reason in status. Never fabricate a value or silently return 0.

## Project Doctrine Boundary

Normal jobs must not edit `.tenet/project/**`. Doctrine drift goes to `.tenet/runs/2026-11-28-sleeves/journal/` as `doctrine drift: <file>` notes with `doctrine_file`, `current_claim`, `observed_reality` and `proposed_change`. Known candidate: `testing.md` lists A8 under "Simulation" layer gates; this run proves A8 with a unit table test plus a sim, which should be recorded.

## Definition of Done (per job)

- The declared module or function exists, and at least one test fails without it.
- New behaviour is exercised through the real path: `runSleevesOnce` for the worker, `runOrchestrator` for launch and coordination. A simulation-only controller does not count.
- `typecheck`, the touched test layers, `lint` and `format:check` pass in the job's output.
- No new dependency.
- Every spend path is reserve-gated, cap-gated, pause-gated and logged.
- The job journal records the measured `getScriptRam` figures for `main.ts` delta and `sleeves/worker.ts` if `push --dry-run` exposes them.
