# Review: Bitburner v3 Automation Doctrine

Run: `.tenet/runs/2026-11-18-doctrine-review/`. Corpus: the five files under `.tenet/project/**`, read end-to-end. This report is read-only; it edits no doctrine and proposes no fix. Platform claims cite the run's research notes, which carry `[scanned-not-verified]`; this job did not re-fetch sources or verify against a live game.

## Method

Classes (copied from `spec.md` § 8.1; each finding carries exactly one):

| Class | Definition |
|---|---|
| `contradiction` | Two statements in the corpus cannot both be true. |
| `gap` | A required behaviour or value is absent, leaving a job unable to proceed without inventing it. |
| `unscoped` | A term or requirement is used without boundaries; two workers could implement it differently and both claim compliance. |
| `ambiguous` | Text is present but admits two materially different readings. |
| `stale` | The statement was true once or was transcribed from another context and no longer matches the v3.0.1 evidence. |
| `unbuildable-as-scoped` | The requirement, as written, cannot be implemented and gated with the stated constraints. |

Severities (copied from `spec.md` § 8.2; each finding carries exactly one, with a stated consequence):

| Severity | Consequence |
|---|---|
| `blocker` | The first decomposition job cannot be dispatched, or a must-tier gate cannot be written, without resolving it. |
| `high` | A specific must-tier requirement's gate is unverifiable as written. |
| `medium` | Buildable, but two workers would produce divergent implementations or the gate would be weak. |
| `low` | Costs clarity only; no gate is affected. |

Coverage-floor statement (`spec.md` § 8.4): all five doctrine files were read end-to-end; all 51 requirement ids (G1–G5, A1–A16, B1–B6, U1–U11, C1–C5, K1–K8) are dispositioned in the Reference Matrix; every `serves:` edge declared in `product.md` is checked in the Serves Graph for target resolution, acyclicity and reach to a goal; at least 12 findings are given (14 below), none added for count; each of the four Known Unknowns is dispositioned as researched / risk / moot. Findings are ordered by severity first, then corpus order (overview, architecture, product, testing, design). No finding is marked `blocker`: the corpus names three dispatchable first jobs (see Build-Readiness Verdict), so the highest severity used is `high`.

## Findings

### F1 — Snapshot store has no binary save decode rule
file: architecture.md
section: Persistence Model
class: gap
severity: high
claim: The snapshot store and K8 treat save-file snapshots as an opaque payload, with no rule for the binary encoding the game returns, so a stored "snapshot" may be unrestorable.
evidence: architecture.md § Persistence Model: "Snapshot store | Local save-file snapshots | 24, oldest pruned on 25th | K8". product.md § K · Constraints (K8): "keeps 24 local save-file snapshots and the UI offers restore instructions. | gate: backup rotation test — 25th snapshot prunes oldest". research/remote-api-protocol.md § 5: "getSaveFile has two encodings ... binary: true — save is a string where each character is one byte ... A snapshot store that writes the save string without honouring binary produces unrestorable files for binary saves."
consequence: K8's must-tier gate checks rotation count only and cannot detect an unrestorable binary snapshot; the artifact the store is meant to keep is undefined.

### F2 — No doctrine rule against module-level mutable state despite restart gates
file: architecture.md
section: Technology Baseline [derived]
class: gap
severity: high
claim: The doctrine flags the game's module system as a constraint on the suite but never states the no-module-state rule that A14 and A15's restart semantics require.
evidence: architecture.md § Technology Baseline [derived]: "TypeScript compiled/transpiled to the game's script format. The game's module system constrains this more than taste does — confirm targeting before committing." product.md § A · Automation suite (A14): "Every module starts, stops and pauses at runtime without restarting the suite."; (A15): "Manual play coexists: the person can take over anytime without breaking state."; gate "stop suite mid-gang, play manually, restart clean". research/suite-script-module-format.md § 2: "The same compiled text is the same module instance across scripts, even on different servers ... Top-level variables therefore behave like a process-wide singleton. This is a real hazard for a suite with module-level caches (A14 start/stop, A15 manual takeover: a stale module-level cache survives a 'restart' of the script)."
consequence: A14/A15 must-tier gates can pass against a mock with fresh modules while failing in-game; the constraint needed to write a faithful gate is absent from the doctrine.

### F3 — G1's gate proves BN1, not the endgame it promises
file: product.md
section: G · Goals: what the client asked for (G1)
class: gap
severity: high
claim: G1 promises a fresh-save run "to endgame" but its gate requires only BN1 completion, while endgame is defined elsewhere as BN1–12 in sequence.
evidence: product.md § G · Goals (G1): "One script suite plays Bitburner automatically from a fresh save to endgame. | gate: fresh-save headless run reaches BN1 completion". product.md § K · Constraints (K7): "Endgame means completing each BitNode in sequence, 1-12, adapting strategy per node; maxing one node alone is not done." § What The Product Is repeats: "Endgame (K7) is defined as completing each BitNode in sequence, 1–12". overview.md § Success Metrics: "the suite reaches BN1 completion headless (G1)". No gate in the corpus covers BN2–12 completion.
consequence: A must-tier goal cannot be proven reached; a worker can pass G1's gate after BN1 and claim compliance with a goal that explicitly excludes that reading.

### F4 — G3's "exploit every capability" conflicts with the safety constraints
file: product.md
section: G · Goals: what the client asked for (G3); C · Control, config and safety (C2, C5)
class: contradiction
severity: high
claim: G3 requires exploiting every documented Remote API capability, but C2 and C5 forbid two of those capabilities, so the coverage gate has no consistent pass condition.
evidence: product.md § G · Goals (G3): "The automation exploits every documented NS-API and Remote API capability; the coverage table marks each used or not-applicable. | gate: coverage check vs the v3.0.1 NS + Remote API docs — every entry marked". § C · Control (C2): "The suite never deletes game files"; (C5): "Save files are never written outside the game". research/remote-api-protocol.md § 3 lists `deleteFile` and `getSaveFile` as handled methods; § 6: "deleteFile exists. C2 forbids deletion, so the bridge must never expose it ... it is the one protocol method that must be deliberately left unimplemented."
consequence: G3's must-tier gate cannot be satisfied honestly: either an entry is marked not-applicable and "exploits every capability" fails, or the forbidden method is implemented and C2 fails.

### F5 — A1's install gate omits the full import closure
file: product.md
section: A · Automation suite (runs inside the game) (A1)
class: gap
severity: high
claim: A1's "pushing one folder" install gate does not require the full import closure to exist on the home server before first run, so install can pass while the suite cannot start.
evidence: product.md § A · Automation suite (A1): "Pushing one folder to home installs and starts the whole suite on a fresh save. | gate: fresh-save install e2e on a headless game | serves: G1". research/suite-script-module-format.md § 2: "RAM is computed per script including its imports ... every imported module must be pushed to the game; a bundle is not required, but the full import closure must exist on the home server."; § 4: "v3.0.1 added 'a new command to upload a directory' ... this is a terminal/UI command, not a Remote API method ... A1 ('pushing one folder to home installs the whole suite') is therefore still a bridge-side recursive pushFile loop, not a single protocol call."; § 5 lists "Ensure the full import closure is pushed before any script is run (A1's ordering)".
consequence: A1's must-tier gate is weak; a green install e2e does not establish that the installed suite has the modules it imports.

### F6 — B1's gate names a handshake the protocol does not have
file: product.md
section: B · Bridge (the local service the game connects to) (B1)
class: stale
severity: high
claim: B1's gate is a "fake-game client handshake test", but in v3.0.1 there is no application-level handshake; opening the connection is the whole handshake.
evidence: product.md § B · Bridge (B1): "A local WebSocket server on a configurable port accepts the game's Remote API connection. | gate: fake-game client handshake test". research/remote-api-protocol.md § 1: "The game is the WebSocket client. It dials ws://host:port ... The bridge must be the server."; "There is no application-level handshake. The connection open event *is* the handshake."; the game "reconnects on its own after Settings.RemoteFileApiReconnectionDelay seconds".
consequence: B1's must-tier gate is unverifiable as written; a fake-game client has no defined handshake step to assert, so a gate built from the prose tests the wrong thing.

### F7 — U2/U3 require server and script data no declared source provides
file: product.md
section: U · External React UI (U2, U3)
class: gap
severity: high
claim: U2 and U3 need RAM, port state, running scripts and per-script stats, but the only declared state source returns none of them and the doctrine never states where that data comes from.
evidence: product.md § U · External React UI (U2): "Server list with admin status, RAM, ports, running scripts; searchable and filterable. | gate: component test on fixture server set"; (U3): "Script manager: per-script threads, RAM, ticks, logs; start and stop controls. | gate: e2e — stop a script from UI, game sees it". architecture.md § Data Flow: "Bridge polls getSaveFile and getAllServers at a configurable interval (B2)... Raw save/pserv data is normalized into the view models the UI consumes." research/remote-api-protocol.md § 4: "getAllServers ... returns only hostname, hasAdminRights, purchasedByPlayer ... none of RAM, ports, running scripts or script stats is available from getAllServers. There is no Remote API method that returns them. ... The data must come from suite telemetry ... or from parsing the save payload of getSaveFile. The doctrine never states this split. This is a build-readiness gap, not merely an unknown."
consequence: U2/U3 component and e2e gates cannot be built from the declared data contract; a worker must invent a telemetry or save-parsing source to make them pass.

### F8 — The universal headless-gate claim contradicts must-tier human-review gates
file: testing.md
section: Governing Principle; Intentional Test Boundaries; Verification Gaps
class: contradiction
severity: high
claim: The governing principle says every gate runs headless in CI with no game, but the same file exempts must-tier K6 and A15 to human review or a real interactive session.
evidence: testing.md § Governing Principle: "Every gate in `product.md` must run headless in CI with no game open (K3) ... A gate that requires a human to launch Bitburner and watch is not a gate." § Intentional Test Boundaries: "K6 (README review) — the feature matrix must match spec rows. Review step". § Verification Gaps 5: "A15 (manual play coexists) is the hardest gate to test faithfully ... Expect this to need a real interactive session in addition to the automated e2e." product.md § K · Constraints (K6) and § A · Automation suite (A15) are both `[approved, must]`.
consequence: The must-tier gates K6 and A15 are unverifiable under the stated principle, and K3 ("full CI suite passes with no game open") cannot hold alongside them as written.

### F9 — "TypeScript compiled/transpiled" over-specifies native TS support
file: architecture.md
section: Technology Baseline [derived]
class: stale
severity: medium
claim: The suite-language baseline requires compiling or transpiling to a game script format that v3.0.1 does not require; the game runs `.ts`/`.tsx` directly.
evidence: architecture.md § Technology Baseline [derived]: "TypeScript compiled/transpiled to the game's script format." research/suite-script-module-format.md § 1: "`.js`, `.jsx`, `.ts`, `.tsx` are all first-class script extensions; `run timer.tsx` works ... v3.0.0 removed support for running NS1 `.script` files. Only NS2-style JS/TS exists. So the doctrine statement 'TypeScript compiled/transpiled to the game's script format' is over-specified. The game consumes `.ts`/`.tsx` directly. A build step is still probably wanted ... but it is a **choice**, not a platform requirement."
consequence: Two workers would build different pipelines (transpile-and-emit versus typecheck-only), and the derived baseline invites a build step the platform does not mandate.

### F10 — A16 names a mechanism absent from v3.0.1
file: product.md
section: A · Automation suite (runs inside the game) (A16)
class: stale
severity: medium
claim: A16 requires working with "Offline Elevated Scripts", a term that does not exist in the v3.0.1 documentation, leaving its offline-hours gate without a defined behavior to compare.
evidence: product.md § A · Automation suite (A16): "Works with Offline Elevated Scripts without double-spending or missed cycles. | gate: offline-hours fixture run matches online math". architecture.md § Known Unknowns item 3: "Offline Elevated Scripts semantics (A16, aim) — needed to compute the offline math the gate compares against." research/offline-semantics.md § Findings 1–3: "No feature named 'Offline Elevated Scripts' exists in the v3.0.1 documentation ... The terms used are **offline production** and **bonus time** ... There is no player-facing toggle called 'offline elevated scripts'."
consequence: The aim-tier gate cannot be written against a non-existent mechanism; the real offline behavior (restart-from-top, average-production replay) has no gate in the ledger.

### F11 — K5's overhead limit has no reference machine or measurement method
file: product.md
section: K · Constraints (K5)
class: unscoped
severity: medium
claim: "Under 2% of engine time on a mid-box" does not define the box or the measurement, so the gate cannot be reproduced consistently.
evidence: product.md § K · Constraints (K5): "Suite overhead stays invisible: under 2% of game engine time on a mid-box. | gate: CPU profile over a 30-minute sim run". architecture.md § Constraints That Shape The Architecture: "K5 (under 2% engine overhead, aim) constrains poll frequency (B2) and suite loop cadence. Overhead is a budget shared with the game's own work." testing.md § Verification Gaps 4: "'under 2% of engine time' needs a defined mid-range box and a measurement method before it is checkable."
consequence: The aim-tier gate is weak; two workers would profile on different hardware and each could claim the 2% budget is met.

### F12 — The serves ledger leaves most must-tier rows without a goal
file: product.md
section: Traceability Notes
class: gap
severity: medium
claim: The traceability note tells decomposition to treat `serves:` as the top of the DAG, but only 12 of 51 rows declare a `serves:` edge; most must-tier work has no stated goal linkage.
evidence: product.md § Traceability Notes: "`serves:` edges record which higher-level goal a row advances. ... decomposition should treat `serves:` as the top of the DAG." The rows declaring an edge are G2, G3, G4, G5, A1, A2, U1, C5, K1, K3, K6, K7 (12 rows); A3–A15, B1–B6, U2–U11, C1–C4, K2, K4, K5 and K8 declare none. The same note describes G1 as served by "the strategy/economy modules" without naming ids.
consequence: A decomposer following the note cannot place 39 rows on the DAG's top without inventing edges; two decomposers would attach the unlinked work to different goals.

### F13 — Current Status claims "no git history" though the repo has a commit
file: overview.md
section: Current Status
class: stale
severity: low
claim: The Current Status says the repository has no git history, but the repository contains a commit recording its own setup.
evidence: overview.md § Current Status: "No application code exists in this repository yet — no `package.json`, no source tree, no git history." interview.md § Task Frame: "git init performed in /home/munkien/Documents/bitburner4. Repo initialized empty (all paths untracked at init)." The repository's log shows commit `121a8fd tenet: add spec and decomposition for doctrine-review`.
consequence: Costs clarity for the reader persona the overview names; a falsifiable false statement undercuts the "trust this repo" claim. No gate is affected.

### F14 — "Two rows are aim tier" lists six ids
file: product.md
section: Open Questions
class: contradiction
severity: low
claim: The Open Questions section states that two rows are aim tier but enumerates six ids.
evidence: product.md § Open Questions: "None. Every row in this file carries an `approved` status. Two rows are `aim` tier rather than `must` (A16, B6, C4, K2, K5, U10)". The six ids are confirmed as `aim` in § A (A16), § B (B6), § U (U10), § C (C4), § K (K2, K5).
consequence: Costs clarity only; a reader cannot tell whether four of the six are actually must-tier. No gate is affected.

## Reference Matrix

Disposition key: `resolvable` = id exists and its references resolve with no internal conflict found; `contradictory` = the row is implicated in a contradiction finding (F4 or F8). No id in the corpus is `dangling`; every id referenced across the five files resolves to a row in `product.md`.

| id | status | disposition | note |
|---|---|---|---|
| G1 | approved (must) | resolvable | Gate proves BN1 only; see F3. |
| G2 | approved (must) | resolvable | Target of G4, U1, C5; edges resolve. |
| G3 | approved (must) | contradictory | "Exploit every capability" vs C2/C5; see F4. |
| G4 | approved (must) | resolvable | Serves G2; no issue found. |
| G5 | approved (must) | resolvable | Serves G1; no issue found. |
| A1 | approved (must) | resolvable | Gate omits import closure; see F5. |
| A2 | approved (must) | resolvable | Declares serves: G1; no issue found. |
| A3 | approved (must) | resolvable | No issue found. |
| A4 | approved (must) | resolvable | No issue found. |
| A5 | approved (must) | resolvable | No issue found. |
| A6 | approved (must) | resolvable | No issue found. |
| A7 | approved (must) | resolvable | No issue found. |
| A8 | approved (must) | resolvable | No issue found. |
| A9 | approved (must) | resolvable | No issue found. |
| A10 | approved (must) | resolvable | No issue found. |
| A11 | approved (must) | resolvable | No issue found. |
| A12 | approved (must) | resolvable | No issue found. |
| A13 | approved (must) | resolvable | No issue found. |
| A14 | approved (must) | resolvable | Restart gate depends on F2 constraint. |
| A15 | approved (must) | contradictory | Human-session gate vs headless principle; see F8. |
| A16 | approved (aim) | resolvable | Names a non-existent mechanism; see F10. |
| B1 | approved (must) | resolvable | Gate names a non-existent handshake; see F6. |
| B2 | approved (must) | resolvable | Poll contract matches protocol; no issue found. |
| B3 | approved (must) | resolvable | Repo-wins mirror; no issue found. |
| B4 | approved (must) | resolvable | Two-second push budget; no issue found. |
| B5 | approved (must) | resolvable | Reconnect model matches protocol; no issue found. |
| B6 | approved (aim) | resolvable | Deferrable local API; no issue found. |
| U1 | approved (must) | resolvable | Declares serves: G2; no issue found. |
| U2 | approved (must) | resolvable | Data source undefined; see F7. |
| U3 | approved (must) | resolvable | Data source undefined; see F7. |
| U4 | approved (must) | resolvable | No issue found. |
| U5 | approved (must) | resolvable | History durably stored; no issue found. |
| U6 | approved (must) | resolvable | No issue found. |
| U7 | approved (must) | resolvable | No issue found. |
| U8 | approved (must) | resolvable | Hot-apply depends on F2 constraint. |
| U9 | approved (must) | resolvable | No issue found. |
| U10 | approved (aim) | resolvable | Human visual review; no issue found. |
| U11 | approved (must) | resolvable | No issue found. |
| C1 | approved (must) | resolvable | No issue found. |
| C2 | approved (must) | contradictory | Implicated in F4 (conflicts with G3 "exploit every capability"). |
| C3 | approved (must) | resolvable | No issue found. |
| C4 | approved (aim) | resolvable | No issue found. |
| C5 | approved (must) | contradictory | Implicated in F4 (conflicts with G3 "exploit every capability"). |
| K1 | approved (must) | resolvable | Declares serves: G1; distribution risk tracked below. |
| K2 | approved (aim) | resolvable | No issue found. |
| K3 | approved (must) | contradictory | Implicated in F8 ("full CI suite passes with no game open" vs K6/A15 human-review gates). |
| K4 | approved (must) | resolvable | No issue found. |
| K5 | approved (aim) | resolvable | Undefined box and method; see F11. |
| K6 | approved (must) | contradictory | Human README review vs headless principle; see F8. |
| K7 | approved (must) | resolvable | Declares serves: G1; defines endgame used in F3. |
| K8 | approved (must) | resolvable | Binary decode rule absent; see F1. |

## Serves Graph

All twelve `serves:` edges declared in `product.md` are listed below (the eight highlighted in the run brief are a subset of these twelve). Each shows the declared target, whether that target resolves to a real requirement row, and whether the edge is acyclic.

| Edge | Target resolves? | Acyclic? | Chain to goal |
|---|---|---|---|
| A1 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |
| A2 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |
| G2 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |
| G3 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |
| G4 -> G2 | yes — G2 is an approved must-tier goal row | yes | G4 -> G2 -> G1 |
| G5 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |
| U1 -> G2 | yes — G2 is an approved must-tier goal row | yes | U1 -> G2 -> G1 |
| C5 -> G2 | yes — G2 is an approved must-tier goal row | yes | C5 -> G2 -> G1 |
| K1 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |
| K3 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |
| K6 -> G3 | yes — G3 is an approved must-tier goal row | yes | K6 -> G3 -> G1 |
| K7 -> G1 | yes — G1 is an approved must-tier goal row | yes | terminates at G1 |

The graph is acyclic: no edge points from a goal back to a non-goal, and no goal serves another goal except along G4 -> G2 -> G1, G3 -> G1, G5 -> G1 and G2 -> G1, none of which returns to its source. Every chain reaches a goal in G1–G5 (all twelve terminate at G1). No edge targets a missing id; no dangling reference exists in the corpus. Coverage of the ledger by this graph is incomplete, recorded as F12.

## Known Unknowns

All four items from `architecture.md` § Known Unknowns are dispositioned.

1. **Exact Remote API wire protocol** — `researched`. Carried to a written finding in F6 (B1's gate names a handshake that does not exist), with further consequences in F1 (binary save encoding) and F7 (the thin `getAllServers` result). Evidence: `research/remote-api-protocol.md`, which records the eleven-method table, the JSON-RPC 2.0-shaped envelope, the absence of an application-level handshake and the two save encodings. The unknown is resolved for the fake-game server; the findings above are the doctrine edits its resolution exposes.
2. **Suite script format and module system in v3.0.x** — `researched`. Carried to a written finding in F9 (native `.ts`/`.tsx` versus "compiled/transpiled"), with related consequences in F5 (import closure) and F2 (module cache defeats restart). Evidence: `research/suite-script-module-format.md`, which records first-class TS/JS extensions, per-import RAM and module-instance reuse across scripts.
3. **Offline Elevated Scripts semantics (A16, aim)** — `researched`. Carried to a written finding in F10: the term does not exist in v3.0.1 documentation; the documented model is offline production and bonus time. Evidence: `research/offline-semantics.md`. The offline math itself is out of scope for this run and is not derived here.
4. **Node/game distribution differences between Steam and Electron builds (K1)** — `risk`, not researched by this run. Owner: the first implementation job that builds the K1 compatibility matrix. Timing: at the start of the build phase, before K1's compatibility-CI gate is drafted. Source: `architecture.md` § Known Unknowns item 4 and § Constraints That Shape The Architecture (K1); `product.md` § K · Constraints (K1) defines the matrix this risk can fail.

## Build-Readiness Verdict

A DAG can be derived from this doctrine as written. Three concrete first jobs, in dependency order, are:

1. **Repo skeleton and headless mock-ns harness (K3)** — establishes the project and the fake `NS` object that every suite gate runs against. Named in `overview.md` § Current Status ("establish the repo skeleton, the headless mock-ns harness (K3)") and required by `testing.md` § Governing Principle.
2. **Fake Remote API server against the eleven-method v3.0.1 set (B1, K3)** — the stand-in game client that accepts the connection and serves polls and pushes. Named in `overview.md` § Current Status and `testing.md` § Governing Principle ("fake Remote API server"); its method table is recorded in `research/remote-api-protocol.md` § 3.
3. **Suite bootstrap: folder install with full import closure (A1)** — the first feature, buildable against jobs 1 and 2, since it is a recursive push loop over the fake server. Its correct scope is stated in F5; the job itself is dispatchable from `product.md` § A · Automation suite (A1).

This verdict is falsifiable: the three titles above are traceable to cited doctrine sections and are dispatchable without any doctrine edit. The findings in this report are gate-level defects that must be resolved before the affected must-tier gates can be trusted; none of them prevents the first job from being dispatched, so none is marked `blocker`. If a reader finds that job 1 cannot be created from `overview.md` § Current Status and `testing.md` § Governing Principle as they stand, this verdict is wrong.
