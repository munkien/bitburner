# Roadmap — Milestone Sequencing

Decided 2026-11-21 by explicit user request: the bridge and file sync move **ahead of the UI**.

## Milestone 1 — BN1 headless suite (this run)

Hacking economy, augmentation routing, BN1 completion chain, in-game package. No bridge, no UI.

Acceptance: fresh save → unattended run → `w0r1d_d43m0n` destroyed → ledger marks BN1 complete.

## Milestone 2 — Stock market (A9)

Moved ahead of the bridge/UI by explicit user request on 2026-11-21. Stocks are feasible before Source-File 4 because the whole `ns.stock` surface is top-level, not singularity.

Scope:
- **Access**: `purchaseWseAccount()` then `purchaseTixApi()` through the budget function, inside a spending cap.
- **Signals**: `getForecast` / `getVolatility` / `getPrice`; no prediction beyond the API's forecast, no influence mechanics in this milestone.
- **Trading**: long positions only to start (`buyStock`/`sellStock`); shorts are a follow-on. Position sizing and loss limits from config, never literals.
- **Limits**: per-symbol position cap, portfolio loss limit, minimum forecast to enter, exit on forecast reversal or stop.
- **Gate (A9)**: mock-market test on **volatile** fixtures — flat fixtures are explicitly forbidden by the testing doctrine. The suite must prove limits hold under a crash fixture, not just a rally.

API notes (v3.0.1, verified): `hasWseAccount`, `hasTixApiAccess`, `purchaseWseAccount`, `purchaseTixApi`, `getSymbols`, `getPrice`, `getAskPrice`, `getBidPrice`, `getForecast`, `getVolatility`, `getMaxShares`, `getPurchaseCost`, `getSaleGain`, `getPosition`, `buyStock`, `sellStock`, `buyShort`, `sellShort`, `placeOrder`, `cancelOrder`, `getOrders`, `getConstants`, `nextUpdate`. v3 added the order-book calls; a limit-order strategy can come later.

**Trading policy decided 2026-11-21** — see `stocks-policy.md`: opportunity-count-driven position caps that auto-tune, "buy it all" once a single opportunity remains (still bounded by reserve and loss limits), shorts on by default with a durable fallback to long-only, and best-order sizing within caps.

## Milestone 2.5 — Bridge and file sync (continue in parallel)

Moved up from milestone 3. This is the operator's quality-of-life milestone: edit locally, the game updates itself.

| Requirement | Scope |
|---|---|
| **B1** | Local WebSocket server on a configurable port that accepts the game's Remote API connection. Gate: fake-game client connects and gets a valid `getAllServers` reply. |
| **B3** | Repo folder mirrored to the game's home server, repo wins on conflict. Gate: edit a repo file, observe the game file content. |
| **B4** | Command channel: UI/CLI intent → pushed file → suite acts within 2 s. |
| **B3.5** | Restart is manual by decision (2026-11-22): run `supervisor.ts` once, then bridge pushes restart `main.ts`. Zero-touch auto-spawn was registered as `R1` and cancelled; bridge-side ack verification remains open. |
| **B5** | Survives game restart and machine sleep; reconnects with no lost state. |
| **B6** (aim) | Documented local API over the same derived data. |

**Not in milestone 2.5:** the React UI (U*), charts, alerts, config editor. It gets the bridge's API, not a screen.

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
