> **Historical note (superseded by issue #5):** the current `main.ts` handles
> `/data/restart.request.json` itself by restarting the orchestrator and module
> workers. The manual `supervisor.ts` bootstrap notes below describe the earlier
> design and are kept for historical context.

# File-Watch Sync: edit outside, live inside

Requirement from the operator, 2026-11-21: while the suite runs, editing script files on disk should push them into the game and restart the running suite with the new code — no manual upload, no manual kill/run.

Belongs to **milestone 2** (bridge + file sync). Cannot be built in milestone 1 because there is no channel from the host into the game without the Remote API connection.

## The hard constraint

**The Remote API cannot execute anything.** Its eleven methods read and write files, poll servers and save. There is no `exec`, no `kill`, no `restart`. Therefore:

- the bridge's job is **push the bytes and write a restart request**;
- the game-side **supervisor** is what actually stops and restarts the suite.

Any design that has the bridge "rebooting the script" is wrong and will not work.

## Design

### Bridge side (`packages/bridge/src/watch`)

1. Watch `packages/suite/**` (plus `config.json`) with a debounce of ~250 ms.
2. On change, compute the import closure of the entrypoint and push only changed files with `pushFile` (full closure on first connect). Never call `deleteFile` — C2.
3. After a successful push, write `/data/restart.request.json`:
   ```json
   { "requestedAt": 0, "requestedBy": "watch", "runId": "new-uuid", "files": ["main.ts", "orchestrator/loop.ts"], "hash": "sha256-of-closure" }
   ```
4. Report one line per push: file count, bytes, and the new run id. If the game is disconnected, queue the pending changes and push on reconnect (B5).

### Suite side (`packages/suite/src/supervisor.ts`)

In-game supervisor, started once and left running:

1. Reads `/data/restart.request.json` each tick (cheap `ns.read`, no RAM-heavy calls).
2. If `hash` differs from the supervisor's recorded hash, or `runId` is new: kill the running suite entrypoint (`ns.kill`), wait one tick, `ns.exec("main.ts", "home", threads)` with the new run id.
3. Write `/data/restart.ack.json` with `{runId, hash, restartedAt}` so the bridge can confirm the restart actually happened (not just that bytes were pushed).
4. A restart request that fails to produce an ack within N seconds is reported by the bridge as a failed restart, not silently retried forever.

Restart is *safe by design* here: the suite re-derives all state each tick, and the ledger lives on disk. Nothing of value is in memory.

### Supervisor bootstrap — considered and declined (2026-11-22)

The operator asked to prioritize "automatic main.ts restart inside the game
whenever the bridge requests it". The audit found the supervisor mechanism
already works and is tested; the only gap was that the operator must
`run supervisor.ts` once (and the bridge never verifies the ack).

Job `R1` (auto-spawn `supervisor.ts` from `main.ts`) was registered, then
**cancelled at the operator's direction** on 2026-11-22: the manual
`run supervisor.ts` step stays. Consequence: running only `main.ts` does *not*
restart on a bridge request; `supervisor.ts` must be started once and left
running. No code change was made for this.

Remaining known gap for milestone 2.5: the bridge writes the request but never
reads `/data/restart.ack.json`, so a failed restart is silent (acceptance
criterion 6 above is still open).

### Why a supervisor instead of self-restart

A script cannot reliably kill and restart itself mid-tick; and the running copy keeps the old code in memory even after the file is overwritten (the in-game module cache). The supervisor is a separate, tiny script whose own code rarely changes, so it survives.

## Acceptance criteria

1. Edit one file under `packages/suite/src` → within **5 s** the game's copy of that file has the new content (`getFile` equals the repo bytes).
2. The same edit causes the suite's `runId` in `/data/status.json` and `/data/restart.ack.json` to change within **10 s**, and the ledger's `lastRunId` matches.
3. Editing two files in one save (editor writes many files) produces one restart, not two (debounce + single request).
4. Disconnecting the game, editing a file, then reconnecting pushes the change and restarts once (B5 queue).
5. No `deleteFile` is ever sent. A repo file deletion must not delete the game copy; it is reported as a conflict for the operator to resolve.
6. A restart that never acks is surfaced as a failed restart with the file list, not retried silently.

## Interaction with other requirements

- **B3** (repo wins on conflict) governs content; this feature adds the restart trigger on top.
- **C2** (never delete) means an outside deletion is a *conflict*, not a sync action.
- **B4** (2 s command channel) is a different channel: commands are intent files, watch pushes are code. They must not share a filename namespace.
- **A14/A15** (runtime control, manual coexistence): restart is one more control action; it must not corrupt the ledger and must tolerate the operator having taken over.

## Now, before the bridge exists

There is no honest automatic path in milestone 1. The closest is a manual loop:

1. `node tools/push.mjs` rebuilds the upload folder.
2. Upload it in-game (overwrites the copies).
3. Run the suite's supervisor script once; it notices the new hash and restarts the child.

Step 3 works today and is worth building in F5b, so the manual loop is two steps instead of four. The automated watcher arrives with milestone 2.
