# Harness: BN1 Headless Suite

Run-local quality contract. Derived from `spec.md` § 8–§ 11, and from `.tenet/project/testing.md` (gate-per-requirement) with the doctrine-review corrections applied. Where this file and project doctrine disagree, this file wins for this run and the disagreement is a doctrine-drift note.

## Formatting & Linting

- **Typecheck**: `npm run typecheck` → `tsc -b --noEmit` across workspaces. Zero errors. No `any` in exported signatures; `unknown` + narrowing instead.
- **Formatting**: Prettier defaults, 2-space, LF, 100 cols. `npm run format:check` must pass.
- **Lint**: `npm run lint` — ESLint with `@typescript-eslint`, no floating promises (`no-floating-promises: error`), no `console.log` in suite code (use `ns.print`/`ns.tprint`).
- No file in `packages/suite/**` may contain a numeric threshold literal. Thresholds come from config. The C1 gate is a lint rule plus a test that greps suite sources for bare numeric comparisons against known threshold names.

## Testing

| Command | Scope | Gate |
|---|---|---|
| `npm test` | unit + simulation + property + integration | must pass |
| `npm run test:props` | property tests only, 1000 runs | must pass |
| `npm run test:sim` | full BN1 simulation | must pass, < 120 s |
| `npm run typecheck` | types | must pass |

Rules:

- **The harness must fail loudly on an unmocked API.** A fake `NS` method that is not implemented throws `UnmockedNsCall`; it must never return `0`, `false`, or `undefined`. Silent zeros are how tautological tests are born.
- **Every test asserts an observable outcome**, not the absence of a throw. A simulation test asserts ledger phase, ledger completion, or a specific game-state delta.
- **Fixtures are explicit and named**: BN1 server set, BN1 multiplier profile (all 1.0 except documented Source-File effects), augmentation catalogue subset, faction list with Daedalus, and **two player profiles**: `fresh` (no Source-File 4 — the singularity API is gated and calls throw) and `sf4` (Source-File 4 — singularity unlocked). The gate is modeled in the fake, not assumed away.
- **The fake models game-boundary effects, not just return values.** A prestige augment install clears faction membership/invitations/rep and deletes foreign-server root, Tor and programs (v3.0.1 `Faction.prestigeAugmentation`). `singularity.destroyW0r1dD43mN` requires the Red Pill + hacking ≥ the target floor + admin rights, then sets `backdoorInstalled` and the BitNode-finished state. Faction rep accrues at the v3.0.1 rate (`hacking/975` per 200 ms cycle, i.e. `hacking/195` per second), with constants in `testing/data/numbers.json`.
- **Production-path simulation**: the simulation must drive `launchHwgwBatch`/`createBatchLauncher` and the real worker scripts through the fake's `onExec` hook. A simulation-only controller, `fake.mutate` shortcut, or fallback math absent from production is a defect.
- **No vacuous result fields**: a result field in the simulation output must be derived from the persisted game state (e.g. `ledgerCorrupt` from re-reading `/data/ledger.json`), or it must not exist. A hardcoded constant that makes an assertion unfalsifiable is a defect.
- A test that would pass with the implementation deleted is a defect.

## Architecture Rules

- `packages/suite/src/orchestrator` is pure with respect to the game: it receives an observation and returns actions. Any direct `ns.*` call inside a decision function is a defect; calls belong to the action executor.
- Workers are separate scripts with no analysis calls. Their only arguments are target, action and `additionalMsec`.
- The ledger is written before destructive/irreversible actions (augmentation install, BitNode destruction) and never after.
- One source of thresholds: `packages/config-schema`. Module code imports types and reads values from the validated config object.
- `packages/bridge` and `packages/ui` contain a README only. Adding source there is out of scope for this milestone and fails eval (`scope_conflict`).

## Code Principles

- Prefer a pure function plus a thin imperative shell. The shell is small enough to read in one screen.
- No module-level mutable objects. Module-level constants are fine; module-level state is an Iron Law violation.
- Errors are values in decision code (`Result`-style unions), exceptions only at the boundary.
- Every action logs one line carrying the rule and threshold that justified it (C3).

## Danger Zones (never modify)

- `.tenet/project/**` — doctrine is read-only for implementation jobs.
- `.tenet/runs/**` — run artifacts; jobs write only their own deliverables.
- `packages/bridge/**` and `packages/ui/**` — placeholder packages, no source.
- Any path matching `**/saves/**` or `**/*.save` — never touched by suite or tests.

## Iron Laws

1. **No module-level mutable state.** The in-game module cache survives script restarts; state lives in the game or the ledger.
2. **No file deletion.** No `ns.rm`, no `deleteFile` handling, no unlink anywhere.
3. **No save-file writes.** The suite never writes save data outside the game.
4. **No network access.** No `fetch`, no sockets, nothing leaves the machine.
5. **No spending past a configured cap.** Every purchase path goes through one budget function.
6. **Re-derive, never assume ownership.** Every tick reads state before acting (A15).
7. **Fail loudly.** Unmocked APIs and unknown states throw or park the phase; they never default to zero.

## Project Doctrine Boundary

Normal jobs must not edit `.tenet/project/**`. Doctrine drift goes to `.tenet/runs/2026-11-20-bn1-suite/journal/` as `doctrine drift: <file>` notes with `doctrine_file`, `current_claim`, `observed_reality`, `proposed_change`.

## Definition of Done (per job)

- The job's declared deliverable exists and is exercised by at least one test that fails without it.
- `npm run typecheck` and the touched test layer pass locally in the job's own output.
- No new dependency without an exact pin and a lockfile update.
- No bare threshold literal introduced.
- A reader can trace the change to a spec criterion or a requirement id.
