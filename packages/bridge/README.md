# Bridge (milestone 2.5)

The Remote API bridge is **built** and present in `packages/bridge/src`. It was
moved up from milestone 3 on 2026-11-21 (commit `6e45337`) so the operator can
push local edits into a running game without uploading files by hand. The
operator-facing guide is [`docs/bridge.md`](../../docs/bridge.md).

This package is **not** part of the BitNode-1 acceptance scope. BN1 jobs must
not add to it; its presence must not break any BN1 gate.

## What it does

- Listens on loopback (`ws://127.0.0.1:12525` by default) for the game's Remote
  API connection.
- Bundles `packages/suite/src` with the shared `tools/push.mjs` builder, pushes
  the import closure into the game's home server, then watches for edits and
  pushes only what changed.
- After a push it writes `/data/restart.request.json`; the in-game supervisor
  (`packages/suite/src/supervisor.ts`) reads that file, kills `main.ts`, execs
  it again, and writes `/data/restart.ack.json`.

The Remote API has no `exec`, which is why the restart is split between the
bridge (files) and the supervisor (the actual restart).

## Run it

```sh
npm install
npm run bridge            # or: npm run bridge -- --port 12525
```

In Bitburner: **Options → Remote API**, hostname `127.0.0.1`, port `12525`,
auto-reconnect delay `2`.

Upload `supervisor.ts` + `main.ts` once by hand, then run the supervisor once in
the game:

```sh
run supervisor.ts
```

From then on the supervisor owns the lifecycle: edit locally, save, and within a
second or two the bridge pushes the new code and the supervisor restarts
`main.ts`. There is no automatic `main.ts` restart controlled by the bridge
alone; the manually started supervisor is required.

## Limits

- The bridge binds loopback only; nothing leaves the machine.
- Deletions are never synced: removing a file locally reports a conflict and
  leaves the game copy alone (the suite never deletes game files).
- `testing/` and `simulation/` are excluded from the pushed tree because they
  import Node/`ws` modules the in-game loader cannot resolve.
- There is no UI here; this is transport. See `docs/bridge.md` for the full
  workflow and known limits.
