# Harness: Hacknet (A4) and Coding Contracts (A5)

Run-local quality contract. Derived from `spec.md` and `.tenet/project/testing.md`, following the stocks-run harness pattern (`.tenet/runs/2026-11-22-stocks/harness.md`). Where this file and project doctrine disagree, this file wins for this run and the disagreement is a doctrine-drift note.

## Formatting & Linting

- `npm run typecheck` → `tsc -b --noEmit`, zero errors.
- `npm run format:check` → Prettier clean.
- `npm run lint` → ESLint clean (no floating promises, no `console.log` in suite code, no `any` in exported signatures).
- No numeric threshold literal in `packages/suite/src/hacknet/**` or `contracts/**` outside the cited `GAME_CONSTANTS` block (spec § 5). `tests/unit/c1-suite-threshold-literals.test.ts` must be extended to scan both directories and keep passing. `tests/unit/suite-safety-static.test.ts` must keep proving no deletion, no writes outside `/data/`, no network, and must scan the new directories.

## Testing

| Command | Scope | Gate |
|---|---|---|
| `npm test` | unit + integration + sim + prop + bridge | must pass |
| `npm run test:props` | property tests, fixed seeds | must pass |
| `npm run test:sim` | BN1 sim with hacknet enabled + 24 h hash sim | must pass, < 120 s |
| `npm run test:acceptance` | existing 17 | must pass |
| `node tools/push.mjs --dry-run` | bundles incl. `contracts/worker.ts` | exit 0 |
| `npm run typecheck` / `lint` / `format:check` | — | must pass |

Rules:

- **Every test asserts an observable outcome** (calls made on the fake, money/hash values, file contents, log lines on the right channel), never merely "did not throw".
- **Channel fidelity:** assertions about `tail` output read the fake's `print` channel only. If the fake currently merges `print`/`tprint`, the first job that adds log assertions separates them (ops-fixes doctrine proposal).
- **The fake is deterministic and fail-loud.** Seeded generators only; any `ns.hacknet`/`ns.codingcontract` member not in spec § 3 throws.
- **The fake models the real gates:** `Infinity` at max levels, server-mode detection via `maxNumNodes`, hash calls returning 0/Infinity/false in node mode, `attempt` throwing on bad format, contracts self-destructing at `numTries`. A permissive fake is a defect.
- **No tautological fixture.** Contract answers come from the game's own `getAnswer` (spec § 13), never from our solvers. Hacknet fixture values come from the cited game formulas.
- **A test that would pass with the module deleted is a defect.**

## Architecture Rules

- `hacknet/observe.ts` is the only `ns.hacknet` reader; `hacknet/execute.ts` the only writer.
- `hacknet/strategy.ts` and `contracts/solvers/**` are pure: no `ns`, no clock, no module state.
- Hacknet executes after phase actions in `act.ts`, with `refreshSpendState` before it; every buy goes through `evaluateSpend` with `hacknet.reserve`.
- Hacknet is an always-on module, never a phase; the phase machine is unchanged except the additive `Decision.savingFor` field.
- `main.ts`'s import graph must not reach any `ns.codingcontract` reference. Contracts run only in `contracts/worker.ts`.
- Exact v3.0.1 API names only (spec § 3); no invented members.

## Code Principles

- Pure decision + thin imperative shell, as in the rest of the suite.
- Errors are values in decision code; exceptions only at the `ns` boundary, caught and turned into reasons.
- Every refusal/skip has a human-readable reason line naming rule and threshold.
- Follow existing naming and idioms of `stocks/` for module shape.

## Danger Zones (never modify)

- `.tenet/project/**` — doctrine is read-only for implementation jobs.
- `.tenet/runs/**` — run artifacts; jobs write only their own journal entries.
- `packages/bridge/**`, `packages/ui/**` — out of scope.
- `packages/suite/src/stocks/**` — accepted A9 work; do not change behaviour.
- `packages/suite/src/completion/**`, `progression/**` — accepted BN1 work. Exception: `planner.ts` may gain an `export` on `evaluateNextAugmentation` (no behaviour change) so `decide.ts` can compute `savingFor` (spec § 14.1).
- `**/saves/**`, `**/*.save`, `.tenet/.state/**` — never touched.

## Iron Laws

1. No module-level mutable state.
2. No file deletion (`ns.rm` never called; contracts are removed by the game).
3. No save-file writes; suite writes only `/data/*.json`.
4. No network access.
5. Hacknet never leaves money below `hacknet.reserve` and never exceeds the per-cycle cap.
6. Re-derive every tick; Hacknet has no durable state.
7. Never submit a contract answer without a fixture-proven solver; never re-attempt a contract that got a wrong answer.
8. Fail loudly on unknown state: a missing capability no-ops with a reason, never silently returns 0.

## Project Doctrine Boundary

Normal jobs must not edit `.tenet/project/**`. Doctrine drift goes to `.tenet/runs/2026-11-26-hacknet-contracts/journal/` as `doctrine drift: <file>` notes with `doctrine_file`, `current_claim`, `observed_reality`, `proposed_change`.

## Definition of Done (per job)

- The declared module/function exists and at least one test fails without it.
- New behaviour is exercised through the real path (`runOrchestrator` for hacknet, `runContractsOnce` for contracts), not a simulation-only controller.
- `typecheck`, the touched test layers, `lint` and `format:check` pass in the job's output.
- No new dependency.
- Every spend path is reserve-gated and logged.
