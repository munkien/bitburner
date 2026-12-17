# STATUS

Live snapshot of the Bitburner build. Last verified: 2026-12-17.

## Where the truth lives

| Question | Look at |
| --- | --- |
| Product requirements | `docs/product.md` |
| Architecture and testing rules | `docs/architecture.md`, `docs/testing.md` |
| Next priorities | `docs/ROADMAP.md` |
| Platform/API research | `docs/research/` |
| Historical run specs | `docs/specs/` |
| Development roles and handoffs | `docs/process.md` |
| Install and operation | `docs/install.md` |
| Code history | `git log --oneline` |
| Gates | `npm run typecheck && npm test && npm run test:acceptance` |

## What works today

- **Hacking economy:** server scanning/rooting, budgeted port openers, HWGW batches spread across every rooted host (including the current target when it has free RAM), plus home RAM upgrades and cloud servers (cloud purchases run in every non-reset phase up to the game's `ns.cloud.getServerLimit()`, bounded by `spending.cloudServers.cap`, and reuse free `pserv-N` hostnames after deletions).
- **Progression:** factions, reputation work and configurable donation, augmentation purchases with a minimum-install threshold, per-BitNode augmentation routing, prestige reset and durable ledger. State-dependent donation refusals retry after relevant favor/money/membership changes or the configured cooldown; permanent game-rule refusals stay disabled per BitNode. After every prestige/augmentation install reset (and therefore every new BitNode cycle), the player commits `Homicide` until `crime.targetKills` (default 30) kills; faction work and reset-ending install/world-daemon actions are withheld while the target is unmet, economic actions continue, and an active Homicide is stopped once the target is met or `crime.enabled` is false. Bladeburner defers its actions only when The Blade's Simulacrum is not installed. The orchestrator writes the post-execution `crime` progress/deferral signal in `/data/status.json` for the Bladeburner worker (`crime.signalMaxAgeMs` staleness bound) and warns when the player kill counter is unreadable. `installAugmentations` and `destroyW0r1dD43m0n` pass `main.ts` as the reset callback so the suite restarts after the reset.
- **BitNode campaign core:** BN1-15 multiplier profiles, live `getBitNodeMultipliers()` reads when Source-File 5 is available, per-BitNode strategy selection, campaign ledger progress and next-BitNode completion routing.
- **BN1 completion chain:** Daedalus gate, Red Pill, `w0r1d_d43m0n`, modelled through the real v3.0.1 game boundary.
- **Always-on modules:** Hacknet (goal-aware server hash spending from the main status signal: Bladeburner Rank then SP while `/data/bladeburner.json` reports a running in-division session, otherwise `Increase Maximum Money` then `Reduce Minimum Security` on the current rooted economy target; the leading entry in each branch has default `maxLevel: 1` so the second is reachable under strict priority; `Sell for Money` stays overflow-only unless explicitly listed as a cash goal; override defaults wholesale with `hacknet.hashSpend`), coding contracts (30 solvers), automated backdoor installation (`backdoor/worker.ts` connects from home along the shortest scanned path and installs backdoors on every eligible rooted server, excluding home/purchased/`darkweb`/`w0r1d_d43m0n`, with Source-File 4 gating and `/data/backdoor.json` status), stocks, sleeves, gang (members, tasks, territory warfare, ascension, equipment), corporation core (division, Office/Warehouse APIs, staff, materials, investment rounds, profitable operations), and Bladeburner (division join, city policy and population/chaos/community thresholds evaluated after HP safety/recovery, Diplomacy chaos recovery, HP safety guard and Hyperbolic Regeneration Chamber recovery, action ranking by success chance, stamina recovery/resume, contracts/operations/black-ops, team size, skills, and The Blade's Simulacrum coexistence).
- **Fresh BN1 bootstrap:** 4 GB-compatible spawn router `main.ts` (3.85 GB derived static RAM) picks `fresh/worker.ts` (3.60 GB, economy-only, sequential root/farm, no singularity references) on a Source-File-4-locked fresh home, or spawns `bootstrap/supervisor.ts` (3.70 GB) when home RAM holds both supervisor and `orchestrator/worker.ts`. The fresh path writes `phase: "worlddaemon"` with honest warnings and a `locate`/`climb`/`root`/manual-final-action goal (`w0r1d_d43m0n` is hidden until The Red Pill is installed); it never claims a completion the locked game refuses. The install e2e deploys the real `tools/push.mjs` upload into the fake 4 GB home and charges the derived static RAM boundary. v3.0.1 initializes the real home at 8 GB, so the 4 GB fixture is a conservative floor.
- **Operations:** slim `main.ts` router, `bootstrap/supervisor.ts` supervising `orchestrator/worker.ts` and handling bridge restart requests, orchestrator (observe → decide → act) plus dedicated workers for stocks (`/data/stocks.json`) and Hacknet (`/data/hacknet.json`), other module workers, watchdog, run recorder, bridge core, repo mirror and command-file transport. The orchestrator merges the workers' status slices into `/data/status.json`; Stocks/Hacknet re-read config each 1 s poll, gate stock actions to market updates and read `savingFor`/live money before spending, while Hacknet also reads fresh `economyTarget`/`bladeburnerActive` fields (stale beyond `hacknet.signalMaxAgeMs` ignored).
- **Repository surface:** root [`README.md`](./README.md), MIT [`LICENSE`](./LICENSE) and the generated v3.0.1 NS/Remote API coverage matrix (`docs/api-manifest.json`, `docs/API_COVERAGE.md`) with the README feature-matrix summary enforced by `npm run coverage` and a unit test; install/testing/process docs link the actual gates.
- **UI:** mock-data prototype only (`packages/ui/prototype`).

## Known gaps

- **Corporation expansion** (products, research, export, upgrades, IPO) is not implemented.
- **Campaign depth:** automatic application of per-BitNode module overrides, multi-node reset simulation and live campaign validation are not implemented yet; BN13-15 theme mechanics (Stanek's Gift, IPvGO, darknet) have no suite modules yet.
- **Bladeburner worker RAM:** the worker's v3.0.1 static API references (city population/community/chaos reads and `switchCity` at 4 GB each plus `getPlayer`) derive to roughly 110 GB; launch planning uses live `getScriptRam` and needs enough free home RAM for one thread.
- **Orchestrator worker RAM:** singularity, progression and the module launchers moved out of `main.ts` into `orchestrator/worker.ts`; stocks and Hacknet now run in dedicated workers (`stocks/worker.ts`, `hacknet/worker.ts`), but the orchestrator still bundles the remaining decision stack and needs home RAM for its one thread (1024 GB capped without Source-File 4, so a fresh locked BN1 stays on `fresh/worker.ts`).
- **Fresh BN1 without Source-File 4:** the 4 GB economy-only worker reaches the first world-daemon state and reports `locate`/`climb`/`root`/manual instruction, but singularity actions (factions, Homicide crime, augmentations including The Red Pill, home RAM upgrades, TOR/programs) and the final `w0r1d_d43m0n` hack/backdoor remain manual in the game UI/terminal; augment install prestige clears TOR/programs and kills the worker, so rerun `run main.ts` afterwards.
- **No recorded live run** yet; completion proof is the SF4 simulation.
- **Fake crime model:** the fake NS treats every crime attempt as successful and does not model Homicide success chance, karma or HP; tests verify the kill-count target, reset handling and action coordination, not live kill timing.
- **Runtime module control (A14), manual coexistence beyond sleeves (A15), offline elevated scripts (A16)** are incomplete.
- **Bridge:** polling, snapshots, UI integration and bridge-side restart-ack verification are incomplete; `bootstrap/supervisor.ts` handles restart requests and worker reloads automatically when the home holds the full stack.
- **UI:** real bridge-backed UI (U1–U11) is not started.

## Last verified gates (2026-12-17)

`typecheck 0` · `lint 0` · `1768 tests passed` · `acceptance 84/84 passed` · `coverage 540 entries (206 used / 334 not-applicable)` · `node tools/push.mjs` 16 bundles / 717424 bytes
