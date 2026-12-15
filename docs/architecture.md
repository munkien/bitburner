# Project Architecture

> **Derivation note.** This repository is greenfield (see `overview.md` § Current Status). The structure below is derived from the requirements in `product.md`, not observed in existing code. Each derived choice is marked **[derived]** and must be confirmed or revised by the first implementation job. Do not cite this file as evidence that a given library or pattern is already in use.

## System Shape

Three processes, one shared config, one shared type surface.

```
┌──────────────────────────────────────────────────────────────┐
│ Bitburner v3 (game process, remote host)                     │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Automation suite  (NS scripts on home server)          │  │
│  │  per-system modules driven by one orchestrator          │  │
│  └────────────────────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Remote API client  (connects out to the bridge)         │  │
│  └────────────────────────────────────────────────────────┘  │
└──────────────┬───────────────────────────────────────────────┘
               │ WebSocket (B1), localhost, configurable port
┌──────────────┴───────────────────────────────────────────────┐
│ Bridge  (local Node service)                                  │
│  · Remote API server  — accepts game connection (B1)          │
│  · Poller             — getSaveFile / getAllServers (B2)      │
│  · Repo mirror        — repo → game home, repo wins (B3)      │
│  · Command channel    — UI → suite via pushed files (B4)      │
│  · Snapshot store     — 24 rotating save snapshots (K8)       │
│  · History store      — ≥7 days of time series (U5)           │
│  · Telemetry ingest   — suite logs/metrics (C3, U6)           │
│  · Local HTTP API     — same data, third-party read (B6, aim) │
│  · Reconnect state    — survives restart/sleep (B5)           │
└──────────────┬───────────────────────────────────────────────┘
               │ localhost HTTP / WebSocket
┌──────────────┴───────────────────────────────────────────────┐
│ React UI  (browser, localhost only, no account) (U9)          │
└──────────────────────────────────────────────────────────────┘
```

## Runtime Boundaries

**Game → Bridge (B1).** The *game* initiates; the bridge listens. The bridge is a WebSocket server on a configurable port. All state originates from the game side via Remote API calls the bridge issues over an accepted connection.

**Bridge → Game (B3, B4).** Control flows back as *file pushes*. There is no privileged control API: the bridge writes files into the game's home server, and the suite reads them. This is the sanctioned mechanism and the reason B4 has a two-second budget rather than an instant-response expectation.

**Bridge → UI (U*).** The bridge is the single source of truth for the UI. The UI holds no authoritative state; it renders what the bridge serves and issues commands the bridge translates into pushes.

**UI → Game is never direct.** Every UI action routes through the bridge. This keeps C5 enforceable (no write path to save data) and keeps one auditable command surface.

## Data Flow

**State ingestion.** Bridge polls `getSaveFile` and `getAllServers` at a configurable interval (B2). One request per interval — the poll rate is a hard contract, not a suggestion, because polling load lands on the game's engine budget (K5).

**Derived view.** Raw save/pserv data is normalized into the view models the UI consumes. Every UI panel (U1–U4) reads from this derived layer, not from raw game payloads.

**Telemetry.** The suite emits structured log lines carrying the rule and threshold that justified each action (C3). The bridge ingests these alongside game-side logs. This is what powers the log console (U6), the alerts (U7), and the auditability requirement.

**History.** Time series (money, exp, per-system stats) persist locally for at least seven days (U5). Persistence must survive bridge restart — the history store is durable, not in-memory.

**Commands.** UI intent → bridge → pushed command file → suite picks it up within 2s (B4) → module starts/stops/pauses (A14). Command files are the only mutation channel.

## Persistence Model

| Store | Contents | Retention | Requirement |
|---|---|---|---|
| Snapshot store | Local save-file snapshots | 24, oldest pruned on 25th | K8 |
| History store | Time series for charts | ≥7 days, survives restart | U5 |
| Config file | Every threshold, cap, reserve, module toggle | Version-controlled source of truth | C1 |
| Bridge state | Connection and session state | Survives reconnect | B5 |

**Hard rule (C5):** the snapshot store is read-only from the product's perspective with respect to the game. Save files are never written *outside* the game. Snapshots are for the UI to read and for the player to restore manually following the UI's instructions (K8) — the product does not perform the restore.

**Hard rule (C2):** no code path deletes a game file. No spending path exceeds a configured cap without an explicit config opt-in.

## Integration Contracts

**Remote API surface (G3, G4).** The coverage table is the contract. Every documented NS-API and Remote API entry must be marked *used* or *not-applicable*, with a reason for the latter. This table is a build artifact checked into the repo and rendered in the README as the feature matrix (K6). It is not prose.

**Config schema (C1).** One declarative file holds every threshold. "No magic numbers in suite code" is a testable property: the schema test fails the build if suite code contains a bare threshold literal. The config is the single input to both suite and UI, so U8's editor validates against the same schema.

**Local API (B6, aim).** If built, exposes the same derived data over a documented local endpoint. Same data, no new authority. Aim tier — deferrable without blocking must-tier work.

## Technology Baseline [derived]

Confirm each at implementation; none is observed in a codebase yet.

- **Bridge & tooling:** Node.js (≥22 available in this environment), npm 11.
- **Suite language:** TypeScript compiled/transpiled to the game's script format. The game's module system constrains this more than taste does — confirm targeting before committing.
- **UI:** React with a local dev server, bound to localhost only (U9).
- **Transport:** WebSocket for the game link (B1); localhost for UI-to-bridge.
- **Testing:** a mock-ns harness (fake `NS` object) plus a fake Remote API server, so the entire suite runs headless in CI with no game open (K3). This is the load-bearing technical decision in the whole project: without it, nothing is verifiable.

## Constraints That Shape The Architecture

- **K3 (headless CI)** forces the mock-ns and fake-game boundary. Design for it first, not last.
- **K1 (Steam + Electron desktop)** means no browser-only APIs in the suite or bridge.
- **K5 (under 2% engine overhead, aim)** constrains poll frequency (B2) and suite loop cadence. Overhead is a budget shared with the game's own work.
- **A15 (manual play coexists)** means the suite must tolerate external state changes at any moment and re-derive rather than assume. No module may hold exclusive ownership of a game resource.
- **B5 (survives restart/sleep)** means no essential state lives only in memory.

## Known Unknowns

Recorded rather than guessed. These are not open *requirements* (none in `product.md` are open) — they are implementation decisions awaiting the first job.

1. **Exact Remote API wire protocol** — message envelope, handshake, and the precise command set for `pushFile` / `getFile` / `getAllServers` / `getSaveFile`. The public docs were unreachable from the authoring environment. **Must be read from the game's own docs before B1 is built.** B1's gate depends on it.
2. **Suite script format and module system** in v3.0.x — determines the build pipeline.
3. **Offline Elevated Scripts semantics** (A16, aim) — needed to compute the offline math the gate compares against.
4. **Node/game distribution differences** between Steam and Electron builds (K1) — where the compatibility matrix can actually fail.
