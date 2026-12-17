---
delivery_mode: autonomous
---

# Spec: Bitburner v3 — BN1 Headless Suite (Milestone 1)

Mode: Full · Model tier: frontier · Delivery: autonomous
Interview: `interview.md` (clarity 0.80, passed)

## 1. Purpose

Build the automation suite that plays Bitburner v3.0.1 from a fresh save to BitNode-1 completion, unattended, inside the game. Milestone 1 covers the hacking economy and augmentation routing — the two systems the completion chain actually requires. No UI, no network.

Scope amendment (2026-11-22): the operator moved the bridge + file sync up to milestone 2.5 and it is partially built **on this branch** (`packages/bridge`, commit `6e45337`, see `roadmap.md`). That is deliberate later-milestone work, not BN1 scope creep: BN1 jobs must not add to it, and its presence must not break any BN1 gate. `packages/ui` remains README-only.

Acceptance is state-based and **two-fixture** (decided 2026-11-22 after eval round 1; updated by issue #13 for the 4 GB economy-only fresh path). A fresh BN1 save has no Source-File 4, so the singularity API is locked: a script cannot work factions, buy augmentations, or destroy `w0r1d_d43m0n` (only the terminal manual hack or `singularity.destroyW0r1dD43mN` does that, and the latter calls `checkSingularityAccess`). Therefore:

- **Fresh fixture (no SF4):** the 4 GB `fresh/worker.ts` path runs the economy-only bootstrap, reports the honest world-daemon state (`locate` until The Red Pill reveals the daemon, then `climb`/`root`) and parks only at the explicit manual final boundary; it must never claim completion.
- **SF4 fixture (Source-File 4, singularity unlocked):** the simulation runs the full chain through `singularity.destroyW0r1dD43mN`, which models `backdoorInstalled` + the BitNode-finished state, and records BN1 complete in the campaign ledger.

## 2. Tech Stack

| Concern | Choice | Version |
|---|---|---|
| Runtime | Node.js LTS | `22.22.3` (pinned in `.nvmrc` and `engines`) |
| Language | TypeScript | `7.0.2` exact |
| Package manager | npm workspaces | npm 11 (bundled) |
| Test runner | Vitest | `5.1.1` exact |
| Node types | `@types/node` | `22.20.5` exact |
| Schema validation | `ajv` | `8.20.0` exact |
| Property testing | `fast-check` | `4.10.3` exact |
| Script runner (dev) | `tsx` | `4.23.15` exact |

Pre-release warning: TypeScript 7.x is a major-version jump. Job `F0` must verify that `tsc --noEmit` works under the chosen config before any module depends on it; if it does not, downgrade to the newest 5.x that does and record the deviation in the run journal.

**Suite delivery to the game**: native `.ts` files, no emit. The build produces type information only. The full import closure is pushed to the game's home server before any script is run (module-format research, `research/` of the review run).

## 3. Repositories and Package Layout

```
packages/suite/            automation suite, pushed into the game
packages/config-schema/    config.json schema + types + validator (shared with future UI)
packages/bridge/           milestone 2.5 bridge (moved up 2026-11-21; already built on this branch)
packages/ui/               empty placeholder, README only (milestone 3)
tools/                     dev-only: push script, drift check
tests/                     unit + simulation + property tests (Vitest)
```

npm workspaces at the root. `npm test` runs everything. `npm run typecheck` runs `tsc -b` across packages. `npm run push` is a dev-only helper that copies `packages/suite` into a directory for manual upload; it is not used by the acceptance gate.

## 4. Suite Module Interfaces

There is no HTTP API in this milestone. The internal contract between modules is the interface table below; every module reads config and writes only its own ledger/status slice.

| Interface | Caller → Callee | Shape | Notes |
|---|---|---|---|
| `main.ts` bootstrap | game → suite | `main(ns: NS, ...args)` | Installs the import closure, starts the orchestrator, arms the watchdog |
| Orchestrator tick | orchestrator → modules | `tick(ctx): TickResult` | Pure decision step; no module writes game state directly except through `ctx.actions` |
| Worker scripts | controller → game | `ns.hack/grow/weaken(target, {additionalMsec})` | Tiny, no analysis calls, one action per run |
| Ledger | suite → `/data/ledger.json` | JSON, schema in § 5 | Written before every augmentation install |
| Status | suite → `/data/status.json` | JSON, schema in § 5 | Overwritten each cycle; never read back by decision logic |
| Config | repo → suite | `config.json` validated by `packages/config-schema` | The only source of thresholds (C1) |

## 5. Data Model

### 5.1 `/data/ledger.json` (game home server, durable)

```json
{
  "version": 1,
  "bitnodes": { "1": { "status": "in_progress", "startedAt": 0, "completedAt": null } },
  "augmentations": [{ "name": "The Red Pill", "faction": "Daedalus", "installedAt": 0 }],
  "milestones": [{ "id": "daedalus_invited", "at": 0 }],
  "lastRunId": "uuid"
}
```

Rules: written with `ns.write` to `/data/ledger.json` (home); must be written **before** any installment call; unknown fields are preserved on rewrite; a corrupt ledger is renamed to `/data/ledger.corrupt.json` and recreated, never silently overwritten.

### 5.2 `/data/status.json` (game home server, ephemeral)

```json
{
  "updatedAt": 0,
  "runId": "uuid",
  "phase": "money|rep|augments|redpill|worlddaemon|idle",
  "target": "n00dles",
  "hackingLevel": 0,
  "money": 0,
  "incomePerSec": 0,
  "nextGoal": "string",
  "thresholds": { "name": "value" },
  "warnings": []
}
```

### 5.3 `config.json` (repo, validated)

Top-level keys: `preset`, `spending` (homeRam, cloudServers, augmentations caps + reserve), `targeting` (minMoneyRatio, maxSecurityRatio, scoreWeights), `batching` (batchType, safetyMarginMs, maxBatches), `factions` (priority order, rep targets, reputation policy + per-BitNode overrides), `augmentations` (priority list, keepReserve, minInstallCount, per-BitNode routing overrides), `watchdog` (crashWindowMs, maxCrashes, restartDelayMs), `logging` (level, tprintDecisions).

Schema lives in `packages/config-schema/schema.json`; TypeScript types are hand-written to match and a test asserts they stay in sync with the schema. Presets (`conservative`, `balanced`, `aggressive`) are partial overlays merged over defaults.

## 6. Architecture

Single in-game process, one orchestrator, stateless workers.

```
main.ts
  ├─ install import closure (scp/exec preconditions)
  ├─ ledger load / create
  └─ loop (every tick):
       ├─ observe  : scan, getServer, getPlayer, getFactionRep
       ├─ decide   : strategy select → phase (money|rep|augments|redpill|worlddaemon)
       ├─ act      : launch HWGW batches / buy RAM / buy augs / work for faction
       ├─ persist  : status.json (+ ledger on phase change)
       └─ guard    : watchdog heartbeat, crash accounting
```

**Hard rule**: every tick re-derives from the game. No module owns a game resource (A15). No module-level mutable state (the module cache survives restarts).

## 7. Phases and Completion Chain

1. `money` — root servers in cost order, run HWGW batches (workers spread across every rooted host's free RAM, including the current target), buy home RAM and cloud servers within caps. Every non-idle, non-reset phase also attempts cloud-server purchases up to `min(spending.cloudServers.cap, ns.cloud.getServerLimit())`; the configured default is the game's base limit and the live game limit always applies.
2. `rep` — when money target or augmentation gate is reached, work for the target faction or donate when its policy, reputation bar, cost ratio and budget allow; track rep against the next purchase.
3. `augments` — buy from the priority list once the reserve is met; install when `augmentations.minInstallCount` pending purchases accumulate or when `spending.augmentations.cap` is reached (holding a single pending augmentation while the next is unaffordable); ledger written first; expect the reset.
4. `redpill` — Daedalus invite (30 augs, $100b, hacking 2500), rep grind, buy and install The Red Pill.
5. `worlddaemon` — re-climb to hacking 3000, find `w0r1d_d43m0n` via scan path, hack it, mark BN1 complete.

Phase transitions are decisions, not timers: a phase ends when its postcondition holds and the next phase's precondition holds.

## 8. Testing Strategy

| Layer | What | How |
|---|---|---|
| Unit | analyzers, scoring, thread sizing, phase transitions | Vitest, pure functions, fixture servers |
| Simulation | orchestrator over a simulated game loop | mock-`NS` with deterministic tick clock |
| Property | caps never breached, no file deletion, ledger survives install | fuzzed states via fast-check (pinned exact) |
| Integration | fake Remote API server (B1/K3 scaffold) | handshake + poll + push against the eleven-method set |
| Acceptance | full BN1 run to destruction | simulation harness, state-based proof (ledger + event) |

Every gate runs headless. No Playwright, no browser surface in this milestone: the deliverable is in-game scripts, and the interaction-e2e critic is declared `not_applicable` for this feature (the harness records that decision).

## 9. Success Criteria

1. `npm install && npm test` succeeds from a clean clone on Node 22.22.3 with the lockfile.
2. `npm run typecheck` passes with no emit; no `.js` artifacts are produced from suite sources.
3. The mock-`NS` harness can run the orchestrator for simulated game-days without real time.
4a. A fresh-save economy-only run (no Source-File 4) progresses without faking, reaches the honest world-daemon state (`locate`/`climb`/`root`/manual boundary) and never emits `worldDaemonDestroyed` or writes `bitnodes["1"].status = "complete"`.
4b. A Source-File 4 simulation runs the production controller and worker path to `phase: worlddaemon`, calls `singularity.destroyW0r1dD43mN` only when the Red Pill is installed and hacking ≥ the target floor, models `backdoorInstalled`/BitNode-finished, and writes `bitnodes["1"].status = "complete"` with a non-null `completedAt`.
5. Property tests prove: no spending path exceeds a configured cap; no code path deletes a game file; no save file is written outside the game.
6. Killing and restarting the orchestrator mid-run loses no ledger data and resumes from re-derived state.
7. An augmentation install mid-run does not corrupt the ledger and does not cause a double purchase.
8. Config changes (cap, preset) change behaviour without a code edit; no bare threshold literals exist in suite code (C1 gate).
9. The watchdog restarts a crashed orchestrator within the configured delay and stops after the configured crash budget.
10. Wall-clock and tick overhead are measured and reported in the run log (not gated).

## 10. Out of Scope

- Bridge, WebSocket server, Remote API client — milestone 2.5, moved up by the operator and already built on this branch. Not BN1 acceptance scope, and no BN1 job may extend it.
- React UI, charts, logs console (milestone 4).
- Hacknet, coding contracts, gang, corporation, sleeves, stocks, Bladeburner (later milestones).
- Save-file writes, file deletion, any network call (permanent non-goals).
- BitNodes 2–12 and their strategies (the ledger has the shape; the strategies come later).
- Visual artifacts: no UI surface in this milestone, so `phases/03-visuals.md` is skipped and recorded as such.

## 11. Known Risks

| Risk | Mitigation |
|---|---|
| TypeScript 7.0.2 breaks tooling | F0 verifies typecheck before anything depends on it; downgrade recorded |
| Simulated BN1 run diverges from the real game | Every simulated behaviour must be backed by a documented NS API contract; the harness records unmocked APIs as errors rather than silently returning zeros |
| The completion chain has a gate we have not modelled (Daedalus rep) | The chain is state-driven: if a precondition is unmet the phase parks, logs why, and does not advance |
| Module cache defeats restart semantics | Harness Iron Law: no module-level mutable state; state lives in the game or the ledger |
| Long-horizon simulation is slow | Deterministic tick clock; simulated days, not real seconds; benchmark in F0 |
