# Harness: Ops fixes

Run-local quality contract. Derived from `spec.md` and `.tenet/project/testing.md`.
Quick mode: compact, but the gates are the same.

## Gates

- `npm run typecheck` — zero errors.
- `npm test` — unit + integration + sim + prop + bridge.
- `npm run test:props`, `npm run test:sim`, `npm run test:acceptance` — unchanged
  and green.
- `npm run lint`, `npm run format:check` — clean.
- No new dependency without an exact pin and lockfile update.

## Bridge rules

- The fake game client (`packages/bridge/tests/fakeGameClient.ts`) is the only
  transport in tests; no real port binding in unit tests.
- Assert the restart request's exact shape and that it is written only after a
  successful push.
- Assert `deleteFile` is never called and game-only files are untouched.
- The watcher must be stoppable; tests must not leave timers or watchers running.
- Use a temp directory for the mirror; never the repo's `game-upload/` in tests.

## Stocks rules

- A decision log line is emitted once per stock evaluation, not per 1 s tick.
- `stocks.reason` is the decision's reason; it is absent (not empty-string) when
  the evaluation produced no reason.
- A thrown evaluation is converted to the failure line and never escapes the
  tick.
- No threshold literals in module code (C1 scanner stays green).

## Iron Laws

No module-level mutable state; no deletion; no save writes; no network beyond the
existing loopback bridge; no spending changes; `.tenet/project/**` is read-only.
