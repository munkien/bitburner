# STATUS

Live snapshot of the Bitburner build. Updated at each milestone.

Branch: `tenet/2026-11-22-stocks` · Last updated: 2026-11-22

## Where the truth lives

| Question                             | Look at                                                    |
| ------------------------------------ | ---------------------------------------------------------- |
| Milestone plan and sequencing        | `.tenet/runs/2026-11-20-bn1-suite/roadmap.md`              |
| What this run promises               | `.../spec.md` (scope, success criteria, out-of-scope)      |
| How the jobs are split               | `.../decomposition.md`                                     |
| Why a decision was made              | `.../journal/` (one file per eval round and incident)      |
| Proposed doctrine changes            | `.../doctrine-proposals.md` (3 proposals, not yet applied) |
| Platform findings (v3 API, protocol) | `.../research/`                                            |
| Tenet's own view                     | `.tenet/status/status.md`, `.tenet/status/job-queue.md`    |
| Code history                         | `git log --oneline`                                        |
| Gates                                | `npm run typecheck && npm test && npm run test:acceptance` |

## Milestones

| #   | Milestone                                                     | State                                                                                                    |
| --- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1   | BN1 headless suite (economy, aug routing, completion)         | **Complete (headless)** — 440 tests, two-fixture acceptance; first BN1 needs SF4 to finish headless      |
| 2   | **Stock market (A9)** — next focus                            | Not started; scope and API list in the roadmap                                                           |
| 2.5 | Bridge + file sync                                            | **Merged on this branch** — server, mirror, watcher, command channel, in-game supervisor; manual restart |
| 3   | React UI                                                      | **Prototype merged** (`packages/ui/prototype`, standalone, 30 tests); real UI not started                |
| 4+  | Hacknet, contracts, gang, corps, sleeves, Bladeburner, BN2–12 | Not started                                                                                              |

## What works today

- Repo skeleton, config schema with three presets, 440 unit/integration/simulation/bridge tests.
- Harness: fake `NS` that throws on unmocked calls, BN1 `fresh` + `sf4` fixtures pinned to v3.0.1 source, deterministic clock, fake Remote API server (all eleven methods).
- Orchestrator: observe → decide → act, phase machine (money → rep → augments → redpill → worlddaemon), ledger with corruption quarantine, watchdog with crash budget, run recorder + `tools/ingest-run.mjs`.
- Economy: target scoring by potential, HWGW thread sizing with correct finish order, rooting, budgeted purchases.
- Progression: faction membership lifecycle (join → work → purchase), augmentation planning, ledger-first install, prestige resets (membership/roots/Tor/programs) with home RAM preserved.
- Completion: Daedalus gate, Red Pill, world-daemon path, `singularity.destroyW0r1dD43m0n` with real game-boundary modelling.
- Two-fixture acceptance: fresh BN1 parks with a singularity-locked reason; SF4 run reaches completion (25,261 ticks, hacking 3007, 31 augs, ledger complete).
- In-game packaging: esbuild bundles, `game-upload/`, install guide, static source-safety scanner.
- Bridge (milestone 2.5): WebSocket server, protocol/save decode, repo mirror (repo wins, no deletes), file watcher, command channel, fake game client, restart handshake + in-game supervisor.
- UI prototype: ten design components on mock BN1 data (Vite + React, standalone).

## Known gaps

| Gap                                                                                                                | Impact                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SF4 lock** — fresh BN1 has no singularity: no faction rep, no aug purchases, no Red Pill, no BitNode destruction | A first BN1 runs economy-only and parks. Destroying the first `w0r1d_d43m0n` is a manual terminal action; every later BN completes headless.       |
| Bridge restart is manual                                                                                           | Run `supervisor.ts` once; `main.ts` does not auto-start it (declined 2026-11-22). Running only `main.ts` means pushes do not restart the suite.    |
| Bridge never reads `/data/restart.ack.json`                                                                        | A restart that never happens is silent (design acceptance criterion 6).                                                                            |
| Real in-game run not yet recorded                                                                                  | The recorder exists; completion proof so far is the SF4 simulation, not a recorded live run.                                                       |
| Doctrine backlog (14 items)                                                                                        | Not applied; `.tenet/runs/2026-11-18-doctrine-review/backlog.md`. Three new proposals in `.tenet/runs/2026-11-20-bn1-suite/doctrine-proposals.md`. |
| UI prototype is mock-only                                                                                          | No bridge client, no routing, no live data; milestone 3 work.                                                                                      |

## Last verified gates (2026-11-22, after merging bridge + UI)

`typecheck 0` · `753 tests` · `acceptance 17/17` (twice) · `props 11` (200 seeds) · `sim 15` · `lint 0` · `format 0` · UI prototype `typecheck 0`, `30 tests`, `build ok`.
