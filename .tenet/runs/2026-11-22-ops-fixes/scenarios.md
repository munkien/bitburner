# Scenarios: Ops fixes

## Scenarios (Success)

1. **Edit → push → restart request.** With `--mirror <dir>` and a connected fake
   game, editing a file under `packages/suite/src` causes the rebuilt changed
   file(s) to be pushed and `/data/restart.request.json` to appear within 2 s,
   carrying the run id, file list and hash.
2. **Reconnect full push.** Disconnecting and reconnecting pushes every
   differing file once and no unchanged file; game-only files remain untouched
   and no `deleteFile` is sent.
3. **Failure is quiet.** A prepare/push failure logs once and writes no restart
   request; a subsequent successful change pushes and writes exactly one.
4. **No trade is explained.** A fixture with no viable symbol produces a
   non-empty `stocks.reason` in `/data/status.json` and exactly one
   `stocks: decision …` line for the evaluation, visible in `tail main.ts`.
5. **Trade is explained.** A rally fixture reports the entry reason and the
   status block matches the executed action count.
6. **Bad evaluation does not wedge.** A throwing stock evaluation emits
   `reason=evaluation failed: …`, sets the same status reason, and the next tick
   continues.

## Anti-Scenarios (Failure)

1. **Silent mirror.** A `--mirror` run that never watches (only pushes on
   connect) fails — that is the bug being fixed.
2. **Restart before durability.** A restart request written after a failed push,
   or written before the files are pushed, fails.
3. **Deletion.** Any `deleteFile` call, or removal of a game-only file, fails.
4. **Per-tick spam.** A `stocks: decision` line on every 1 s tick instead of once
   per stock update fails.
5. **Swallowed reason.** A no-viable evaluation that leaves `stocks.reason`
   absent, or a thrown evaluation that escapes the tick, fails.
6. **Scope creep.** Any strategy/threshold/command-channel/UI change fails.
