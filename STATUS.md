# STATUS

Live snapshot of the Bitburner build. Updated at each milestone.

Branch: `tenet/2026-11-20-bn1-suite` · Last updated: 2026-11-21

## Where the truth lives

| Question                             | Look at                                                    |
| ------------------------------------ | ---------------------------------------------------------- |
| Milestone plan and sequencing        | `.tenet/runs/2026-11-20-bn1-suite/roadmap.md`              |
| What this run promises               | `.../spec.md` (scope, success criteria, out-of-scope)      |
| How the jobs are split               | `.../decomposition.md`                                     |
| Why a decision was made              | `.../journal/` (one file per eval round and incident)      |
| Platform findings (v3 API, protocol) | `.../research/`                                            |
| Tenet's own view                     | `.tenet/status/status.md`, `.tenet/status/job-queue.md`    |
| Code history                         | `git log --oneline`                                        |
| Gates                                | `npm run typecheck && npm test && npm run test:acceptance` |

## Milestones

| #   | Milestone                                                     | State                                                                                             |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | BN1 headless suite (economy, aug routing, completion)         | **In progress** — runs in-game, still hitting v3 API drift                                        |
| 2   | **Stock market (A9)** — next focus                            | Not started; scope and API list in the roadmap                                                    |
| 2.5 | Bridge + file sync                                            | **Partially built** — server, mirror, watcher, supervisor done; command channel and local API not |
| 3   | React UI                                                      | Not started                                                                                       |
| 4+  | Hacknet, contracts, gang, corps, sleeves, Bladeburner, BN2–12 | Not started                                                                                       |

## What works today

- Repo skeleton, config schema with three presets, 308 unit/integration/simulation tests.
- Harness: fake `NS` that throws on unmocked calls, BN1 fixtures pinned to v3.0.1 source, deterministic clock, fake Remote API server (all eleven methods).
- Orchestrator: observe → decide → act, phase machine (money → rep → augments → redpill → worlddaemon), ledger with corruption quarantine, watchdog with crash budget.
- Economy: target scoring, HWGW thread sizing, rooting, budgeted purchases.
- Progression: faction rep, augmentation planning, ledger-first install.
- Completion: Daedalus gate, Red Pill, world-daemon phase.
- In-game packaging: esbuild bundles, `game-upload/`, install guide.
- Bridge: WebSocket server, repo mirror (repo wins, no deletes), file watcher, restart handshake, in-game supervisor.

## Known gaps

| Gap                                                                                                              | Impact                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **SF4 lock** — fresh BN1 has no singularity: no faction rep, no aug purchases, no home-RAM upgrades, no Red Pill | The suite degrades to economy-only on a first BN1. Unattended completion needs a post-SF4 run.                     |
| v3 API drift (cloud, home RAM, stock, workers)                                                                   | Each relocation shows up as a runtime error in-game; the fake now mirrors v3 namespaces so typecheck catches most. |
| Run recorder (F5c)                                                                                               | Designed, not built. Until then `status.json` is the only in-game view.                                            |
| Acceptance suite                                                                                                 | Covers orchestration/safety, not a fresh-save completion. Completion proof is a real recorded run.                 |
| Doctrine backlog (14 items)                                                                                      | Not applied; `.tenet/runs/2026-11-18-doctrine-review/backlog.md`                                                   |

## Last verified gates

`typecheck 0` · `308 tests` · `acceptance 6/6` · `lint 0` · `format 0` · 50 commits.
