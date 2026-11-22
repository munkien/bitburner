---
delivery_mode: autonomous
---

# Spec: Ops fixes — bridge watcher + stocks observability

Run: `.tenet/runs/2026-11-22-ops-fixes/`
Mode: Quick · Model tier: frontier · Delivery: autonomous
Interview: `interview.md` (clarity 0.835, passed)

## 1. Purpose

Two small operational corrections:

1. **Bridge:** `npm run bridge -- --mirror <dir>` must actually sync — full push on
   connect, a debounced watcher that rebuilds and pushes changed files, and a
   `/data/restart.request.json` write after every successful push. Today the flag
   only performs a one-shot push on connect and never writes a restart request, so
   the in-game suite keeps running old code.
2. **Stocks:** the decision reason must be visible. `/data/status.json` gains
   `stocks.reason`, and one log line is printed per stock evaluation, so "why no
   trade" is answerable in-game without guesswork.

## 2. Tech Stack

Unchanged: Node 22.22.3, TypeScript 7.0.2, Vitest 5.1.1, existing `ws` client,
existing `tools/push.mjs`. No new dependency.

## 3. Interfaces

### 3.1 Bridge `--mirror` mode (`packages/bridge/src/index.ts`)

When `--mirror <dir>` is given:

- **On connect:** run `node tools/push.mjs --out <dir>` (prepare), then push every
  file whose content differs from the game's `getAllFiles` tree. Never call
  `deleteFile`; game-only files are reported and left untouched.
- **Watch:** `packages/suite/src` recursively plus the root `config.json`
  (non-recursive). Debounce **250 ms**. On a change: prepare (rebuild), diff
  against the last pushed tree, push added/changed files.
- **Restart request:** after a successful push, write
  `/data/restart.request.json` via `pushFile` with
  `{ requestedAt, requestedBy: "watch", runId, files, hash }`, where `runId` is
  `createRunId(Date.now())` and `hash` is the existing `treeHash` (sha256 over the
  sorted pushed file set). This is the contract the in-game supervisor already
  consumes.
- **Failure:** a failed prepare/push logs the error and writes **no** restart
  request; the next change or reconnect retries. A missing mirror directory logs
  once and stops watching (the server keeps running). Edits arriving during a
  rebuild coalesce into the next debounce window; no overlapping syncs.
- **Out of scope:** reading `/data/restart.ack.json` (documented gap), the command
  channel, and any retry/backoff beyond the next change.
- **Success metric:** a saved change under `packages/suite/src` yields the pushed
  file(s) and a restart request within **2 s** on the fake-client test.

### 3.2 Stocks observability

- `StocksStatus` gains `reason?: string`, populated from `StockDecision.reason`.
- One log line per stock evaluation (once per stock update, not per 1 s tick):
  `stocks: decision access=<tier> actions=<n> reason=<text>` where `<text>` may be
  empty. It is emitted through the existing `ns.print` path so it appears in
  `tail main.ts`.
- If evaluation throws, emit
  `stocks: decision access=<tier> actions=0 reason=evaluation failed: <message>`,
  set the same text as `stocks.reason`, and keep the tick alive.
- The status reflects the latest decision within one stock update (≤ 6 s).
- No new config keys, no strategy changes.

### 3.3 Resolved details (pinned before decomposition)

- **Connect pushes restart too.** A successful full push on connect writes one
  restart request, exactly like a watch push. Every successful sync = exactly one
  request.
- **Restart payload.** `files` = the added/changed files pushed by that sync;
  `hash` = the existing `treeHash(<current upload tree>)` value (16 hex chars),
  asserted against the helper's output, never a literal. `runId` =
  `createRunId(Date.now())`.
- **Test seam.** Export a `runBridge(options)` (or equivalent) from `index.ts`
  that `main()` calls; it accepts `mirrorDir`, `watchDir`, an injected `prepare`,
  and the target game server. `createMirror` is tested directly with a temp dir +
  fake client; a smoke test spawns the CLI with `--mirror <temp>` and asserts the
  "watching" log line appears.
- **`--server` is honored** by the mirror path (pass it into `createMirror`
  instead of hardcoding `"home"`).
- **Stocks reason persistence.** The loop keeps the latest `StockDecision.reason`
  in loop-local state and writes it into every status tick (absent before the
  first evaluation). `actions=<n>` is the planned decision action count. The line
  is emitted in the loop immediately after the stocks decision, once per stock
  update.
- **Evaluation failure.** `withStocks` (the decide wrapper) catches a throw,
  synthesizes `{actions: [], halt: "none", reason: "evaluation failed: <message>"}`,
  the loop logs the failure line and sets the same status reason;
  `access = observation.stocks?.access ?? "none"`. The tick must not crash.
- **No-viable fixture** = existing `flat` fixture.

## 4. Success Criteria

1. Existing gates stay green (`typecheck`, `npm test`, `test:props`, `test:sim`,
   `test:acceptance`, `lint`, `format`).
2. Bridge fake-client integration: connect → edit a source file → the changed
   files are pushed and `/data/restart.request.json` exists within 2 s; a second
   connect pushes a full differing set; no `deleteFile` is ever sent; a failed
   push writes no restart request.
3. Bridge CLI: `--mirror` starts the watcher (observable in the log/test hook);
   starting without `--mirror` keeps today's server-only behaviour.
4. Stocks: a no-viable fixture reports a non-empty `stocks.reason` and exactly one
   decision log line per evaluation; a rally reports the entry reason; a throwing
   evaluation reports the failure line and does not crash the tick.
5. BN1 and stocks acceptance suites are unchanged and green.

## 5. Out of Scope

- Ack verification, the command channel, UI, strategy/threshold changes.
- Any new dependency, network surface, or file deletion.
- Visual artifacts (no UI): `phases/03-visuals.md` is skipped and recorded.
