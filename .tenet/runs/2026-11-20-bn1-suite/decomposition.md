# Decomposition: BN1 Headless Suite (Milestone 1)

Run: `.tenet/runs/2026-11-20-bn1-suite/`
Delivery: `autonomous` · Model tier: `frontier` · Full mode
Readiness: passed · `eval_parallel_safe: true`

## DAG

```
F0 repo-skeleton ──┬──────────────────────────────────────┐
   (workspaces,    │                                      │
    config-schema, │                                      │
    toolchain)     ▼                                      │
        F1 harness (mock-NS + fake Remote API + fixtures) │
                   │                                      │
                   ▼                                      │
        F2 orchestrator (observe→decide→act, watchdog)    │
                   │                                      │
                   ▼                                      │
        F3 hacking economy (scoring, HWGW, purchasing)    │
                   │                                      │
                   ▼                                      │
        F4 augmentations + factions (rep, install, caps)  │
                   │                                      │
                   ▼                                      │
        F5 BN1 completion chain (Daedalus, Red Pill,      │
                   │             w0r1d_d43m0n, ledger)    │
                   ▼                                      │
        F6 acceptance-verify (report_only) ◄──────────────┘
```

Seven jobs, one spine. The fake Remote API server sits in F1 because K3 requires it before feature work even though the bridge is deferred to milestone 3; it is exercised by its own integration test and then left dormant.

## Jobs

### F0 — `repo-skeleton` (dev, depends_on: none)

**Deliverable.** Root `package.json` (workspaces), `package-lock.json`, `.nvmrc` (`22.22.3`), `engines`, `tsconfig.base.json` + per-package tsconfigs, `vitest.config.ts`, ESLint + Prettier config, `.gitignore` (node_modules, dist, coverage, saves), `packages/suite`, `packages/config-schema`, `packages/bridge/README.md`, `packages/ui/README.md`, `tools/README.md`.

`packages/config-schema` is complete in this job: `schema.json` (all keys from spec § 5.3), hand-written `types.ts`, `validate.ts` (ajv), three presets, and tests proving: a valid config passes, a cap-typo fails, a preset overlay merges, and types match the schema's required keys.

**First action**: verify TypeScript 7.0.2 runs `tsc --noEmit` on a trivial file. If it fails, pin the newest working 5.x, record the deviation in the run journal, and continue.

**Verification.** `npm install` produces a lockfile; `npm run typecheck`, `npm test`, `npm run format:check`, `npm run lint` all exit 0. `npm test` must actually contain and run the config-schema tests (assert a non-zero test count in output).

### F1 — `harness` (dev, depends_on: ["F0"])

**Deliverable.** `packages/suite/src/testing/`:
- `fakeNs.ts` — a `NS` proxy where every unimplemented method throws `UnmockedNsCall`; no default returns.
- `fixtures.ts` — `loadBn1Fixture(kind)` for `fresh`, `fuzzedBalance`, `crashLoop`; BN1 server table (name, maxMoney, minSecurity, growth, hackTime, money), player profile (hacking 1, $1000, home RAM 4 GB), augmentation catalogue subset, faction list including Daedalus.
- `clock.ts` — deterministic tick clock; `advance(ms)` drives all script timings.
- `fileSystem.ts` — in-memory home server files supporting `ns.read/write/rm` semantics, with a hard guard: writes outside `/data/*.json` throw.
- `fakeRemoteApi.ts` — WebSocket server implementing the eleven v3.0.1 methods (`pushFile`, `getFile`, `getFileMetadata`, `deleteFile`, `getFileNames`, `getAllFiles`, `getAllFileMetadata`, `calculateRam`, `getDefinitionFile`, `getSaveFile`, `getAllServers`) with the documented envelopes, plus a minimal test client. `deleteFile` must be implemented (protocol fidelity) while the *bridge-side* absence is a milestone-3 concern.

**Verification.** Tests for: unmocked call throws; fixture determinism (two loads produce equal state); home write outside `/data` throws; fake server answers all eleven methods, rejects a bad file extension like the game does, and returns the documented `getSaveFile` binary shape. `npm test` green.

### F2 — `orchestrator` (dev, depends_on: ["F1"])

**Deliverable.** `packages/suite/src/orchestrator/`:
- `observe.ts` — builds an immutable `Observation` from `ns.*` calls (the only place game reads happen).
- `decide.ts` — pure `decide(obs, config, ledger): Decision` including phase selection (`money|rep|augments|redpill|worlddaemon`), with every threshold read from config.
- `act.ts` — executes `Decision` through `ActionExecutor` (the only place game writes happen).
- `loop.ts` — tick loop with heartbeat and crash accounting; writes `/data/status.json` each tick.
- `ledger.ts` — load/create/append with corruption fallback (`/data/ledger.corrupt.json`), write-before-irreversible helper.
- `watchdog.ts` — restart accounting against `config.watchdog`.

**Verification.** Tests: decide is pure (same input → same output, no `ns` access); phase transitions follow postconditions; status.json written per tick; corrupt ledger is quarantined and recreated; watchdog restarts once then stops at the budget with a failure status.

### F3 — `hacking-economy` (dev, depends_on: ["F2"])

**Deliverable.** `packages/suite/src/economy/`:
- `scoring.ts` — target score from maxMoney/minSecurity with configurable weights; excludes targets above the level gate.
- `batch.ts` — HWGW thread sizing from `hackAnalyze`, `growthAnalyze`, security analyzers and timings; `additionalMsec` delays; proto-batcher launcher.
- `workers/` — `hack.ts`, `grow.ts`, `weaken.ts`, one action each, no analysis.
- `rooting.ts` — port openers and nuke in cost order within budget.
- `purchasing.ts` — home RAM and cloud servers through the single budget function.

**Verification.** Tests: thread ratios match analyzer outputs within tolerance; batch RAM never exceeds free RAM; rooting respects the port budget; purchase path refuses below reserve; simulation shows money growth over 1000 ticks.

### F4 — `augmentations` (dev, depends_on: ["F3"])

**Deliverable.** `packages/suite/src/progression/`:
- `factions.ts` — invite detection, rep targets, work selection.
- `augmentations.ts` — priority list from config, affordability, purchase through budget, install with ledger-first, reset handling.
- `planner.ts` — aug routing per config order; models the post-install re-climb.

**Verification.** Property tests: no purchase above cap; no install without a prior ledger write (assert call order); double install impossible; post-install phase returns to `money` and re-derives. Simulation: an install mid-run leaves the ledger valid.

### F5 — `bn1-completion` (dev, depends_on: ["F4"])

**Deliverable.** `packages/suite/src/completion/`:
- `daedalus.ts` — invite preconditions (30 augs, $100b, hacking 2500), rep grind, Red Pill purchase and install. Must join factions before working/purchasing (`joinFaction` on the singularity port); a prestige install resets membership, rep, invitations and the foreign-server root/Tor/program set.
- `worldDaemon.ts` — path discovery via scan from rooted servers (rooted-only intermediates), hacking-level gate (3000 floor), and destruction via `singularity.destroyW0r1dD43mN` — never `ns.hack` with a fabricated `destroyed: true`.
- `ledger` completion write and status finalisation.

**Verification (amended 2026-11-22, spec § 9 4a/4b).**
- Fresh fixture (no SF4): progresses and **parks** with an explicit singularity-locked reason; no `worldDaemonDestroyed`, no completion ledger write.
- SF4 fixture: the **production** controller/worker path (not a simulation-only controller) reaches `worlddaemon`, calls the singularity destruction only with the Red Pill installed and hacking ≥ 3000, the fake records the game-boundary effect, and the ledger marks BN1 complete.
- Unit tests: destruction happy path asserts the singularity call; level 2999 refuses with the floor reason and makes no destruction call; no rooted path refuses; `findPath` never routes through an unrooted intermediate.
- A test proves the run parks when Daedalus preconditions are unmet, and that the post-Red-Pill reset does not wipe the ledger.

### F6 — `acceptance-verify` (integration_test, depends_on: ["F5"], `report_only: true`)

Run, in this order, and report verbatim:
1. `npm run typecheck`
2. `npm test`
3. `npm run test:props`
4. `npm run test:sim`
5. `npm run test:acceptance`

Report each command's exit code and the test counts. For each failure: the test name, the assertion, and the scenario it maps to. Do not edit files. If a failure is a blocking product defect, call `tenet_report_blocking_finding`.

Additional scope checks (amended 2026-11-22): confirm `packages/ui` is README-only and `.tenet/project/**` is unmodified (`git status --porcelain .tenet/project`). `packages/bridge` is the milestone-2.5 bridge (moved up 2026-11-21, commit `6e45337`) and is **allowed to contain source** — verify only that no BN1 job added to it and that its tests pass; do not flag its existence as a scope conflict.

## Interface Contracts

| Boundary | Contract |
|---|---|
| F0 → all | `packages/config-schema` is the only source of config types; `validateConfig(unknown): Config` throws on invalid input. |
| F1 → F2..F5 | Every game interaction goes through the fake `NS` or the real `NS`; both expose the same call surface. Unmocked calls throw `UnmockedNsCall`. |
| F2 → F3..F5 | Modules export `tick(obs, config, ledger): Decision`; they never call `ns.*`. The executor is injected. |
| F3/F4/F5 → ledger | Any irreversible action calls `ledger.persist()` first and asserts it returned true. |
| F5 → F6 | `runBn1Simulation(fixture, options)` returns `{ ledger, status, events, purchases, batchStats, homeRamPurchases, capViolations, watchdog, config, finalPhase }` as used by `tests/acceptance/bn1-completion.test.ts`. |

## Mid-run additions

- **R1 — `restart-autostart` (dev)** · registered 2026-11-22 as a priority
  request ("automatic main.ts restart when the bridge asks"), then **cancelled
  the same day at the operator's direction**. The existing supervisor mechanism
  works; the manual `run supervisor.ts` step stays. See `file-sync-watch.md`.
  No impact on the BN1 completion DAG.

## Notes

- `tests/acceptance/bn1-completion.test.ts` already exists and is red by design. It is excluded from `npm test` and run only by `npm run test:acceptance`, which F6 owns.
- `phases/03-visuals.md` is skipped: no UI surface in this milestone (recorded in spec § 10).
- Deferred from the review run (D1–D4): the Vitest suite must include a failing fixture per acceptance check, not just per incident. F0 and F6 own that.
