---
delivery_mode: autonomous
---

# Spec: Bitburner v3 — Hacknet (A4) and Coding Contracts (A5)

Mode: Standard · Model tier: frontier · Delivery: autonomous
Interview: `interview.md` (clarity 0.84, passed, 2 rounds)
Research: `research/hacknet-and-contracts-api-v3.md` (source-verified against pinned v3.0.1 at `/tmp/opencode/bitburner-src-3.0.1`)

## 1. Purpose

Add two always-on suite modules. **Hacknet** buys Hacknet Nodes/Servers and their upgrades when they pay back within a configured number of hours, never below its own reserve and never more than a configured share of spare money per cycle, and pauses while the suite is saving for an augmentation; on Hacknet-Server BitNodes it also spends hashes from a config-ordered list. **Contracts** finds coding contracts on every reachable server and solves all 30 v3.0.1 types with fixture-proven solvers, skipping unknown types rather than guessing.

Requirement rows served: A4, A5 (`docs/product.md`), plus C1, C2, C3, C4 for the new config and logging.

## 2. Tech Stack

Unchanged from the repo (verified in `package.json`): Node 22.22.3, TypeScript 7.0.2 (`tsc -b`), Vitest 5.1.1 with projects `unit|integration|sim|prop|bridge` + `vitest.acceptance.config.ts`, fast-check 4.10.3, esbuild 0.28.2 bundling via `tools/push.mjs`, ajv 8.20.0 for config validation, ESLint 10.15.0, Prettier 3.10.1. **No new dependencies.**

## 3. Game API Surface (v3.0.1, source-verified)

Full detail and citations: `research/hacknet-and-contracts-api-v3.md`.

| Namespace | Calls used | RAM | Notes |
|---|---|---|---|
| `ns.hacknet` | `numNodes`, `maxNumNodes`, `getPurchaseNodeCost`, `purchaseNode`, `getNodeStats`, `get{Level,Ram,Core,Cache}UpgradeCost`, `upgrade{Level,Ram,Core,Cache}`, `numHashes`, `hashCapacity`, `hashCost`, `spendHashes`, `getHashUpgradeLevel` | 0.5 GB each, counted once per function in `main.ts` | Server mode ⇔ `maxNumNodes() !== Infinity` (=20). Upgrade cost `Infinity` at max. Hash calls return 0/Infinity/false without servers. |
| `ns.codingcontract` | `getContractType`, `getData`, `getNumTriesRemaining`, `attempt`, `getContractTypes` | 5 / 5 / 2 / 10 / 0 GB | `attempt` returns reward string or `""`; invalid answer format throws without consuming a try; no root needed. |
| `ns` | `ls(host, ".cct")`, `scan` | 0.2 GB | `ls` is new to `NsPort`. |

No call outside this table may be added. The fake NS must implement exactly these names.

## 4. Module Layout

### 4.1 Hacknet — `packages/suite/src/hacknet/` (historical pre-#16 layout; now runs in `hacknet/worker.ts`, see below)

- `types.ts` — `HacknetObservation`, `HacknetCandidate`, `HacknetAction`, `HacknetDecision`, `HacknetPort` (the `ns.hacknet` subset above), `HacknetStatus`.
- `observe.ts` — `observeHacknet(ns): HacknetObservation`: the only `ns.hacknet` observation reader. Returns `{ mode: "nodes"|"servers", count, max, nodes: NodeStats[], purchaseCost, upgradeCosts per node, hashes, hashCapacity, hashUpgradeLevels }`. Never throws: a thrown read yields `{ unavailable: reason }`.
- `strategy.ts` — pure `decideHacknet(obs, config, context): HacknetDecision` where `context = { money, savingFor, secondsUntilNextEvaluation?, target?, bladeburnerActive? }`. No `ns`, no clock, no module state. Resolves `hashSpend` conditions (`when`) and `targetFrom: "currentTarget"` from the tick context, reports unavailable target-required entries once, and returns the resolved `hashList` for execution fallback.
- `execute.ts` — `executeHacknet(decision, ns, config): HacknetExecution`: performs `ns.hacknet` writes; re-checks reserve against live money before every buy (via `evaluateSpend`, `packages/suite/src/orchestrator/budget.ts`). On a refused/unavailable hash spend it logs once and continues with lower-priority entries using live hash reads (`numHashes`, `hashCost`, `getHashUpgradeLevel`) for the fallback; leave-one-interval overflow headroom and strict affordability still hold.
- `status.ts` — pure `hacknetStatusSummary(...)`, mirroring `stocks/status.ts`.
- `index.ts` — exports.

### 4.1a Worker extraction (#16)

Hacknet now runs in `hacknet/worker.ts` (pushed entrypoint) rather than inside
`orchestrator/worker.ts`. The worker owns `ns.hacknet.*` and writes the status
slice to the single-writer `/data/hacknet.json` (`{ version: 1, status?:
HacknetStatusRecord }`); the orchestrator merges that slice into
`/data/status.json` without overwriting the module file. It is launched by the
orchestrator when enabled and home RAM allows, and the supervisor kills and
restarts it on bridge restarts. Each 1 s cycle re-reads `/data/config.json`,
reads the main status signal (`savingFor`, `economyTarget`, `bladeburnerActive`,
`updatedAt`) from `/data/status.json`, evaluates with a 1 s overflow window, and
re-checks live money before every buy against `hacknet.reserve` and the cycle
cap, so a concurrent phase purchase cannot breach either. `economyTarget` and
`bladeburnerActive` are ignored when `updatedAt` is absent or older than
`hacknet.signalMaxAgeMs`, falling back to no target and inactive Bladeburner.
Watchdog crash/stop status writes clear `economyTarget` and `bladeburnerActive`
so refreshing `updatedAt` on a crash cannot revive stale campaign fields. The
orchestrator derives `economyTarget` with `currentEconomyTarget(observation,
config)` and `bladeburnerActive` from the current observation every tick before
writing `/data/status.json`; the Hacknet worker never reads servers or
Bladeburner state itself.

Historical pre-#16 orchestrator wiring (superseded by § 4.1a):
- `observe.ts` adds `observation.hacknet` when `config.hacknet.enabled`.
- `decide.ts` adds `decision.hacknet` via a `withHacknet` wrapper after `withStocks`. Exceptions inside `decideHacknet` become a decision with zero actions and a `reason` (as stocks do at `decide.ts:560`).
- `act.ts` executes hacknet **after** the phase actions (so an augmentation purchase in the same tick wins), calling `refreshSpendState` first.
- `loop.ts` writes `status.hacknet` into `/data/status.json` and prints one `hacknet: decision …` line per evaluation on the `print` channel.
- `NsPort` (`orchestrator/ns.ts`) gains `hacknet: HacknetPort`.

### 4.2 Augmentation-saving signal (pinned)

Add `savingFor?: { readonly name: string; readonly price: number } | null` to `Decision` (`orchestrator/types.ts:208`). It is set by `decide.ts` from the progression plan when:
- the plan intent is `purchase` (an augmentation purchase action this tick) → `{name, price}`; or
- the planner evaluation state is `unaffordable` with a named augmentation (planner.ts:131, `nextGoal: "afford X at P"`) → `{name, price}`; or
- the red-pill step is `farm` (`decide.ts`, `afford The Red Pill`) → `{ "The Red Pill", price }`.
Otherwise `null`.

> **Amendment 2026-11-28 (orchestrator, after H3 eval — supersedes the bullets above where they conflict):** `savingFor` reflects augmentation *intent* judged against the augmentation's **price only**, never against `spending.reserve`/`effectiveReserve` (anti-scenario 2: the global reserve must not block Hacknet; only `hacknet.reserve` binds it). Concretely: (a) **purchase intent** — the plan intends to buy augmentation X this tick or as soon as a prerequisite step completes, including the join-then-buy path (`progressionDecision` purchase case returning a `joinDecision` because the seller faction is not yet joined, `decide.ts:341-350`) and the non-member branch of the Red Pill purchase step → `{X, price}`; (b) **unaffordable** — the planner's next augmentation is rep-ready but `money < price` → `{X, price}`; when `money ≥ price` but the planner is held back only by the global reserve, `savingFor` is `null` and Hacknet runs under its own reserve/cap; (c) red-pill `farm` → `{ "The Red Pill", price }` only when `money < price` (corrected 2026-11-28 after H3 retry-1 eval: the farm step is decided against `effectiveReserve` in `completion/daedalus.ts`, and The Red Pill costs $0 in v3.0.1, so "unchanged" paused Hacknet for the whole Red Pill stage under the $1t global reserve); (d) when the planner reports the cap reached, `savingFor` is `null`. Each of (a)–(d) has a unit test, and an sf4 BN1 sim with the balanced preset must show Hacknet buying (not paused) in the opening ticks.

`decideHacknet` returns zero buy actions with reason `paused: saving for <name> at <price>` when `savingFor !== null`. Hash overflow selling (§ 7.4 step 1) still runs while paused, since it produces money and spends none.

### 4.3 Contracts — `packages/suite/src/contracts/` (separate game script)

- `solvers/*.ts` — one pure solver per type: `(data: unknown) => unknown`. Registry `solvers/index.ts`: `SOLVERS: Readonly<Record<ContractTypeName, Solver>>` covering all 30 names in § 3 of the research note; a test enforces the key set equals the pinned list.
- `types.ts` — `ContractTypeName` (string-literal union of the 30 names), `ContractFile { host, file, type, triesRemaining }`, `ContractOutcome`, `ContractsStatus`, `ContractPort`.
- `scan.ts` — pure `findContracts(hosts, lsFn)`; host list from BFS over `scan` from `home` (all servers, rooted or not).
- `run.ts` — `runContractsOnce(ns, config, state): ContractsCycle`: scans, solves, attempts, logs, returns the outcome list and updated skip set.
- `worker.ts` — game entry `contracts/worker.ts`: loops `runContractsOnce` every `contracts.scanIntervalMs`, writes `/data/contracts.json` (state + last-cycle summary). Imports nothing from `orchestrator/` except types and the config reader.
- `launch.ts` — used by `main.ts`: pure `planContractsLaunch(obs, config)` + `ensureContractsWorker(ns, plan)`: if enabled and no `contracts/worker.ts` process on home, `ns.exec` it with 1 thread when home free RAM ≥ `getScriptRam`; else log `contracts: not launched — need X GB, free Y GB` and retry next tick.

`main.ts` must not reference any `ns.codingcontract.*` member, so its static RAM is unchanged by this module. `tools/push.mjs` `ENTRYPOINTS` gains `{ source: "contracts/worker.ts", gamePath: "contracts/worker.ts" }`.

## 5. Config Schema

Add `hacknet` and `contracts` to `packages/config-schema/schema.json`, `packages/config-schema/src/{types,defaults,validate,presets}.ts`, and mirror structurally in `packages/suite/src/config/{types,defaults}.ts` (sync tests `packages/config-schema/tests/types-sync.test.ts` and `tests/unit/config-type-parity.test.ts` must keep passing). The repo-root `config.json` gains the balanced values.

| Key | Type | conservative | balanced (default) | aggressive | Bounds |
|---|---|---|---|---|---|
| `hacknet.enabled` | boolean | true | true | true | — |
| `hacknet.reserve` | number | 100_000_000 | 10_000_000 | 1_000_000 | ≥ 0 |
| `hacknet.maxPaybackHours` | number | 2 | 4 | 8 | 0.1–168 |
| `hacknet.maxSpendShare` | number | 0.10 | 0.25 | 0.50 | 0–1 |
| `hacknet.maxBuysPerCycle` | integer | 50 | 50 | 50 | 1–1000 |
| `hacknet.projectionDriftTolerance` | number | 0.01 | 0.01 | 0.01 | 0–0.5 |
| `hacknet.hashSellThreshold` | number | 0.9 | 0.9 | 0.9 | 0.1–1 |
| `hacknet.signalMaxAgeMs` | integer | 10_000 | 10_000 | 10_000 | 1000–60000 |
| `hacknet.hashSpend` | array of `{ upgrade: HashUpgradeName, target?: string, targetFrom?: "currentTarget", when?: "bladeburnerActive" \| "bladeburnerInactive", maxLevel?: integer ≥ 1 }` | goal-aware default (below) | same | same | `upgrade` ∈ the 11 `HashUpgradeEnum` names (schema `enum`); targeted upgrades require exactly one of `target` or `targetFrom: "currentTarget"`, both forbidden otherwise; `targetFrom` and `when` are optional |
| `contracts.enabled` | boolean | true | true | true | — |
| `contracts.scanIntervalMs` | integer | 60000 | 60000 | 60000 | ≥ 10000 |
| `contracts.minTriesRemaining` | integer | 1 | 1 | 1 | ≥ 1 |

Hacknet ignores `spending.reserve` ($1t) by decision (interview round 2): `hacknet.reserve` is the only reserve binding Hacknet buys. No other module reads `hacknet.reserve`. No numeric threshold may be a literal in module code (`tests/unit/c1-suite-threshold-literals.test.ts` must cover `hacknet/**` and `contracts/**`; formula constants from the game, e.g. `1.035`, `1.5`, `0.001`, `1.07`, `$250k/hash`, live in a named `GAME_CONSTANTS` object in `hacknet/types.ts` with a source citation comment, and that file carries the `@c1-allow-thresholds` pragma — see § 14.4).

## 6. Durable State

- **Hacknet:** none. Re-derived every tick from the game (Iron Law 6). No ledger field.
- **Contracts:** `/data/contracts.json` written by the worker: `{ version: 1, skipped: [{ host, file, type, reason, at }], lastCycle: { at, scanned, attempted, solved, failed, skippedUnknown, rewards: string[] } }`. `skipped` entries are dropped when their file no longer exists on the host (game removed it). Corrupt/missing file → start empty and log a warning (never throw, never delete).

## 7. Behaviour

### 7.1 Candidates (`strategy.ts`)

For each owned node `i` and each upgrade kind (level, RAM, cores; + cache in server mode) whose cost is finite and > 0, plus `purchaseNode` when `count < max`:

- **Gain per second** (money/s; hashes converted at `HASH_MONEY_VALUE = 1e6 / 4` = $250,000 per hash, the Sell-for-Money rate):
  - Node mode, from `production` and the formula ratio: level `+1` → `prod × (L+1)/L`; RAM ×2 → `prod × 1.035^(2R−1) / 1.035^(R−1)`; cores `+1` → `prod × (C+6)/(C+5)`. Gain = new − current.
  - Server mode: level `(L+1)/L`; RAM ×2 → `× 1.07` (log2 term +1); cores `+1` → `(1+C/5)/(1+(C−1)/5)`; ramUsed ratio unchanged. Cache: gain 0 money (capacity only) — cache is bought only by the overflow rule in § 7.4 step 3, never by payback.
  - New node: production of a level-1 RAM-1 core-1 node scaled by the observed multiplier `m = prod_i / formula(L_i,R_i,C_i)` of node 0; with zero nodes, use the formula with `m = 1` × `observation.hacknetMoneyMult` read from `ns.getPlayer().mults.hacknet_node_money` if available, else 1, and record `estimate: true` in the reason.
- **Payback hours** = `cost / gain / 3600`. `gain ≤ 0` → ineligible.
- **Eligible** iff `payback ≤ maxPaybackHours`.

### 7.2 Selection and cycle budget

- `spare = money − reserve`. If `spare ≤ 0` → no buys, reason `hold: money M below hacknet reserve R`.
- `cap = maxSpendShare × spare` (computed once from money at cycle start).
- Loop up to `maxBuysPerCycle`: pick the **cheapest** eligible candidate (tie → lower payback → lower node index → kind order level<ram<core<node); stop if `spent + cost > cap` or `money − spent − cost < reserve`; else append the action and re-derive that node's candidate in place (simulate the upgrade on the observed stats so the next pick sees the new cost from the game's cost formula — the decision uses the *observed* cost for the first buy of each node/kind and the formula projection thereafter, flagged `projected: true`).
- Execution re-checks every action against live money with `evaluateSpend({ balance: liveMoney, cost: liveCost, reserve: hacknet.reserve, label })` and against the cycle cap. For projected actions it re-reads the live cost first; if the live cost differs from the projection by > 1%, it stops the cycle (log `hacknet: projection drift`).

### 7.3 Execution errors (`execute.ts`)

- Buy returns `false` / `-1` / throws → log at warn `hacknet: <kind> node=<i> cost=<c> failed: <detail>`, stop the cycle; next tick re-observes.
- Never more than `maxBuysPerCycle` writes per tick.

### 7.4 Hashes (server mode only; no-op in node mode)

Order each tick, independent of the buy pause:
1. **Overflow guard:** if `hashes ≥ hashSellThreshold × capacity` and `capacity > 0`, call `spendHashes("Sell for Money", "", n)` with the smallest `n` such that `hashes − n·cost < threshold × capacity` (cost via `hashCost("Sell for Money", 1)`; flat 4). Exactly at the threshold counts as overflow (`≥`).
   > **Amendment 2026-11-28 (orchestrator, after H3 eval):** the sell-down target is `min(hashSellThreshold × capacity, capacity − hashRate × secondsUntilNextEvaluation)` (floored at 0), so one evaluation interval of production always fits below capacity; the trigger uses the same target. Hashes produced between evaluations must never be lost to the cap when one interval's production is < capacity (criterion 4, anti-scenario 6). If one interval's production ≥ capacity, sell everything sellable and log `hacknet: hashes: capacity < one interval of production` (the cache rule, step 3, is then the only remedy). Acceptance A6's setup must assert `hashesWasted === 0`.
2. **Ordered list (resolved for this tick):** skip entries whose `when` condition does not hold. For `when: "bladeburnerActive"` use the main status signal `bladeburnerActive`, derived by the orchestrator from `/data/bladeburner.json` (`state === "running"` **and** `inDivision === true`; a running-status failure with `inDivision: false` is not active); `bladeburnerInactive` applies otherwise. For `targetFrom: "currentTarget"`, use the main status signal `economyTarget` when fresh (absent or older than `hacknet.signalMaxAgeMs` falls back to no target), resolved every orchestrator tick from the current observation's best rooted eligible economy server (same target scoring as the money phase; a stale or absent signal is never used, and hostnames are never invented); when no target exists, report `unavailable "<upgrade>": no current economy target` once and skip the entry. For each remaining entry in order: while `hashCost(upgrade) ≤ hashes` and (`maxLevel` unset or `getHashUpgradeLevel(upgrade) < maxLevel`), spend one (with the resolved `target` when present) — at most `maxBuysPerCycle` spends per tick in total. When an entry is unaffordable, **stop the list for this tick** (strict priority: a lower entry never jumps ahead of an unaffordable higher one). When an entry is capped (`maxLevel` reached), continue to the next entry. If `spendHashes` returns `false` / throws or the entry is unavailable, report it **once** with `skipping to lower-priority entries`, skip the rest of that entry, and continue with lower-priority eligible entries using the resolved list and live hash reads (an unaffordable new head still stops the list; `maxBuysPerCycle` still caps total calls). The default policy is `[{upgrade:"Exchange for Bladeburner Rank", when:"bladeburnerActive", maxLevel:1}, {upgrade:"Exchange for Bladeburner SP", when:"bladeburnerActive"}, {upgrade:"Increase Maximum Money", targetFrom:"currentTarget", when:"bladeburnerInactive", maxLevel:1}, {upgrade:"Reduce Minimum Security", targetFrom:"currentTarget", when:"bladeburnerInactive"}]`. The leading `maxLevel: 1` caps keep each branch's second entry reachable under strict priority; operators can change caps or replace `hacknet.hashSpend` wholesale in `/data/config.json` or a preset overlay.
   `Sell for Money` is overflow-only by default and is spent from the ordered list only when the operator explicitly includes it as a cash goal. An uncapped higher-priority entry keeps strict priority over lower entries; use `maxLevel` to rotate to lower entries.
3. **Cache:** if after steps 1–2 `capacity < hashCost` of the first list entry that is not capped (the list can never afford its head), the cheapest cache upgrade becomes a candidate in § 7.2 with payback computed as if it were worth one head-entry purchase. (Rare; covered by one unit test.)
If every entry is capped or the list is empty, step 2 does nothing; the overflow guard alone keeps hashes below capacity.

### 7.5 Contracts (`run.ts`)

Per cycle (worker loop):
1. BFS from `home` via `scan`; for each host `ls(host, ".cct")`, sorted by host then filename (deterministic order).
2. For each file not in `skipped`: read `type` (`getContractType`). Unknown type (not in `SOLVERS` or not in `getContractTypes()`) → add to `skipped` with `reason: "unknown type <T>"`, log at warn, **never call `attempt`**.
3. If `getNumTriesRemaining < contracts.minTriesRemaining` → skip (logged).
4. `getData`, run solver. Solver throws → skipped `solver error: <msg>`, error log, no attempt.
5. `attempt(answer, file, host)`:
   - non-empty string → success; log `contracts: solved <type> on <host>/<file> reward="<reward>"`; count it.
   - `""` → wrong answer; log at **error** `contracts: WRONG answer <type> <host>/<file> — solver defect`; add to `skipped` (never re-attempted).
   - throws (format error) → skipped `format error: <msg>`, error log.
6. Write `/data/contracts.json`. One summary line per cycle: `contracts: cycle scanned=N attempted=A solved=S failed=F unknown=U`.

At most one `attempt` per contract per cycle; a contract is attempted at most once across its lifetime unless it is not in `skipped`. Multiple `.cct` files on one host are handled in filename order.

### 7.6 Logging (C3)

Every hacknet buy/hold/pause/hash spend and every contract attempt/skip prints one line naming the rule and threshold, e.g. `hacknet: buy level node=3 cost=1.2e5 payback=1.8h≤4h spent=3.1e5/cap=2.5e6 reserve=1e7`. Lines go to `ns.print` (the `tail main.ts` / `tail contracts/worker.ts` channel); `tprint` only if `logging.tprintDecisions` and the line is a decision summary, matching existing stock behaviour.

### 7.7 Status telemetry

`status.hacknet = { mode, count, max, productionPerSec, hashes, hashCapacity, lastReason, boughtThisTick }` in `/data/status.json`. Contracts telemetry lives in `/data/contracts.json` (§ 6).

## 8. Design Direction And Auth

No UI surface in this run; `phases/03-visuals.md` is skipped (recorded). `docs/design.md` governs the future React UI; the status/contract JSON shapes in § 6–7.7 are the forward-compatible inputs for U4. **Auth flow:** not applicable — the suite runs inside the game with no accounts; there are no API endpoints and no database (state is game files under `/data/` only).

## 9. Success Criteria

1. **A4 reserve (property):** over ≥ 200 fast-check seeds of fuzzed node sets, money, multipliers and configs, after any cycle `liveMoney ≥ hacknet.reserve`, total cycle spend ≤ `maxSpendShare × (startMoney − reserve)`, every executed buy had `payback ≤ maxPaybackHours`, no at-max upgrade was attempted, ≤ `maxBuysPerCycle` writes.
2. **Selection:** unit tests show cheapest-eligible ordering and each tie-break, and that an expensive short-payback item is not bought before a cheaper eligible one.
3. **Pause:** with `savingFor` set, zero hacknet buy calls and a `paused: saving for` line; hash overflow selling still occurs.
4. **Hashes:** a simulated 24 h server-mode run with the fake never has `hashes > capacity`; strict ordered priority and `maxLevel` caps hold; default goal-aware priority resolves Bladeburner vs current-target economy entries, refuses no stale/invented target, reports unavailable/refused entries once without blocking lower entries, and node mode makes zero hash calls.
5. **A5 solvers:** for all 30 types, ≥ 50 seeded instances each from the committed fixture `packages/suite/src/testing/data/contracts-v3.0.1.json`, the solver's answer is accepted by the type's equivalence check (§ 13). The registry key set equals the 30 pinned names.
6. **Unknown/wrong:** unknown type → `attempt` never called, skip logged; `""` result → contract never re-attempted in later cycles; format throw → skipped, no crash.
7. **Integration:** a test through `runOrchestrator` with the fake NS shows, in one tick, hacknet buys, the `hacknet: decision` print line, and `status.hacknet` in `/data/status.json`; a second test shows `main.ts` launching `contracts/worker.ts` when RAM allows and logging when it does not.
8. **RAM boundary:** a static test over the bundled `game-upload/main.js` (or the source import graph from `main.ts`) proves no `codingcontract` reference reaches `main.ts`.
9. **Config:** schema/validator tests reject an unknown `hashSpend[].upgrade`, a targeted upgrade without exactly one of `target`/`targetFrom`, `target` on non-targeted entries, unknown `when` values and out-of-bounds numbers; all three presets load (C4).
10. **Sim:** `npm run test:sim` BN1 run with hacknet enabled finishes < 120 s, ends with ≥ 1 node bought, and reserve never breached.
11. All existing gates stay green: `npm run typecheck && npm test && npm run test:acceptance && npm run lint && npm run format:check`.

## 10. Test Layers

| Layer | Status | Notes |
|---|---|---|
| Unit (vitest `unit`) | live | strategy, selection, hash ordering, solvers, scan, config |
| Property (`prop`) | live | criterion 1, fixed seed list |
| Integration (`integration`) | live, fake NS | criterion 7 via `runOrchestrator` and `runContractsOnce` |
| Sim (`sim`) | live, fake NS | criterion 10 + the 24 h hash run |
| Acceptance | live | existing 17 must still pass; no new acceptance fixture required |
| E2E surface | **library/CLI** — no browser UI. Interaction probing = running the npm gates and `node tools/push.mjs --dry-run` to confirm the new entrypoint bundles. Playwright Layer 2: **skipped** (no UI in this run). |
| Live game | **mocked** because CI has no game (K3); the fake NS implements exactly the § 3 calls and throws on any other. |

Tests share no mutable state outside per-test fake instances; eval may run in parallel.

## 11. Out of Scope

- Changing the batcher to avoid Hacknet-Server RAM (Hacknet Servers are script hosts; the batcher may use their RAM and lower hash output). Recorded as a known risk; a later run may exclude `hacknet-server-*` hosts.
- Hash upgrades' downstream effects (corp/bladeburner/study) — we only spend; we do not model benefits.
- Choosing contract rewards (not possible in v3.0.1).
- `createDummyContract` usage outside tests.
- UI, bridge changes, BN-specific Hacknet strategies, Formulas.exe-based math.
- Visual artifacts (no UI).

## 12. Known Risks

| Risk | Mitigation |
|---|---|
| Fake formula diverges from game | Constants and formulas copied from cited v3.0.1 files; unit tests pin known values from the source (e.g. level-1 node prod = 1.5 × mult). |
| Main RAM grows (~0.5 GB per hacknet function, ≈ 8 GB) | Use only § 3 calls; record measured `getScriptRam("main.ts")` delta in the job journal via `push --dry-run` output if available. |
| Pause starves Hacknet in long saving phases | User decision; overflow selling still runs; logged each tick so it is visible. |
| Contract fixtures tautological | Fixtures are generated by running the game's own `generate` + `getAnswer` from pinned source, not by our solvers (§ 13). |
| `/tmp` source disappears | The fixture JSON is committed; the generator tool records the source path and git tag in the file header. |

## 13. Fixture Oracles

- **Hacknet:** the fake's `hacknet` namespace implements the v3.0.1 cost and production formulas (`Hacknet/formulas/HacknetNodes.ts`, `HacknetServers.ts`, `data/Constants.ts`), limits, `Infinity` at max, server-mode detection by `maxNumNodes`, and hash upgrade costs from `HashUpgradesMetadata` (`cost + costPerLevel × level`, Sell for Money flat 4). Unknown hacknet calls throw.
- **Contracts:** `tools/gen-contract-fixtures.mjs <path-to-bitburner-src>` (dev tool, not shipped) imports each type's `generate`/`getData`/`getAnswer`/`numTries` from the pinned source with a seeded `Math.random`, emitting ≥ 50 instances per type to `packages/suite/src/testing/data/contracts-v3.0.1.json` with header `{ source: "bitburner-src v3.0.1", generatedAt, seed }`. Equivalence per type: exact deep-equal for single-answer types; set-equality (order-insensitive) for "Sanitize Parentheses in Expression", "Find All Valid Math Expressions", "Generate IP Addresses"; for "Proper 2-Coloring of a Graph" a validity check (empty array iff reference is empty, else every edge endpoints differ) since many colorings are valid; "Square Root" compares as BigInt string. If the generator cannot execute the game source directly, the job may transcribe `generate`/`getAnswer` into the tool verbatim with a per-function citation — never derive fixture answers from our solvers.

## 14. Pinned Build Details (readiness follow-ups, job `dbb8fca4`)

1. **`savingFor` derivation.** `decidePhase` (`orchestrator/decide.ts:450`) is the single place that computes it: it already calls `planProgression`; extend its `Decision` construction to set `savingFor` from the plan. For the `unaffordable` case, `decide.ts` calls the planner's exported `evaluateNextAugmentation(observation, config, ledger)` (`progression/planner.ts:91`) to read `name` and `augmentation.price` — never parse `nextGoal`. If `evaluateNextAugmentation` is not exported, export it (an export-only change to `planner.ts`, no behaviour change, is permitted). `withHacknet` reads `decision.savingFor`; it never recomputes it.
2. **Config loading for the worker.** Move `mergeConfig` from `packages/suite/src/main.ts:17` into a new `packages/suite/src/config/load.ts` (re-exported from `main.ts` for compatibility). Both `main.ts` and `contracts/worker.ts` import it; the worker reads the same game-side `config.json` path `main.ts` reads.
3. **Node mode hash reads.** `observeHacknet` calls `maxNumNodes()` first; when it is `Infinity` (node mode) it sets `hashes = 0, hashCapacity = 0, hashUpgradeLevels = {}` **without** calling `numHashes`/`hashCapacity`/`getHashUpgradeLevel`/`hashCost`/`spendHashes`, and skips cache costs. Criterion 4's "zero hash calls" counts calls on the fake.
4. **Non-game constants.** `hacknet.projectionDriftTolerance` (number, default 0.01, bounds 0–0.5) is added to config (§ 5 table). Algorithmic constants inside solvers that are part of the problem definition (e.g. IP octet 0–255, Hamming parity bit positions) live in a named `PROBLEM_CONSTANTS` object in `contracts/solvers/constants.ts` with a per-entry source citation. The C1 scanner (`tests/unit/c1-suite-threshold-literals.test.ts`) flags literals compared with or assigned to quantity names (money|ram|time|cost|reserve|cap|…), allowing only `0`, `1`, `100`; a file opts out with the `@c1-allow-thresholds` pragma, and a test pins exactly which files use it. Exactly two new files may carry the pragma: `hacknet/types.ts` (`GAME_CONSTANTS`) and `contracts/solvers/constants.ts` (`PROBLEM_CONSTANTS`); the pinning test is updated to list them.
5. **Cost formulas.** `GAME_CONSTANTS` transcribes, with citations, `HacknetNodeConstants` and `HacknetServerConstants` from `Hacknet/data/Constants.ts` (base costs, multipliers, max values; listed in the research note) and the `calculate*UpgradeCost` / `getCostOfNextHacknet*` formulas from `Hacknet/formulas/*.ts` and `HacknetHelpers.tsx`. These are used for projection only; the first buy of each kind always uses the live cost.
6. **Sim criterion 10 parameters.** Use the existing `sf4` BN1 fixture (`testing/fixtures.ts`) with the balanced preset and the existing sim tick budget; assert ≥ 1 node bought by the end and reserve never breached at any tick. If `sf4` never reaches $10m spare within budget, the test overlays `money` via the fixture's existing `money` overlay (`fixtures.ts:166`) to $20m at start — and says so in the test name.
7. **Contracts launch split.** `planContractsLaunch({ running: boolean, homeFreeRam: number, scriptRam: number }, config) → { launch: true } | { launch: false, reason }` is pure. `ensureContractsWorker(ns, config)` does the reads (`ps("home")`, `getServer("home")` max/used RAM, `getScriptRam("contracts/worker.ts")`), calls the planner, then `exec` or logs. It is invoked once per tick from `act.ts` after hacknet.
8. **Print/tprint split.** The first job adding log assertions changes the fake NS (`testing/fakeNs.ts:198, 611–614`) to keep `logs` (all lines, for existing tests) **and** add `printLogs` / `tprintLogs` per channel. Existing tests keep using `logs`; new tests assert on `printLogs`. No existing assertion changes.
9. **Fixture generator.** `tools/gen-contract-fixtures.mjs` runs with `tsx` against `/tmp/opencode/bitburner-src-3.0.1` (path argument). It stubs `Math.random` with a seeded PRNG (mulberry32, seed recorded in the file). If importing a contract module drags in un-stubbable game globals, the tool may transcribe that type's `generate`/`getData`/`getAnswer` verbatim (cited by file and line). The generated JSON is committed; tests never need `/tmp`.
10. **`withHacknet` placement.** `decide()` (`decide.ts:575`) becomes `withHacknet(observation, config, withStocks(..., decidePhase(...), options))`.
