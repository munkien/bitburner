# Harness: Stock Market (Milestone 2 / A9)

Run-local quality contract. Derived from `spec.md` § 4–§ 11 and
`.tenet/project/testing.md`, with the stock-specific risks named below. Where this
file and project doctrine disagree, this file wins for this run and the
disagreement is a doctrine-drift note.

## Formatting & Linting

- `npm run typecheck` → `tsc -b --noEmit`, zero errors.
- `npm run format:check` → Prettier clean.
- `npm run lint` → ESLint clean (no floating promises, no `console.log` in suite
  code, no `any` in exported signatures).
- No numeric market threshold in `packages/suite/src/stocks/**`; values come from
  the validated config or `testing/data/numbers.json`. The C1 scanner
  (`tests/unit/c1-suite-threshold-literals.test.ts`) must keep passing and must
  cover the new module; `tests/unit/suite-safety-static.test.ts` separately keeps
  proving no deletion, no out-of-`/data` writes, and no network in suite sources.

## Testing

| Command | Scope | Gate |
|---|---|---|
| `npm test` | unit + integration + sim + prop + bridge | must pass |
| `npm run test:props` | property tests, fixed seeds | must pass |
| `npm run test:sim` | BN1 simulation (stocks enabled) | must pass, < 120 s |
| `npm run test:acceptance` | the six stock fixtures | must pass |
| `npm run typecheck` / `lint` / `format:check` | — | must pass |

Rules:

- **Every test asserts an observable outcome** (shares bought/sold, P&L, ledger
  field, log line, refusal reason), never merely "did not throw".
- **The fake market is deterministic.** Every fixture is a documented series or a
  seeded generator with a fixed seed list; no `Math.random()` in tests or in the
  fake's decision points.
- **No tautological fixture.** A fixture must encode a market scenario (rally,
  crash, flat, thin liquidity, short refusal), not the implementation's expected
  output. Anti-scenario 6 applies.
- **The fake models the real gates.** TIX access, 4S forecast access, SF8 L2
  shorts and SF8 L3 order book refusals, commission, `getMaxShares`, and the
  documented order lifecycle. A permissive fake that never refuses a capability is
  a defect.
- **A test that would pass with the strategy module deleted is a defect.**

## Architecture Rules

- `stocks/observe.ts` is the only place that reads `ns.stock.*`.
- `stocks/execute.ts` is the only place that writes `ns.stock.*`.
- `stocks/strategy.ts` and `stocks/tuning.ts` are pure: same input → same output,
  no `ns`, no clock, no module state.
- Every order goes through `evaluateSpend` and logs `.symbol/side/shares/price/
  edge/cap/reserve` before or at execution (C3).
- Ledger writes precede irreversible orders; the ledger is the only durable state.
- The phase machine is untouched: stocks are an always-on module, never a phase.
- Market cadence is honoured: at most one action set per stock update
  (`actEveryStockUpdates`), not per 1 s tick.

## Code Principles

- Pure decision + thin imperative shell, as in the rest of the suite.
- Errors are values in decision code; exceptions only at the `ns` boundary.
- One-probe fallbacks are explicit state transitions, not retry loops.
- Every refusal has a reason string a human can read.

## Danger Zones (never modify)

- `.tenet/project/**` — doctrine is read-only for implementation jobs.
- `.tenet/runs/**` — run artifacts; jobs write only their own deliverables.
- `packages/bridge/**` and `packages/ui/**` — out of scope for this run.
- `**/saves/**`, `**/*.save` — never touched.
- `packages/suite/src/completion/**` and `progression/**` — accepted BN1 work; do
  not change behaviour to make a stock test pass.

## Iron Laws

1. No module-level mutable state.
2. No file deletion.
3. No save-file writes.
4. No network access.
5. No spending past a configured cap; the shared reserve binds every order and
   every access purchase.
6. Re-derive every tick; never assume positions from memory.
7. Fail loudly on unknown state; a missing capability parks or no-ops with a
   reason, never silently returns 0.
8. No hardcoded outcome: the market decides, the module observes.

## Project Doctrine Boundary

Normal jobs must not edit `.tenet/project/**`. Doctrine drift goes to
`.tenet/runs/2026-11-22-stocks/journal/` as `doctrine drift: <file>` notes with
`doctrine_file`, `current_claim`, `observed_reality`, `proposed_change`.

## Definition of Done (per job)

- The declared module/function exists and at least one test fails without it.
- The new behaviour is exercised through the real orchestrator path, not a
  simulation-only controller.
- `typecheck`, the touched test layers, `lint` and `format:check` pass locally in
  the job's output.
- No new dependency without an exact pin and a lockfile update.
- Every order path is budget-gated and logged.
