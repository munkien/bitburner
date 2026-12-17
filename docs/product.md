# Project Product

User-facing behavior and the requirement baseline for the Bitburner automation project. This file is the authoritative requirement ledger. Agents build against approved rows; commits cite the ids they serve.

Source: the project spec supplied by the client. Every row below is `approved` unless its status says otherwise. Ids are permanent — never delete or renumber a row.

## Requirement Format

Each requirement is one row under its section, in this format:

```text
- G1 [draft, must] The first thing the client needs, in one line. | gate: the test that proves it
- K1 [draft, must] A constraint, e.g. runs locally with no account. | gate: review
```

The fence keeps the example out of the spec, so no placeholder id is ever committed; real rows appear below, outside it. `pullboard spec check` lints this file.

**Statuses:** approved = decided · draft = proposed · pending = open question · fact = true today · wont = won't build, decided and kept · retired = no longer applies, kept.

**Tiers:** must · aim.

## What The Product Is

Three cooperating parts, each with its own requirement section:

1. **The automation suite (A)** — scripts that run *inside* Bitburner, pushed to the game's home server. It plays the game: root/hack economy, Hacknet, contracts, gang, corporation, sleeves, stocks, augmentation routing, Bladeburner, faction rep, per-BitNode strategy, and runtime module control.
2. **The bridge (B)** — a local WebSocket service the game connects to over the Remote API. It polls live state, mirrors a repo folder into the game, carries UI commands back to the suite, and survives restarts.
3. **The external React UI (U)** — a browser app outside the game. It displays live state, charts history, surfaces logs and alerts, edits config, manages scripts, and includes a file/code editor that pushes to and pulls from game files.

Cross-cutting: one declarative config (C), and the constraints the whole product must satisfy (K).

**Endgame** (K7) is defined as completing each BitNode in sequence, 1–12, adapting strategy per node. Maxing one node alone is not done.

## G · Goals: what the client asked for

- G1 [approved, must] One script suite plays Bitburner automatically from a fresh save to endgame. | gate: fresh-save headless run reaches BN1 completion
- G2 [approved, must] A React UI outside the game shows live game state and drives the automation. | gate: UI test against a live game connection | serves: G1
- G3 [approved, must] The automation exploits every documented NS-API and Remote API capability; the coverage table marks each used or not-applicable. | gate: coverage check vs the v3.0.1 NS + Remote API docs — every entry marked | serves: G1
- G4 [approved, must] The UI surfaces or controls every state and operation the Remote API and suite telemetry expose. | gate: coverage check vs Remote API method list + suite module list | serves: G2
- G5 [approved, must] Automation covers every endgame system, phased by milestone: hacking, gang, crime, Bladeburner, sleeves, augs, corporation, stock market. | gate: milestone ledger check — every listed system has a milestone | serves: G1

## A · Automation suite (runs inside the game)

- A1 [approved, must] Pushing one folder to home installs and starts the whole suite on a fresh save. | gate: fresh-save install e2e on a headless game | serves: G1
- A2 [approved, must] Roots servers in cost order and opens ports only within the configured spend budget. | gate: mock-ns test — port spend never exceeds budget | serves: G1
- A3 [approved, must] Hacking batches (weaken/grow/hack) sized to free RAM keep income at a configured rate. | gate: mock-ns test — batches fit RAM; thread count matches config
- A4 [approved, must] Buys and upgrades Hacknet to configured targets, keeping a money reserve. | gate: mock-ns test — reserve never breached
- A5 [approved, must] Solves every coding contract type that appears on owned or targetable servers. | gate: solver test over the full current contract-type table
- A6 [approved, must] Manages a gang: members, ascension, territory, respect, per configured aggressiveness. | gate: mock-ns gang sim reaches configured territory target
- A7 [approved, must] Manages a corporation: divisions, materials, warehouses, up to configured funding stages. | gate: mock-ns corp sim reaches a profitable division
- A8 [approved, must] Assigns sleeves to crime, gym or faction work per BN phase and config. | gate: mock-ns sleeve test — assignments follow phase table
- A9 [approved, must] Trades player-influenced stocks only inside configured position and loss limits. | gate: mock-market test — limits enforced on volatile fixtures
- A10 [approved, must] Plans augmentation purchases and aug routing per BitNode from a configured order. | gate: planner test on BN1 and BN6 fixture mults
- A11 [approved, must] Runs Bladeburner work ranked by success chance and configured stamina rules. | gate: mock-ns Bladeburner test — ranking matches formula
- A12 [approved, must] Grows faction reputation by donation or work, chosen by BN difficulty and config. | gate: mock-ns test — strategy switch at configured reputation bar
- A13 [approved, must] Reads current BitNode multipliers and selects the matching strategy; supports BN1-15. | gate: strategy test over all fifteen BN fixture profiles
- A14 [approved, must] Every module starts, stops and pauses at runtime without restarting the suite. | gate: command e2e — pause and resume gang module mid-run
- A15 [approved, must] Manual play coexists: the person can take over anytime without breaking state. | gate: e2e — stop suite mid-gang, play manually, restart clean
- A16 [approved, aim] Works with Offline Elevated Scripts without double-spending or missed cycles. | gate: offline-hours fixture run matches online math

## B · Bridge (the local service the game connects to)

- B1 [approved, must] A local WebSocket server on a configurable port accepts the game's Remote API connection. | gate: fake-game client handshake test
- B2 [approved, must] Polls getSaveFile and getAllServers at a configurable rate to serve live state. | gate: poll-rate test — one request per interval, adjustable
- B3 [approved, must] Keeps a repo folder mirrored to the game home server; repo wins on conflict. | gate: sync e2e — edit repo file, verify game file content
- B4 [approved, must] Carries UI commands to the suite via pushed files within two seconds. | gate: round-trip e2e under 2s against fake game
- B5 [approved, must] Survives game restart, machine sleep and reloads: reconnects with no lost state. | gate: kill-socket-reconnect test keeps history intact
- B6 [approved, aim] Exposes the same data over a documented local API for third-party tools. | gate: API contract test

## U · External React UI

- U1 [approved, must] Live player panel: HP, money, exp rates, skills, karma, playtime, active multipliers. | gate: component tests against recorded save fixtures | serves: G2
- U2 [approved, must] Server list with admin status, RAM, ports, running scripts; searchable and filterable. | gate: component test on fixture server set
- U3 [approved, must] Script manager: per-script threads, RAM, ticks, logs; start and stop controls. | gate: e2e — stop a script from UI, game sees it
- U4 [approved, must] One dashboard per automated system (hacknet, gang, corp, BB, sleeves, stocks, contracts) with stats and controls. | gate: each panel renders from its fixture state
- U5 [approved, must] Charts money, exp and system stats over time; keeps at least seven days locally. | gate: history store test — 7-day window survives restart
- U6 [approved, must] Log console: game, suite and bridge logs with level filters and search. | gate: filter/search e2e on fixture logs
- U7 [approved, must] Alerts: rejections, low HP, stuck modules, lost game connection. | gate: each alert kind fires from a fixture
- U8 [approved, must] Config editor: every suite setting as a validated form, applied hot. | gate: e2e — change spend cap, file reaches game
- U9 [approved, must] Runs in a browser with no account; nothing leaves the machine. | gate: network audit — only localhost traffic
- U10 [approved, aim] Themeable cyberpunk styling; usable at one and two monitor widths. | gate: visual review
- U11 [approved, must] The v1 UI includes a file and code editor that pushes to and pulls from game files. | gate: e2e — edit in UI, verify game file via getFile

## C · Control, config and safety

- C1 [approved, must] One declarative config file holds every threshold: spend caps, reserves, module toggles. | gate: schema test — no magic numbers in suite code
- C2 [approved, must] The suite never deletes game files and never spends past caps without an explicit config opt-in. | gate: property test over fuzzed game states
- C3 [approved, must] Every automated action logs the rule and threshold that justified it. | gate: log sample check on a fresh-save run
- C4 [approved, aim] Ships conservative, balanced and aggressive presets. | gate: preset load test
- C5 [approved, must] Save files are never written outside the game; UI reads snapshots only. | gate: bridge test — no write path to save data | serves: G2

## K · Constraints

- K1 [approved, must] Targets stable Bitburner v3 (3.0.x); verified on Steam and Electron desktop builds. | gate: compatibility CI matrix — suite + bridge pass on both | serves: G1
- K2 [approved, aim] Best-effort support for the official web build with documented Remote API caveats. | gate: web-build checklist in README
- K8 [approved, must] The bridge keeps 24 local save-file snapshots and the UI offers restore instructions. | gate: backup rotation test — 25th snapshot prunes oldest
- K3 [approved, must] All logic runs headless in CI: mock-ns harness plus a fake Remote API server. | gate: full CI suite passes with no game open | serves: G1
- K4 [approved, must] One command starts bridge plus UI after `git clone` and `npm install`. | gate: fresh-machine e2e install script
- K5 [approved, aim] Suite overhead stays invisible: under 2% of game engine time on a mid-box. | gate: CPU profile over a 30-minute sim run
- K6 [approved, must] Public repo with MIT license, install guide and an honest feature matrix — the API-coverage table, not repo names. | gate: README review — matrix matches spec rows | serves: G3
- K7 [approved, must] "Endgame" means completing each BitNode in sequence, 1-12, adapting strategy per node; maxing one node alone is not done. | gate: BN-campaign ledger check — all twelve marked complete | serves: G1

## Non-Goals

Derived from the `[wont]` and negative statements in the spec above. Nothing here is an open question.

- **No hosted or cloud service.** U9 requires that nothing leaves the machine; the bridge binds localhost only.
- **No account, login, or user system.** U9 and K1 govern.
- **No writing save files.** C5 forbids any write path to save data outside the game; the UI reads snapshots and offers restore *instructions* (K8) rather than performing restores.
- **No deletion of game files.** C2 forbids it outright.
- **No spending past configured caps** without an explicit config opt-in (C2).
- **No repo-name-based feature claims.** K6 requires the honest API-coverage table as the feature matrix.
- **"Max one BitNode" is not endgame.** K7 defines done as BN1–12 in sequence.

## Open Questions

None. Every row in this file carries an `approved` status. Two rows are `aim` tier rather than `must` (A16, B6, C4, K2, K5, U10) — aim-tier rows are committed but may be deferred if they block must-tier work; that is a scheduling decision, not an unresolved requirement.

## Traceability Notes

- `serves:` edges record which higher-level goal a row advances. G1 is served by A1, A2 and the strategy/economy modules; G2 by U1 and C5; G3 by K6; decomposition should treat `serves:` as the top of the DAG.
- Gate column entries are the acceptance tests. A row is not done until its gate passes; K3 requires every gate to be runnable headless in CI.
- Ids K8 and K3–K7 are kept in spec order as given; K8 is not a gap or a renumbering. Do not "fix" the sequence.
- Cross-references to preserve: A14/A15 (runtime control and manual coexistence) constrain the UI command path in B4 and U3/U8. C1 (no magic numbers) constrains every module in A and every form in U8. K3 (headless CI) constrains how all gates are implemented.
