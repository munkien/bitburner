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

- **Hacking economy:** server scanning/rooting, budgeted port openers, HWGW batches spread across all rooted non-target hosts, home RAM and cloud servers.
- **Progression:** factions, reputation work and configurable donation, augmentation purchases with a minimum-install threshold, per-BitNode augmentation routing, prestige reset and durable ledger. State-dependent donation refusals retry after relevant favor/money/membership changes or the configured cooldown; permanent game-rule refusals stay disabled per BitNode.
- **BitNode campaign core:** BN1-12 multiplier profiles, live `getBitNodeMultipliers()` reads when Source-File 5 is available, per-BitNode strategy selection, campaign ledger progress and next-BitNode completion routing.
- **BN1 completion chain:** Daedalus gate, Red Pill, `w0r1d_d43m0n`, modelled through the real v3.0.1 game boundary.
- **Always-on modules:** Hacknet (goal-aware server hash spending from the main status signal: Bladeburner Rank then SP while `/data/bladeburner.json` reports a running in-division session, otherwise `Increase Maximum Money` then `Reduce Minimum Security` on the current rooted economy target; the leading entry in each branch has default `maxLevel: 1` so the second is reachable under strict priority; `Sell for Money` stays overflow-only unless explicitly listed as a cash goal; override defaults wholesale with `hacknet.hashSpend`), coding contracts (30 solvers), stocks, sleeves, gang (members, tasks, territory warfare, ascension, equipment), corporation core (division, Office/Warehouse APIs, staff, materials, investment rounds, profitable operations), and Bladeburner (division join, city policy and population/chaos/community thresholds evaluated after HP safety/recovery, Diplomacy chaos recovery, HP safety guard and Hyperbolic Regeneration Chamber recovery, action ranking by success chance, stamina recovery/resume, contracts/operations/black-ops, team size, skills, and The Blade's Simulacrum coexistence).
- **Operations:** slim `main.ts` bootstrap (3.7 GB derived static RAM) supervising `orchestrator/worker.ts` and handling bridge restart requests, orchestrator (observe → decide → act) plus dedicated workers for stocks (`/data/stocks.json`) and Hacknet (`/data/hacknet.json`), other module workers, watchdog, run recorder, bridge core, repo mirror and command-file transport. The orchestrator merges the workers' status slices into `/data/status.json`; Stocks/Hacknet re-read config each 1 s poll, gate stock actions to market updates and read `savingFor`/live money before spending, while Hacknet also reads fresh `economyTarget`/`bladeburnerActive` fields (stale beyond `hacknet.signalMaxAgeMs` ignored).
- **Repository surface:** root [`README.md`](./README.md), MIT [`LICENSE`](./LICENSE) and the generated v3.0.1 NS/Remote API coverage matrix (`docs/api-manifest.json`, `docs/API_COVERAGE.md`) with the README feature-matrix summary enforced by `npm run coverage` and a unit test; install/testing/process docs link the actual gates.
- **UI:** mock-data prototype only (`packages/ui/prototype`).

## Known gaps

- **Corporation expansion** (products, research, export, upgrades, IPO) is not implemented.
- **Campaign depth:** BN13-15 profiles, automatic application of per-BitNode module overrides, multi-node reset simulation and live campaign validation are not implemented yet.
- **Bladeburner worker RAM:** the worker's v3.0.1 static API references (city population/community/chaos reads and `switchCity` at 4 GB each plus `getPlayer`) derive to roughly 110 GB; launch planning uses live `getScriptRam` and needs enough free home RAM for one thread.
- **Orchestrator worker RAM:** singularity, progression and the module launchers moved out of `main.ts` into `orchestrator/worker.ts`; stocks and Hacknet now run in dedicated workers (`stocks/worker.ts`, `hacknet/worker.ts`), but the orchestrator still bundles the remaining decision stack and needs home RAM for its one thread.
- **Fresh BN1 without Source-File 4** parks in economy-only mode; destroying the first `w0r1d_d43m0n` is a manual step.
- **No recorded live run** yet; completion proof is the SF4 simulation.
- **Runtime module control (A14), manual coexistence beyond sleeves (A15), offline elevated scripts (A16)** are incomplete.
- **Bridge:** polling, snapshots, UI integration and bridge-side restart-ack verification are incomplete; `main.ts` now handles restart requests and worker reloads automatically.
- **UI:** real bridge-backed UI (U1–U11) is not started.

## Last verified gates (2026-12-17)

`typecheck 0` · `lint 0` · `1692 tests passed` · `acceptance 82/82 passed` · `coverage 540 entries (194 used / 346 not-applicable)` · `node tools/push.mjs --dry-run` 13 bundles / 656452 bytes
