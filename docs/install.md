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

`npm run coverage` checks the G3 API-coverage matrix in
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

It bundles the pushed entrypoints (`main.ts`, `bootstrap/supervisor.ts`,
`fresh/worker.ts`, `orchestrator/worker.ts`, `stocks/worker.ts`,
`hacknet/worker.ts`, `backdoor/worker.ts` and the other module workers), copies your `config.json` to
`data/config.json`, and this file as `RUN.md`. It refuses to build if any runtime
import is not a relative path.

## 2. Upload it

In the game: **Files** (or terminal `ls`) → **Upload** → select the contents of
`game-upload/` and upload to **home**.

You should end up with `main.ts` at the root of home, `bootstrap/supervisor.ts`,
`fresh/worker.ts`, `orchestrator/worker.ts`, the module scripts
(`stocks/worker.ts`, `hacknet/worker.ts`, `contracts/worker.ts`,
`backdoor/worker.ts`, `sleeves/worker.ts`, `gang/worker.ts`, `corporation/worker.ts`,
`bladeburner/worker.ts`), their module folders, and `data/config.json`.

## 3. Run it

In the terminal:

```sh
run main.ts
```

`main.ts` is a 4 GB-compatible spawn router (~3.85 GB derived static RAM); it
starts on the conservative 4 GB fresh-home boundary without any manual RAM
upgrade. (v3.0.1 initializes the real home computer at 8 GB; the repository's
BN1 fixture and gates use 4 GB, so 4 GB is the stricter floor.) It reads the
home RAM limit and the pushed script RAM costs, then replaces itself with
`ns.spawn`:

- **Fresh 4 GB home (Source-File 4 locked):** it spawns `fresh/worker.ts`
  (~3.60 GB derived static RAM). This economy-only worker discovers and roots
  what the installed port programs allow, farms sequentially with hack/grow/
  weaken, keeps `/data/ledger.json`, and writes `/data/status.json` in the
  `worlddaemon` phase. Without Source-File 4 every `ns.singularity` call is
  locked, so the worker never calls singularity and never claims a BitNode
  completion. It reports the honest world-daemon state: `locate` until The Red
  Pill reveals `w0r1d_d43m0n`, then `climb` to hacking 3000, `root`, and the
  manual final boundary.
- **Home large enough for the full stack:** it spawns
  `bootstrap/supervisor.ts` (~3.70 GB), which starts and supervises
  `orchestrator/worker.ts`. That worker reads `/data/config.json` (falls back to
  built-in balanced defaults), creates `/data/ledger.json`, and then ticks once
  per second. The decision stack — singularity and the module launchers — lives
  in `orchestrator/worker.ts`, not in `main.ts`. A small home on another BitNode
  or a Source-File-4-unlocked save also gets the economy-only fresh worker; its
  status warns to use manual play or a larger home for the full orchestrator.

On a fresh BN1 save without Source-File 4 the world-daemon completion is
manual, not a hidden script failure. The worker status says which manual step
is next:

1. **`locate`** — v3.0.1 does not put `w0r1d_d43m0n` on the network until The
   Red Pill is installed (`Prestige.ts`, `ServerHelpers.ts`). The Red Pill
   itself needs a Daedalus invitation (30 installed augmentations, $100b and
   hacking 2500), Daedalus faction reputation, and a manual install. In the
   game UI join factions, work for reputation, buy the augmentations including
   The Red Pill and install them manually; the singularity API that would do
   this from a script is locked. Installing augmentations triggers prestige,
   which kills the fresh worker and clears TOR and port programs: **rerun
   `run main.ts` after every install**, and make sure The Red Pill is in the
   final installed set. (See `docs/research/bn1-completion-chain.md` for the
   full BN1 gate chain.)
2. **`climb`** — after the final install, rerun `run main.ts` and let the
   fresh worker find `w0r1d_d43m0n` and farm toward the hacking 3000 floor.
   Buy home RAM upgrades and TOR/port programs manually in the game UI as
   needed (prestige clears them, so rebuy TOR/port programs after the final
   install); the worker only uses port programs already installed on home.
3. **`root`** — `w0r1d_d43m0n` needs all five port openers and hacking 3000.
   With the programs installed, the worker opens the ports and nukes it; if a
   program is missing, the status warning lists the missing opener names.
4. **manual final boundary** — once the daemon is rooted at the floor, the
   worker stops the final action and writes the explicit manual instruction in
   `/data/status.json`. Terminal `connect` only reaches an adjacent or
   backdoored server, so use `scan` from home to follow a path hop by hop
   (`scan` → `connect <next hop>` …) to `w0r1d_d43m0n`, then run `hack` or
   `backdoor` in the terminal. The suite never fabricates the completion.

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

Both status-slice workers read the main signal (`savingFor`, `bitnodeComplete`, plus
`economyTarget` and `bladeburnerActive` for Hacknet — ignored once older than
`hacknet.signalMaxAgeMs`) from `/data/status.json`, never write that file, and
re-check live money before every spend. The orchestrator merges their status
slices into `/data/status.json` without overwriting the module files.

`backdoor/worker.ts` is another long-running worker, launched by the
orchestrator when enabled and home RAM covers one thread (71.95 GB derived).
It owns `ns.singularity.connect` and `ns.singularity.installBackdoor` and
writes `/data/backdoor.json` (not merged into `/data/status.json`). Every
`backdoor.scanIntervalMs` it scans the network, plans every rooted server whose
hacking requirement is met and that is not yet backdoored, then connects from
home along the shortest adjacent path and installs the backdoor. A cycle with
no eligible targets makes no terminal or singularity calls, so it does not
steal the player's terminal in steady state. Home, purchased servers, `darkweb`
and `w0r1d_d43m0n` are excluded; the launcher requires Source-File 4/BitNode 4.
Backdooring company servers lowers their faction reputation requirement and
backdooring faction servers triggers invitations through the normal game
checks. The supervisor kills all module workers (including Stocks, Hacknet and
backdoors) on a bridge restart.

If the bridge writes `/data/restart.request.json`, `bootstrap/supervisor.ts`
kills the old workers, launches a fresh `orchestrator/worker.ts`, and writes
`/data/restart.ack.json` from its own monitor loop. If `main.ts` itself changed,
`main.ts` has already exited after spawning the supervisor, so stop the running
supervisor (and workers) and run the router again:
`kill bootstrap/supervisor.ts; kill orchestrator/worker.ts; run main.ts`. The
4 GB fresh economy worker has no supervisor process; restart it with
`kill fresh/worker.ts; run main.ts`.

## 4. Watch it

- `cat /data/status.json` — phase, target, money, hacking level, next goal, warnings, the post-execution `crime` Homicide progress/deferral block, plus merged `stocks` / `hacknet` slices. On the fresh 4 GB path the warnings name the Source-File 4 lock and the manual final action; the goal tracks `climb`/`root` and the manual world-daemon boundary.
- `data/config.json` `crime.targetKills` (default `30`) is the post-reset player kill target via `Homicide`; `crime.enabled: false` turns the objective off, and `crime.signalMaxAgeMs` bounds the status signal the Bladeburner worker reads. Faction work and reset-ending actions wait until the target is met, and an active Homicide stops once the target is reached. On a fresh Source-File-4-locked BN1, crimes remain manual because `commitCrime` is singularity-locked.
- On the full-stack path, `installAugmentations` and `destroyW0r1dD43m0n` pass `main.ts` as the reset callback, so the suite relaunches automatically after an augmentation install or BitNode completion and resumes the post-reset Homicide objective.
- `cat /data/stocks.json` — durable stock state and latest stock status.
- `cat /data/hacknet.json` — latest Hacknet status.
- `cat /data/backdoor.json` — latest backdoor scan/install cycle summary.
- `tail orchestrator/worker.ts` — the decision log lines; `tail bootstrap/supervisor.ts` for supervisor/restart lines; `tail fresh/worker.ts` for the 4 GB economy path.
- `cat /data/ledger.json` — survived installs and restarts.
- `data/config.json` `fresh.idleDelayMs` sets the idle sleep delay (ms) of the fresh 4 GB worker.

Stopping it: `kill bootstrap/supervisor.ts` and `kill orchestrator/worker.ts`
(on the fresh 4 GB path `kill fresh/worker.ts`), or kill the module workers too
if you want them gone; `main.ts` is a short-lived router and exits after
`spawn`. The supervisor does this on a bridge restart. A restart resumes from
the ledger and the module state files.

## 5. Know the limits

- **Config fallback:** the fresh worker reads `fresh.idleDelayMs` from `/data/config.json`; if it is missing or invalid the worker prints a warning and uses the documented default 1000 ms.
- **RAM.** `main.ts` (3.85 GB derived) and `fresh/worker.ts` (3.60 GB derived)
  both fit the conservative 4 GB fresh-home boundary and `main.ts` spawns the
  fresh worker by replacing itself, so no other script is resident at the same
  time. `bootstrap/supervisor.ts` (3.70 GB derived) is only spawned when home
  RAM can also hold `orchestrator/worker.ts`. Without Source-File 4 the
  orchestrator worker pays the locked singularity RAM multiplier (derived
  1514.75 GB, capped at the game's 1024 GB per-thread cap), so a fresh locked
  save stays on the economy-only fresh worker. Stocks, Hacknet and automated
  backdoors run in their own workers and need home RAM for one thread each (the
  boundary test reports 50.35 GB derived for `stocks/worker.ts`, 15.20 GB for
  `hacknet/worker.ts`, and 71.95 GB for `backdoor/worker.ts` from its pinned
  singularity connect/installBackdoor references). If a worker reports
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
