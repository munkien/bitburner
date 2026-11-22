# Interview: Ops fixes — bridge watcher + stocks observability

Date: 2026-11-22
Mode: Quick
Rounds: 1

## Mode Selection

- Prompt shown: "Confirm the run shape for the two fixes. Recommended: Quick mode — both are small, well-scoped corrections with known acceptance. Scope: (1) bridge `--mirror` actually watches and writes restart requests; (2) stocks decision reason is visible in `/data/status.json` and one log line per evaluation." Options: Quick / Standard / Adjust.
- User response: Quick mode, this scope
- Selected mode: quick
- Selection basis: explicit_user_choice

## Clarity Score

- Round 1: Goal 0.85, Constraints 0.70, Success 0.75 -> 0.775 (below gate). Gaps: debounce/failure/verification/schema/watcher-scope unspecified.
- Round 2 (final): Goal 0.85, Constraints 0.80, Success 0.85 -> **0.835 / 0.8 required. PASSED.**
- Residual (non-blocking, resolved in the spec): hash/runId derivation, stock cadence bound (6 s), partial-push atomicity, and the supervisor-ack gap (documented out of scope).

## Round 1

### Questions Asked

1. **Scope and acceptance for the two fixes.**
   > "Quick mode, this scope (Recommended)" — (1) the bridge's `--mirror` must actually watch the suite sources and write `/data/restart.request.json` after each push, matching `docs/bridge.md`; (2) the stocks decision reason must appear in the `/data/status.json` `stocks` block and be printed once per stock evaluation so "why no trade" is visible in-game.

2. **Model tier.**
   > "frontier (Recommended)" — fewer, goal-oriented jobs.

### Decisions Made

- Fix 1 (bridge): when `--mirror <dir>` is passed, the bridge must rebuild the upload tree, push all differing files on connect, watch the suite sources, push changes (debounced), and write `/data/restart.request.json` with `{requestedAt, requestedBy, runId, files, hash}` after every successful push. No `deleteFile` ever. The in-game supervisor remains the restart mechanism.
- Fix 2 (stocks): add `stocks.reason?: string` to the status summary, sourced from `StockDecision.reason`; print one `stocks: decision …` line per stock evaluation (once per stock update, not per 1 s tick) containing access, action count, and reason. No new UI, no new config keys.
- Out of scope: command channel work, UI, new strategy behaviour, changing thresholds, bridge protocol changes.

### Remaining Ambiguities

- None blocking. The bridge watcher will watch `packages/suite/src` plus the root `config.json` and rebuild via `tools/push.mjs` before each sync (the existing `mirror-runner` design).

## Round 2

Clarified the acceptance gaps the validator named (no scope change; the user
already approved the two items).

### Questions Asked

1. **Concrete watcher semantics, failure behaviour and verification.**
   > Approved from the existing `mirror-runner` design: debounce **250 ms**;
   > watch `packages/suite/src` **recursively** plus the root `config.json`
   > (non-recursive file); rebuild with `node tools/push.mjs --out <dir>` before
   > every sync. On connect: full push of differing files. On change: rebuild,
   > push only changed files, then write `/data/restart.request.json`
   > `{requestedAt, requestedBy:"watch", runId, files, hash}`. A failed push
   > writes **no** restart request, logs the error, and the next change/retry
   > re-attempts. A missing mirror dir or watcher error logs once and stops
   > watching (the server connection stays up). Success metric: a saved source
   > change produces the pushed file(s) and a restart request within **2 s**.
   > Never call `deleteFile`; game-only files stay untouched.

2. **Exact stock observability schema and failure line.**
   > Status gains `stocks.reason?: string` (the `StockDecision.reason`).
   > One log line per stock evaluation (once per stock update, not per 1 s tick):
   > `stocks: decision access=<tier> actions=<n> reason=<text>` — `reason` may
   > be empty. If evaluation throws, emit
   > `stocks: decision access=<tier> actions=0 reason=evaluation failed: <msg>`
   > and put the same text in `stocks.reason`; the tick must not crash.

3. **Verification commands.**
   > `npm run typecheck`; `npm test` (includes the bridge project and the fake
   > game client); `npm run test:props`; `npm run test:sim`;
   > `npm run test:acceptance`; `npm run lint`; `npm run format:check`.
   > Bridge acceptance is a fake-client integration test: connect, edit a
   > temp source file, assert the push and `/data/restart.request.json` within
   > the 2 s bound, assert no `deleteFile`. Stocks acceptance: a no-viable
   > fixture yields a status reason and one log line; a rally yields an entry
   > plus its reason; a throwing evaluation yields the failure line and does
   > not crash.

4. **Security and resources.**
   > The restart request lives in the game's `/data`; only the bridge writes it
   > and the in-game supervisor validates `runId`/`hash` before restarting.
   > No new permissions, no network surface beyond the existing loopback
   > WebSocket. Resource target: no polling faster than 250 ms; rebuild is the
   > existing `push.mjs` (~1 s).

### Decisions Made

- All of the above are the acceptance contract for the two jobs.

### Remaining Ambiguities

- None.

## Model Tier Decision

- Prompt shown: "Which model tier will execute the two jobs? frontier = fewer, larger goal-oriented jobs; local = more, smaller jobs with explicit per-job acceptance criteria."
- User response: frontier
- Selected model_tier: frontier
- Selection basis: explicit_user_choice

## Summary

Two small operational fixes with exact acceptance: make the bridge's `--mirror` mode actually sync (push on connect, debounced watch, restart request after each push), and make the stocks module explain itself (decision reason in the status block plus one log line per market evaluation). Quick mode, two dev jobs + a final report-only verification.
