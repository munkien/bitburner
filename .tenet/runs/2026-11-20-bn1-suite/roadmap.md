# Roadmap — Milestone Sequencing

Decided 2026-11-21 by explicit user request: the bridge and file sync move **ahead of the UI**.

## Milestone 1 — BN1 headless suite (this run)

Hacking economy, augmentation routing, BN1 completion chain, in-game package. No bridge, no UI.

Acceptance: fresh save → unattended run → `w0r1d_d43m0n` destroyed → ledger marks BN1 complete.

## Milestone 2 — Bridge and file sync (next run)

Moved up from milestone 3. This is the operator's quality-of-life milestone: edit locally, the game updates itself.

| Requirement | Scope |
|---|---|
| **B1** | Local WebSocket server on a configurable port that accepts the game's Remote API connection. Gate: fake-game client connects and gets a valid `getAllServers` reply. |
| **B3** | Repo folder mirrored to the game's home server, repo wins on conflict. Gate: edit a repo file, observe the game file content. |
| **B4** | Command channel: UI/CLI intent → pushed file → suite acts within 2 s. |
| **B5** | Survives game restart and machine sleep; reconnects with no lost state. |
| **B6** (aim) | Documented local API over the same derived data. |

**Not in milestone 2:** the React UI (U*), charts, alerts, config editor. It gets the bridge's API, not a screen.

Design notes carried from research:
- The game is the WebSocket *client*; the bridge listens. There is no application-level handshake — connection open is the handshake.
- Eleven methods exist; `deleteFile` exists in the protocol but C2 forbids the bridge from exposing it.
- `getAllServers` returns only hostname / hasAdminRights / purchasedByPlayer. Server RAM, ports and running scripts come from suite telemetry, not the Remote API (doctrine finding F7 from the review run).
- `getSaveFile` may return `binary: true`, where `save` is one character per byte; snapshots must decode that (finding F1).
- B3's conflict rule is the real design risk, not the transport: repo wins, and no path may delete a game file (C2).

Planned jobs (draft, not registered):

1. `bridge-core` — WS server, JSON-RPC envelopes, request routing, reconnect bookkeeping (B1, B5).
2. `repo-mirror` — diff repo ↔ game, push changed files, repo-wins conflict, no deletes (B3).
3. `command-channel` — pushed command files, 2 s round trip, suite-side pickup (B4).
4. `bridge-cli` — one command starts the bridge (K4 groundwork) + status output.
5. `bridge-acceptance` — fake-game end-to-end: connect, mirror, command, reconnect.

## Milestone 3 — React UI

U1–U11 against the bridge's data. Design doctrine already specifies the surfaces; `design.md` components get authored here.

## Milestone 4+ — Remaining systems

Hacknet, coding contracts, gang, corporation, sleeves, stocks, Bladeburner, BitNodes 2–12.

## Carried debt

- **Acceptance verifier (review run D1–D4):** replace shell checks with Vitest derived from the spec's failure modes. Partially addressed by F0/F1's Vitest suite; the doctrine-review checks themselves remain deferred.
- **Doctrine backlog:** 14 items in `.tenet/runs/2026-11-18-doctrine-review/backlog.md`. The ones that affect milestone 2 directly are R3 (B1's fake handshake wording), R8 (binary save decode), and R12 (telemetry/save split for server data).
