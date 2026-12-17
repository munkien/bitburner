# Bitburner 4 — Suite

In-game automation suite that plays Bitburner v3.0.1 from a fresh save toward
BitNode-1 completion. Native `.ts` modules are bundled by `tools/push.mjs`;
typecheck only, no emit.

- `src/main.ts` — 4 GB spawn router selecting the supervisor or fresh worker.
- `src/bootstrap/` — script router and long-running restart supervisor.
- `src/fresh/` — 4 GB economy-only worker for a Source-File-4-locked fresh save.
- `src/orchestrator/` — observe → decide → act loop, worker, ledger and status.
- `src/economy/` — hacking batching, rooting and upgrade purchasing.
- `src/progression/` — augmentation routing, faction work and donations.
- `src/completion/` — Daedalus gate and world-daemon completion.
- `src/campaign/` — per-BitNode multiplier profiles (BN1-15) and strategy selection; see [`docs/campaign.md`](../../docs/campaign.md).
- `src/hacknet/`, `src/contracts/`, `src/stocks/`, `src/sleeves/`,
  `src/gang/`, `src/corporation/`, `src/bladeburner/` — always-on module
  workers, observations, pure strategies, guarded executors and durable state.
- `src/config/` — suite-side view of the shared `packages/config-schema`.
- `src/testing/` — fake NS/harness worlds used by tests and simulations; never
  bundled into the game upload.

See the root [`README.md`](../../README.md), [`docs/API_COVERAGE.md`](../../docs/API_COVERAGE.md)
and [`STATUS.md`](../../STATUS.md) for the repository surface, verified state
and gate list.
