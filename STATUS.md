# STATUS

Live snapshot of the Bitburner build. Last verified: 2026-12-15.

## Where the truth lives

| Question | Look at |
| --- | --- |
| Product requirements | `docs/product.md` |
| Architecture and testing rules | `docs/architecture.md`, `docs/testing.md` |
| Next priorities | `docs/ROADMAP.md` |
| Platform/API research | `docs/research/` |
| Historical run specs | `docs/specs/` |
| Install and operation | `docs/install.md` |
| Code history | `git log --oneline` |
| Gates | `npm run typecheck && npm test && npm run test:acceptance` |

## What works today

- **Hacking economy:** server scanning/rooting, budgeted port openers, HWGW batches, home RAM and cloud servers.
- **Progression:** factions, reputation work, augmentation purchases/install, prestige reset and durable ledger.
- **BN1 completion chain:** Daedalus gate, Red Pill, `w0r1d_d43m0n`, modelled through the real v3.0.1 game boundary.
- **Always-on modules:** Hacknet, coding contracts (30 solvers), stocks, sleeves, gang (members, tasks, territory warfare, ascension, equipment), and corporation core (division, Office/Warehouse APIs, staff, materials, investment rounds, profitable operations).
- **Operations:** orchestrator (observe → decide → act), watchdog, run recorder, bridge core, repo mirror, command-file transport and in-game supervisor.
- **UI:** mock-data prototype only (`packages/ui/prototype`).

## Known gaps

- **Corporation expansion** (products, research, export, upgrades, IPO) and **full Bladeburner (A11)** are not implemented.
- **BitNodes 2–12/15** have no campaign strategy or per-BitNode multipliers; completion currently records BN1 only.
- **Fresh BN1 without Source-File 4** parks in economy-only mode; destroying the first `w0r1d_d43m0n` is a manual step.
- **No recorded live run** yet; completion proof is the SF4 simulation.
- **Augmentation routing and faction reputation** are config-driven and only partly per-BitNode; donation-based rep is not implemented.
- **Runtime module control (A14), manual coexistence beyond sleeves (A15), offline elevated scripts (A16)** are incomplete.
- **Bridge:** polling, snapshots, UI integration and restart ack are incomplete; restart via `supervisor.ts` is manual.
- **UI:** real bridge-backed UI (U1–U11) is not started.

## Last verified gates (2026-12-15)

`typecheck 0` · `1515 tests passed` · `acceptance 74/74 passed`
