# Automated upload (bridge, milestone 2 starter)

Edit a file on disk → it is pushed into the game → the suite restarts with the new
code. No manual upload, no manual `kill`.

## How it works (and the one constraint that matters)

The Remote API has **no exec**. The bridge can read and write files only. So the
restart is split:

1. **Bridge** (`packages/bridge`) listens on `ws://127.0.0.1:12525`, pushes the
   suite tree, watches `packages/suite/src` for changes, and after a push writes
   `/data/restart.request.json` containing a hash and a run id.
2. **Supervisor** (`packages/suite/src/supervisor.ts`, running in-game) polls that
   file, and when the hash changes it kills `main.ts` and re-execs it, then writes
   `/data/restart.ack.json`.

That is why `status.json` can say "restarted" with proof rather than a hope.

## Setup

```sh
npm install
npm run bridge            # or: npm run bridge -- --port 12525
```

In Bitburner: **Options → Remote API**

| Setting              | Value                      |
| -------------------- | -------------------------- |
| hostname             | `127.0.0.1`                |
| port                 | `12525`                    |
| auto-reconnect delay | `2` (0 disables reconnect) |

On first connect the bridge pushes every file once (manifest printed). After that,
only changed files are pushed.

## Where the files go

- Suite sources → `/` on **home** (`/main.ts`, `/orchestrator/loop.ts`, …)
- `config.json` → `/data/config.json`

`testing/` and `simulation/` are excluded: they import `ws` and node built-ins the
in-game loader cannot resolve. The bridge refuses to build a tree containing a
path the game would reject.

## Run it in-game

With the bridge running, upload `supervisor.ts` + `main.ts` once by hand, then:

```sh
run supervisor.ts
```

From then on the supervisor owns the lifecycle: edit locally, save, and within a
second or two the new code is pushed and the suite restarts.

## Known limits

- **The bridge must be running before the game connects.** The game will not
  retry forever if the port is closed; it retries after the configured delay.
- **Deletions are never synced.** Removing a file locally reports a conflict and
  leaves the game copy alone (C2 forbids deleting game files).
- **Config changes restart the suite too.** `config.json` is part of the pushed
  tree, which is what makes hot config edits work.
- **No reconnect queue yet.** If the game disconnects mid-push, the next connect
  performs a full push; there is no partial-resume bookkeeping.
- **Not the UI.** This is transport. The control room is milestone 3.
