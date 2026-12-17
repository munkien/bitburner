# Running the suite in Bitburner (v3.0.1, BitNode 1)

This is the milestone-1 operator guide. The suite is proven against the mock
harness; the first real run is where it gets interesting, and that is expected.
For the repository overview, MIT license, feature matrix/API-coverage summary
and full gate list, start at the root [`README.md`](../README.md).

## 0. Prepare the repository (development install)

Requirements: Node.js `22.22.3` (pinned in `.nvmrc` and `package.json`) and npm.

```sh
npm install --legacy-peer-deps   # peer conflict in the pinned TS 7 toolchain, see README
npm run typecheck && npm run lint && npm test && npm run test:acceptance && npm run coverage
```

`npm run coverage` checks the G3/G4 API-coverage matrix in
[`docs/API_COVERAGE.md`](API_COVERAGE.md). Regenerate the table and the README
summary after an intentional API usage change with `npm run coverage:write`.
The upload step below needs `tools/push.mjs`, which bundles the in-game
entrypoints and copies the config.

## 1. Build the upload folder

From the repo root:

```sh
node tools/push.mjs            # writes ./game-upload
node tools/push.mjs --dry-run  # just show the manifest
```

It bundles the pushed entrypoints (`main.ts`, `orchestrator/worker.ts`,
`stocks/worker.ts`, `hacknet/worker.ts` and the other module workers), copies your
`config.json` to `data/config.json`, and this file as `RUN.md`. It refuses to build
if any runtime import is not a relative path.

## 2. Upload it

In the game: **Files** (or terminal `ls`) → **Upload** → select the contents of
`game-upload/` and upload to **home**.

You should end up with `main.ts` at the root of home, `orchestrator/worker.ts`,
the module scripts (`stocks/worker.ts`, `hacknet/worker.ts`,
`contracts/worker.ts`, `sleeves/worker.ts`, `gang/worker.ts`,
`corporation/worker.ts`, `bladeburner/worker.ts`), their module folders, and
`data/config.json`.

## 3. Run it

In the terminal:

```sh
run main.ts
```

`main.ts` is a small bootstrap (~3.7 GB derived static RAM) that starts and
supervises `orchestrator/worker.ts`. The worker reads `/data/config.json` (falls
back to built-in balanced defaults), creates `/data/ledger.json`, and then ticks
once per second. The decision stack — singularity and the module launchers —
lives in `orchestrator/worker.ts`, not in `main.ts`.

Stocks and Hacknet run in their own long-running workers, launched once by the
orchestrator when enabled and home RAM covers the script:

- `stocks/worker.ts` owns `ns.stock.*` and `/data/stocks.json` (durable stock
  state plus its status slice). It re-reads `/data/config.json` every poll
  (1 s); action sets are still gated to
  `stocks.actEveryStockUpdates × msPerStockUpdate`, and the status slice is
  written every `stocks.statusEveryTicks` worker cycles. While main is saving
  for an augmentation it holds new entries and access purchases; exits remain
  allowed.
- `hacknet/worker.ts` owns `ns.hacknet.*` and `/data/hacknet.json` (Hacknet
  status slice). It re-reads the config every 1 s evaluation and leaves one
  evaluation interval of hash production below capacity. While main is saving
  for an augmentation it pauses buys, while overflow hash selling still runs.

Both workers read the main signal (`savingFor`, `bitnodeComplete`, plus
`economyTarget` and `bladeburnerActive` for Hacknet — ignored once older than
`hacknet.signalMaxAgeMs`) from `/data/status.json`, never write that file, and
re-check live money before every spend. The orchestrator merges their status
slices into `/data/status.json` without overwriting the module files, and the
supervisor kills all module workers (including Stocks and Hacknet) on a bridge
restart.

If the bridge writes `/data/restart.request.json`, `main.ts` also kills the old
workers, launches a fresh `orchestrator/worker.ts`, and writes
`/data/restart.ack.json` without needing a separate supervisor. If `main.ts`
itself changed, restart the bootstrap manually (`kill main.ts; run main.ts`).

## 4. Watch it

- `cat /data/status.json` — phase, target, money, hacking level, next goal, warnings, plus merged `stocks` / `hacknet` slices.
- `cat /data/stocks.json` — durable stock state and latest stock status.
- `cat /data/hacknet.json` — latest Hacknet status.
- `tail orchestrator/worker.ts` — the decision log lines; `tail stocks/worker.ts` and `tail hacknet/worker.ts` for those modules (and `tail main.ts` for bootstrap/restart lines).
- `cat /data/ledger.json` — survived installs and restarts.

Stopping it: `kill main.ts` and `kill orchestrator/worker.ts` (or kill the
module workers too if you want them gone; the supervisor does this on a bridge
restart). A restart resumes from the ledger and the module state files.

## 5. Know the limits

- **RAM.** `main.ts` itself fits in a 4 GB home, but it launches
  `orchestrator/worker.ts`, which still bundles the singularity/progression
  decision stack and the module launchers. Stocks and Hacknet no longer add
  their namespace RAM to the orchestrator; their own workers need home RAM for
  one thread each (the boundary test reports 50.35 GB derived for
  `stocks/worker.ts` and 15.20 GB for `hacknet/worker.ts`). If a worker reports
  insufficient RAM, buy home RAM or wait.
- **First-run divergence is expected.** Real server values, RAM costs and API
  shapes will differ from the fixtures somewhere. When they do, the suite parks
  the phase and writes a warning to `status.json` rather than guessing.
- **Bridge and UI:** the bridge can mirror and restart workers (see `docs/bridge.md`); the real React UI is still not started. Without the bridge, rebuild `game-upload` and re-upload after changing a script. Run records are written under `/data/runs/` when the recorder is configured.

## 6. If it stops immediately

Check, in order:

1. `cat /data/status.json` — the `warnings` array names the first blocker.
2. RAM: `run main.ts` tells you the requirement.
3. `data/config.json` present and valid JSON? The suite logs a warning and uses
   defaults if it is missing or malformed.
