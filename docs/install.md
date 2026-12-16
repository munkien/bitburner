# Running the suite in Bitburner (v3.0.1, BitNode 1)

This is the milestone-1 operator guide. The suite is proven against the mock
harness; the first real run is where it gets interesting, and that is expected.

## 1. Build the upload folder

From the repo root:

```sh
node tools/push.mjs            # writes ./game-upload
node tools/push.mjs --dry-run  # just show the manifest
```

It copies every suite `.ts` file (v3 runs TypeScript natively), your `config.json`
to `data/config.json`, and this file as `RUN.md`. It refuses to build if any
runtime import is not a relative path.

## 2. Upload it

In the game: **Files** (or terminal `ls`) → **Upload** → select the contents of
`game-upload/` and upload to **home**.

You should end up with `main.ts` at the root of home, `orchestrator/worker.ts`
beside it, the module folders, and `data/config.json`.

## 3. Run it

In the terminal:

```sh
run main.ts
```

`main.ts` is a small bootstrap (~3.7 GB derived static RAM) that starts and
supervises `orchestrator/worker.ts`. The worker reads `/data/config.json` (falls
back to built-in balanced defaults), creates `/data/ledger.json`, and then ticks
once per second. The decision stack — singularity, stocks, hacknet and the
module launchers — lives in `orchestrator/worker.ts`, not in `main.ts`.

If the bridge writes `/data/restart.request.json`, `main.ts` also kills the old
workers, launches a fresh `orchestrator/worker.ts`, and writes
`/data/restart.ack.json` without needing a separate supervisor. If `main.ts`
itself changed, restart the bootstrap manually (`kill main.ts; run main.ts`).

## 4. Watch it

- `cat /data/status.json` — phase, target, money, hacking level, next goal, warnings.
- `tail orchestrator/worker.ts` — the decision log lines (and `tail main.ts` for bootstrap/restart lines).
- `cat /data/ledger.json` — survived installs and restarts.

Stopping it: `kill main.ts` and `kill orchestrator/worker.ts` (or kill the
module workers too if you want them gone). A restart resumes from the ledger.

## 5. Know the limits

- **RAM.** `main.ts` itself fits in a 4 GB home, but it launches
  `orchestrator/worker.ts`, which still bundles the whole decision stack. If the
  worker reports insufficient RAM, buy home RAM or wait; the worker needs one
  thread but a lot of it.
- **First-run divergence is expected.** Real server values, RAM costs and API
  shapes will differ from the fixtures somewhere. When they do, the suite parks
  the phase and writes a warning to `status.json` rather than guessing.
- **No bridge yet.** This milestone has no file sync and no UI. Changing a script
  means rebuilding `game-upload` and re-uploading. The watcher arrives in
  milestone 2.
- **No run record yet.** Run recording (F5c) is designed but not wired into this
  build; until then `status.json` is your only live view.

## 6. If it stops immediately

Check, in order:

1. `cat /data/status.json` — the `warnings` array names the first blocker.
2. RAM: `run main.ts` tells you the requirement.
3. `data/config.json` present and valid JSON? The suite logs a warning and uses
   defaults if it is missing or malformed.
