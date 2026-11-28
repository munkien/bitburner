---
delivery_mode: autonomous
---

# Spec: Bitburner v3 — Sleeves (A8)

Run: `.tenet/runs/2026-11-28-sleeves/`
Mode: Standard · Model tier: frontier · Delivery: autonomous
Interview: `interview.md` (clarity 0.85, passed, 2 rounds)
Research: `research/sleeve-api-v3.0.1.md` (pinned v3.0.1 source at `/home/munkien/.local/share/bitburner-src-3.0.1`) and `research/codebase-integration.md`
Citation note: codebase `path:line` references were re-checked at HEAD `9d2c782` on branch `tenet/2026-11-28-sleeves`, which was cut from the finished hacknet-contracts branch at `2fa3278`. Research notes were written at `4435fb6`, so where they disagree, this spec wins. The named symbol is authoritative if lines drift. Pinned game source: `/home/munkien/.local/share/bitburner-src-3.0.1`.
Precondition: **satisfied.** Run `2026-11-26-hacknet-contracts` has finished and merged, and this branch starts from it. The run builds on three pieces of that work:
- `Decision.savingFor` (H3): `packages/suite/src/orchestrator/types.ts:190-194, :255`; set only in `decidePhase`, `decide.ts:512`.
- H5's per-module worker-launch pattern: `packages/suite/src/contracts/launch.ts:36-151`, called from `orchestrator/act.ts:550-560`.
- H5's scenario driver `packages/suite/src/simulation/runContractsScenario.ts:190`.

## 1. Purpose

Add an always-on **sleeves** module that assigns every sleeve a task from a configurable phase table. The order is fixed at the front and configurable after it:
- shock recovery, then synchronize until the sync target (on by default, target 50);
- then the ranked phases: faction work for the progression plan's **rep-target factions** > Bladeburner support > crime.

Gym fills in only when the chosen crime's success requirement is unmet. The module obeys the game's faction rules (one sleeve per faction, never the gang faction) and allows at most one sleeve on the faction the suite has the player on. It also buys sleeve augmentations (shock 0 only) and, in BN10, Covenant memory up to a small floor, then new sleeves, then more memory. All spending sits under a module reserve, a per-cycle cap and the augmentation-saving pause. Sleeves the player reassigns by hand are left alone for a configurable window. Without sleeve access the module makes zero sleeve calls and reports why.

Requirement rows served: **A8** (gate: mock-ns sleeve test, where assignments follow the phase table), plus C1, C2, C3, C4 for config, spending and logging, and A15 (manual coexistence).

## 2. Tech Stack

Unchanged from the repo (verified in `package.json`): Node 22.22.3, TypeScript 7.0.2 (`tsc -b`), Vitest 5.1.1 (projects `unit|integration|sim|prop|bridge` + `vitest.acceptance.config.ts`), fast-check 4.10.3, esbuild 0.28.2 via `tools/push.mjs`, ajv 8.20.0, ESLint 10.15.0, Prettier 3.10.1. **No new dependencies.**

## 3. Game API Surface (v3.0.1) — the "API endpoints" of this run

No HTTP endpoints exist. The contract is the NS surface below. Full citations: `research/sleeve-api-v3.0.1.md`.

### 3.1 Worker script `sleeves/worker.ts` (the only script that touches `ns.sleeve`)

| Namespace | Calls used | RAM | Notes |
|---|---|---|---|
| `ns.sleeve` | `getNumSleeves`, `getSleeve`, `getTask`, `setToShockRecovery`, `setToSynchronize`, `setToCommitCrime`, `setToFactionWork`, `setToGymWorkout`, `travel`, `setToBladeburnerAction`, `getSleevePurchasableAugs`, `purchaseSleeveAug`, `getSleeveCost`, `purchaseSleeve`, `getMemoryUpgradeCost`, `upgradeMemory` (16) | 4 GB each = 64 GB | `purchaseSleeve`/`upgradeMemory` **throw outside BN10**. `setToFactionWork` **throws** on non-member, duplicate faction or gang faction, and returns false for an unoffered work type. `travel` idles the sleeve. |
| `ns.bladeburner` | `inBladeburner`, `getActionCountRemaining("Contracts", name)` | 0 + 4 GB | Counts are read only when `inBladeburner()` is true. A throw makes the counts unknown. |
| `ns.gang` | `inGang`, `getGangInformation` | 0 + 2 GB | `getGangInformation().faction` is read only when `inGang()` is true. |
| `ns` | `getResetInfo`, `getPlayer` (`money`, `factions`, `karma`), `read`, `write`, `fileExists`, `sleep`, `print`, `tprint` | 1 + 0.5 GB | `write` targets `/data/sleeves.json` only. |

Estimated worker static RAM is about 73 GB (`research/codebase-integration.md` § 7). The job measures it with `getScriptRam` on the fake (fixed table) and records the bundled figure in its journal.

### 3.2 `main.ts` additions

| Call | RAM | Purpose |
|---|---|---|
| `ns.getResetInfo()` | 1 GB | Access check: `currentNode === 10 \|\| (ownedSF.get(10) ?? 0) > 0` (= game `canAccessBitNodeFeature(10)`) |
| `ps("home")`, `getServer("home")`, `getScriptRam("sleeves/worker.ts")`, `exec` | already in `NsPort` | Launch the worker |

`main.ts`'s import graph must not reference `ns.sleeve`, `ns.bladeburner` or `ns.gang`. No call outside these tables may be added. The fake NS must implement exactly these names and throw `UnmockedNsCall` on any other.

## 4. Module Layout

### 4.1 `packages/suite/src/sleeves/`

- `types.ts`: `SleevePort`, `SleeveWorkerPort` (the § 3.1 subset), `SleeveObservation`, `TaskKey`, `SleeveAssignment`, `SleevePurchase`, `SleeveDecision`, `SleevesState`, `SleevesStatus`, `SleevesCoordination`, `ResolvedSleevesConfig`. Also `GAME_CONSTANTS` with the `@c1-allow-thresholds` pragma (§ 5.4).
- `observe.ts`: `observeSleeves(ns, now): SleeveObservation`, the only `ns.sleeve`/`bladeburner`/`gang` reader. It never throws. A failed per-sleeve read marks that sleeve `{ readError }`. A failed global read (`getNumSleeves`, `getResetInfo`, `getPlayer`) yields `{ unavailable: reason }`.
- `config.ts`: pure `resolveSleevesConfig(sleeves, bitNode): { config: ResolvedSleevesConfig; warnings: string[] }`, the per-BitNode override merge (§ 7.8).
- `crime.ts`: pure `crimeSuccess(person, crime, bitNode)`, `crimeRates(person, crime, bitNode)` → `{ success, moneyPerSec, karmaPerSec }`, `bestCrime(person, objective, bitNode)`. These are transcribed formulas (§ 7.4.5).
- `tasks.ts`: pure `taskKey(task)` (§ 6.3) and TaskKey parsing helpers.
- `strategy.ts`: pure `decideSleeves(obs, config, context, state): SleeveDecision`, where `context = { now, money, coordination: SleevesCoordination | null }`. No `ns`, no clock, no module state.
- `execute.ts`: `executeSleeves(decision, ns, config): SleeveExecution`, the only writer (task setters, travel, purchases). Every spend re-checks live money through `evaluateSpend` (`packages/suite/src/orchestrator/budget.ts:31-52`) against `sleeves.reserve`.
- `state.ts`: pure `parseSleevesFile(text)` → `{ state, warnings }` and `serializeSleevesFile(state, status)`. `loadSleevesState(ns)` and `saveSleevesState(ns, …)` are thin wrappers.
- `coordination.ts`: pure. `buildCoordination(observation, config, ledger, decision)` (used by `main.ts`). It imports only types plus the pure progression exports named in § 4.3, which reference no `ns`. Also `readCoordination(statusText, now, maxAgeSec)` (used by the worker).
- `status.ts`: pure `sleevesStatusSummary(...)` and `sleevesDecisionLine(...)`, mirroring `hacknet/status.ts`.
- `run.ts`: `runSleevesOnce(ns, config, now): SleevesCycle`, one evaluation. It loads state, observes, reads coordination, decides, executes, saves, and logs.
- `worker.ts`: game entry. It mirrors `contracts/worker.ts:26-65`: `runSleevesWorker(ns, { maxCycles?, now? })` loops `runSleevesOnce` and then `await ns.sleep(evalIntervalSec × 1000)`, and `main(ns)` calls it. It re-reads the config every evaluation through `loadConfigFile(ns)` (`config/load.ts:72-96`, hot config). It exits after writing a final status when the module is disabled or access is lost. `maxCycles` is for tests only.
- `launch.ts`: its own module, because H5's launcher is contracts-specific, not generic. It mirrors `contracts/launch.ts` one function at a time:
  - `SLEEVES_WORKER_SCRIPT = "sleeves/worker.ts"`;
  - a pure `planSleevesLaunch({ enabled, access, running, homeFreeRam, scriptRam }) → { launch: true } | { launch: false; state; reason }` (cf. `planContractsLaunch :36-60`, including its `scriptRam > 0` "not on home" refusal);
  - `currentSleevesConfig(io, config)`, which re-reads `/data/config.json` so a mid-run disable is respected (cf. `currentContractsConfig :74-85`);
  - an impure `ensureSleevesWorker(ns, startupConfig)` that never throws, stays quiet while the worker runs, and logs every refusal (cf. `ensureContractsWorker :92-151`).

  Extra over contracts: the access check `hasSleeveAccess(getResetInfo())` runs before `ps`, and a result record `{ state, reason, pid? }` feeds `status.sleeves`.
- `index.ts`: exports. `main.ts` may import only `launch.ts`, `coordination.ts` and type-only imports from `types.ts`.

### 4.2 Orchestrator integration (`main.ts` side)

- `NsPort` (`orchestrator/ns.ts`) gains `getResetInfo(): ResetInfoView` with `{ currentNode, lastAugReset, lastNodeReset, ownedSF: ReadonlyMap<number, number> }`. Nothing else is added.
- `act.ts` calls `ensureSleevesWorker(ns, options.config)` once per tick, immediately **after** `ensureContractsWorker` (`act.ts:560`) and under the same `resetThisTick` guard (`:555-557`; no launch on a tick that installs augmentations or destroys the BitNode). `ExecutionResult` gains `sleevesLaunch?: SleevesLaunchResult`, beside `contractsLaunch?` (`:111-112`). It never throws.
- `loop.ts` adds two fields to `/data/status.json` (type `Status`, `orchestrator/types.ts:161-181`; built by `buildStatus` `loop.ts:164`, written every tick at `loop.ts:286-297`). The launch record comes from `execution.sleevesLaunch`. Contracts does not put its launch result in `status.json`, so this is new.:
  - `coordination: SleevesCoordination | undefined`, from `buildCoordination(observation, config, ledger, decision)`, present when `sleeves.enabled`.
  - `sleeves: { state: "disabled" | "unavailable" | "not-launched" | "launched" | "running"; reason: string } | undefined`, from the launcher.
- The phase machine and `decide()` are unchanged. Sleeves is not a phase and adds no `with*` wrapper, because sleeve decisions are made in the worker.
- `tools/push.mjs` `ENTRYPOINTS` (`:31-38`, which already lists `contracts/worker.ts`) gains `{ source: "sleeves/worker.ts", gamePath: "sleeves/worker.ts" }`.

### 4.3 Coordination signal (pinned)

```ts
interface SleevesCoordination {
  readonly at: number;                    // = Status.updatedAt of the tick that wrote it
  readonly savingFor: { readonly name: string; readonly price: number } | null; // copy of decision.savingFor (spending pause only)
  readonly repFactions: readonly {                // member factions with an unmet rep goal, planner order
    readonly faction: string;
    readonly targetRep: number;
    readonly currentRep: number;
    readonly augmentation: string | null;         // the aug the goal is for; null for a config rep target
  }[];
  readonly playerFaction: string | null;          // faction of this tick's `workForFaction` action, else null
}
```

- `savingFor` copies `decision.savingFor` and is never recomputed. It now drives **only** the spending pause (§ 7.5), not faction choice.
- **`repFactions`** (user decision, 2026-11-28) are the factions the progression planner builds reputation with, for augmentations whose rep requirement is not yet met. They are computed in pure `buildCoordination` from existing exports. **No progression change and no `decide()` change** is needed:
  1. **Head:** if `evaluateNextAugmentation(observation, config, ledger)` (`progression/augmentations.ts:89-115`, exported via `progression/index.ts`) returns `state: "needs-rep"` with a non-null `faction`, that faction comes first. Its `targetRep` is the augmentation's `repRequirement`, as in the planner's own `needs-rep` branch (`progression/planner.ts:93-108`).
  2. **Queue:** then every faction in `detectInvites(observation, config).invited` order (`progression/factions.ts:36-49`, i.e. config priority, then name). Each has `goal = nextRepGoal(faction, observation, config, owned)` (`factions.ts:77-106`) with `goal.current < goal.target`. This is exactly the loop `pickWorkFaction` (`factions.ts:108-121`) runs, which feeds the planner's rep phase through `nextRepTarget` (`factions.ts:155-173`, `planner.ts:145-170`), except that it returns all goals instead of the first.
  3. `owned` = `observation.ownedAugmentations ∪ ledger.augmentations[].name`, the same set the planner builds at `planner.ts:146-151`.
  4. The list is filtered to `observation.factions[].isMember === true` (sleeves need membership) and de-duplicated, keeping the first occurrence.
  5. Without Singularity (`observation.factions = []`), the list is empty.
- Consequence (grounded in `decide.ts` `case "work"` → `repDecision`, `:379-385` and `:259-293`): when the plan is in its rep phase, the head of `repFactions` **is** the faction the suite puts the player on, so it equals `playerFaction`. Per the user decision of 2026-11-28 (§ 15.1 item 4), up to `phases.faction.maxSleevesOnPlayerFaction` (default 1) sleeves may work it. This lets a sleeve add rep to the planner's main target. The game has no rule against a sleeve sharing the player's faction (`NetscriptFunctions/Sleeve.ts:141-174`). With the setting at 0, the head is excluded and sleeves take the next unmet-rep factions. In the money and augments phases there is no `workForFaction`, so no faction is the player's.
- `playerFaction`: the `faction` of the first `workForFaction` action in `decision.actions` (`decide.ts:259-293`, unchanged at HEAD). The suite does not see manual player faction work (no `getCurrentWork` in `NsPort`, and adding it would cost 0.5 GB × the SF4 multiplier). This is recorded as Known Risk 3.
- Worker side: `readCoordination` parses `/data/status.json` and returns `null` when the file is missing, is unparseable, has no `coordination`, or is stale (`now − at > coordinationMaxAgeSec × 1000`). **`null` means: no faction phase (sleeves fall through to Bladeburner or crime) and spending paused**, with reason `paused: coordination unavailable (<why>)` (user-accepted default, § 15).

### 4.4 RAM budget (closes residual gap "RAM budget")

Every sleeve function costs 4 GB (`RamCostGenerator.ts:51, :396-419`), so the module runs in its own worker (~73 GB). `main.ts` grows by 1 GB (`getResetInfo`). Launch rule: the worker starts only when `sleeves.enabled`, access is true, no `sleeves/worker.ts` process runs on home, and home free RAM ≥ `getScriptRam("sleeves/worker.ts")`. Otherwise `status.sleeves = { state: "not-launched", reason: "need X GB, free Y GB" }` and it retries next tick. Until the worker starts, sleeves keep their game task. On a fresh BN10 that task is RECOVERY, which is what the table wants anyway (`Sleeve.ts(person):80-83`).

**Import boundary note:** `coordination.ts` imports `evaluateNextAugmentation`, `detectInvites` and `nextRepGoal` from `progression/`. `main.ts` already reaches these modules through `decide.ts`, so no new namespace references enter `main.ts`'s graph.

## 5. Config Schema

Add `sleeves` to `packages/config-schema/schema.json`, `packages/config-schema/src/{types,defaults,validate,presets}.ts` and `packages/config-schema/presets/*.json`. Mirror it in `packages/suite/src/config/{types,defaults}.ts` and add an explicit `sleeves` entry to `mergeConfig` (`packages/suite/src/config/load.ts:22-67`; the per-section entries are at `:31-54`). Nested objects merge per level. `phases.order` and `bitnodeOverrides` replace wholesale. The root `config.json` gains the balanced values. The sync tests `packages/config-schema/tests/types-sync.test.ts`, `tests/unit/config-type-parity.test.ts`, `tests/unit/main-entrypoint.test.ts` and `tests/unit/config-load.test.ts` keep passing.

### 5.1 Keys

| Key | Type | conservative | balanced (default) | aggressive | Bounds |
|---|---|---|---|---|---|
| `sleeves.enabled` | boolean | true | true | true | — |
| `sleeves.evalIntervalSec` | integer | 60 | 60 | 60 | 10–3600 |
| `sleeves.manualWindowSec` | integer | 1800 | 1800 | 1800 | 0–86400 |
| `sleeves.coordinationMaxAgeSec` | integer | 120 | 120 | 120 | 5–3600 |
| `sleeves.reserve` | number | 100_000_000 | 10_000_000 | 1_000_000 | ≥ 0 |
| `sleeves.maxSpendShare` | number | 0.05 | 0.10 | 0.25 | 0–1 |
| `sleeves.maxBuysPerCycle` | integer | 10 | 10 | 10 | 1–100 |
| `sleeves.phases.order` | array of `"faction" \| "bladeburner" \| "crime"` | `["faction","bladeburner","crime"]` | same | same | 1–3 items, unique |
| `sleeves.phases.shockThreshold` | number | 0 | 0 | 0 | 0–100 |
| `sleeves.phases.sync.enabled` | boolean | true | true | true | — |
| `sleeves.phases.sync.target` | number | 50 | 50 | 50 | 1–100 |
| `sleeves.phases.faction.enabled` | boolean | true | true | true | — |
| `sleeves.phases.faction.maxSleeves` | integer | 1 | 1 | 1 | 0–8 (total faction slots, one sleeve per faction) |
| `sleeves.phases.faction.maxSleevesOnPlayerFaction` | integer | 1 | 1 | 1 | 0–1 (the game allows only one sleeve per faction; 0 restores "never the player's faction") |
| `sleeves.phases.bladeburner.enabled` | boolean | true | true | true | — |
| `sleeves.phases.bladeburner.maxSleeves` | integer | 2 | 2 | 2 | 0–8 |
| `sleeves.phases.bladeburner.maxInfiltrators` | integer | 1 | 1 | 1 | 0–8 |
| `sleeves.phases.bladeburner.contractsLowThreshold` | number | 10 | 10 | 10 | ≥ 0 |
| `sleeves.phases.bladeburner.contractsRecoveredThreshold` | number | 20 | 20 | 20 | ≥ `contractsLowThreshold` (cross-field check in `validate.ts`) |
| `sleeves.phases.crime.karmaGoal` | number \| null | null | null | null | ≤ 0 when set |
| `sleeves.phases.gym.enabled` | boolean | true | true | true | — |
| `sleeves.phases.gym.location` | enum of the 5 gym names | `"Powerhouse Gym"` | same | same | `Locations/Enums.ts:6,13,32,36,54` |
| `sleeves.phases.gym.minCrimeSuccess` | number | 0.5 | 0.5 | 0.5 | 0–1 |
| `sleeves.phases.gym.maxStatLevel` | integer | 100 | 100 | 100 | 1–10000 |
| `sleeves.phases.travel.enabled` | boolean | true | true | true | — |
| `sleeves.augs.enabled` | boolean | true | true | true | — (order fixed: cheapest first) |
| `sleeves.covenant.enabled` | boolean | true | true | true | — |
| `sleeves.covenant.buySleeves` | boolean | true | true | true | — |
| `sleeves.covenant.memoryFloor` | integer | 10 | 10 | 10 | 1–100, ≤ `memoryCap` (cross-field check). Owned sleeves below this get memory before any new sleeve |
| `sleeves.covenant.memoryCap` | integer | 100 | 100 | 100 | 1–100. Memory is never upgraded at or above this. Above the floor, memory is bought only once no new sleeve is purchasable |
| `sleeves.bitnodeOverrides` | object keyed `"1"`..`"15"` → `SleevesOverride` | `{}` | `{}` | `{}` | § 5.2 |

There is no university key and no company key (out of scope, § 11). `sleeves.reserve` is the only reserve that binds sleeve spending. `spending.reserve` ($1t) and `hacknet.reserve` are ignored by this module, and no other module reads `sleeves.reserve`.

### 5.2 `SleevesOverride` (closes residual gap "malformed per-BitNode overrides")

The allowed keys are `enabled`, `reserve`, `maxSpendShare`, `phases` (deep partial, same per-key bounds), `augs` and `covenant`. Cadence, window and coordination keys and `maxBuysPerCycle` are **not** overridable. Schema: `bitnodeOverrides` has `patternProperties: { "^(1[0-5]|[1-9])$": SleevesOverride }` and `additionalProperties: false`. `SleevesOverride` and every nested object use `additionalProperties: false`, so `validateConfig` rejects any malformed override. In-game resolution is in § 7.8.

### 5.3 Karma goal key vs gang A6 (closes residual gap)

The karma target lives at `sleeves.phases.crime.karmaGoal` (default `null` = off). It is sleeves-local on purpose: A6 will own its gang settings under a future `gang.*` section, and this run adds no top-level key A6 could collide with. Typical operator value: `-54000` (`Gang/data/Constants.ts:27`). When A6 lands it may read this key or replace it. That is A6's decision, recorded in Out of Scope.

### 5.4 Game constants

`sleeves/types.ts` holds a cited `GAME_CONSTANTS` with the `@c1-allow-thresholds` pragma:
- the 12 crimes (time ms, money, difficulty, karma, success weights) from `Crime/Crimes.ts:6-260`;
- `MAX_SKILL_LEVEL 975`, `INT_CRIME_WEIGHT 0.025` (`Constants.ts:16, 50`);
- `BN_CRIME_SUCCESS_RATE = { 14: 0.4 }` with default 1 (`BitNode.tsx:1056`, `BitNodeMultipliers.ts:58`);
- `BN_CRIME_MONEY_ZERO = [8]` (`BitNode.tsx:775`);
- gyms with city, costMult and expMult (`LocationsMetadata.ts:36-41, 105-108, 294-297, 324-327, 376-379`) and base gym cost $120/s (`ClassWork.tsx:53-71`);
- `TRAVEL_COST 200e3` (`Constants.ts:28`);
- `COVENANT_FACTION "The Covenant"`, `MAX_MEMORY 100`;
- `GANG_KARMA_REQUIREMENT -54000` (for status text only);
- `BLADEBURNER_CONTRACTS ["Tracking","Bounty Hunter","Retirement"]`;
- `FACTION_REP_DIVISORS` (security 4.5, field 5.5; `reputation.ts:26-52`).

The C1 pin test (`tests/unit/c1-suite-threshold-literals.test.ts:80-90`) is updated to list `src/sleeves/types.ts`, and its tree-scan test also asserts `src/sleeves/strategy.ts`.

## 6. Durable State — the "database schema" of this run

There is no database. State is game files under `/data/` (allowed by `tests/unit/suite-safety-static.test.ts:36`).

### 6.1 `/data/sleeves.json` (written by the worker after every evaluation, `ns.write(path, json, "w")`)

| Field | Type | Constraints |
|---|---|---|
| `version` | `1` | Any other value → start empty, warn |
| `state.resetMarker` | `{ lastAugReset: number; lastNodeReset: number } \| null` | From `getResetInfo`. A change clears `state.sleeves` (§ 7.7) |
| `state.sleeves[]` | `SleeveRecord` | Index = sleeve number. Length ≤ observed `getNumSleeves()` (extra records dropped) |
| `SleeveRecord.lastSet` | `TaskKey \| null` | The last task the suite set **successfully** (setter returned true). `null` = never set |
| `SleeveRecord.lastSetAt` | `number \| null` | ms epoch |
| `SleeveRecord.manual` | `{ since: number; until: number; task: TaskKey } \| null` | Manual window (§ 7.3) |
| `SleeveRecord.rejectedWork` | `Record<faction, WorkType[]>` | Work types the game rejected (`false`) for that faction, cleared on reset |
| `state.bladeburnerInfiltrating` | `boolean` | Hysteresis memory for the contracts-low rule (§ 7.4.4) |
| `status` | `SleevesStatus` (§ 7.10) | Read by the future U4 panel; never read back by the decision |

A missing file means start empty (first-sight rules, § 7.3). A corrupt or non-JSON file means start empty, log `sleeves: state file unreadable — starting empty`, and add a status warning. The suite never deletes the file. A failed `write` logs a warning and carries the in-memory state to the next evaluation; the worker does not crash.

### 6.2 `/data/status.json` additions (written by `main.ts`)

`coordination` (§ 4.3) and `sleeves` launcher record (§ 4.2). Both fields are optional; absent when `sleeves.enabled` is false.

### 6.3 `TaskKey` (canonical task identity)

`TaskKey` is a string built by pure `taskKey(task: SleeveTask | null)` from identifying fields only (progress fields are ignored):

| `getTask` | TaskKey |
|---|---|
| `null` | `"IDLE"` |
| `RECOVERY` / `SYNCHRO` / `INFILTRATE` / `SUPPORT` | `"RECOVERY"` / `"SYNCHRO"` / `"INFILTRATE"` / `"SUPPORT"` |
| `CRIME` | `"CRIME:<crimeType>"` |
| `FACTION` | `"FACTION:<factionName>:<factionWorkType>"` |
| `CLASS` | `"CLASS:<location>:<classType>"` |
| `COMPANY` | `"COMPANY:<companyName>"` |
| `BLADEBURNER` | `"BLADEBURNER:<actionType>:<actionName>"` |
| unknown `type` | `"OTHER:<type>"` (treated as a non-null foreign task) |

## 7. Behaviour

### 7.1 Availability (closes residual gap "exact status fields for unavailable")

The cases are checked in this order, and the first match wins:
1. `sleeves.enabled === false`: `main.ts` does not launch the worker and `status.sleeves = { state: "disabled", reason: "sleeves.enabled is false" }`. A running worker sees it at its next evaluation, writes `status.state = "disabled"` and exits. Zero sleeve writes.
2. No access (`currentNode !== 10` and no active SF10): `status.sleeves = { state: "unavailable", reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=<n>, SF10=<lvl>)" }`. **Zero `ns.sleeve` calls anywhere** (the worker is never launched). One `sleeves: unavailable …` print line is written when the state changes, not every tick.
3. Access but the worker is not running: `not-launched` with the RAM reason, or `launched` on the tick `exec` returns a pid > 0. Once a `sleeves/worker.ts` process is seen in `ps`, the state is `running`.
4. Inside the worker, if `getResetInfo` shows no access (an override changed), or `getNumSleeves()` throws the access error: write `status.state = "unavailable"` with the reason and exit. `getNumSleeves() === 0` gives state `"running"` with `sleeves: []` and reason `no sleeves owned`, and no per-sleeve calls are made.

### 7.2 Cadence and write discipline

- One evaluation per `evalIntervalSec` (default 60 s). The worker loop sleeps between evaluations, and an evaluation never repeats inside the interval.
- **At most one task write per sleeve per evaluation** (`setTo*` or `travel`). A write happens only when the desired TaskKey differs from the live TaskKey.
- Purchases: at most `maxBuysPerCycle` per evaluation in total, and at most **one Covenant buy** (a +1 memory step or a new sleeve) per evaluation.
- Any throwing or false-returning sleeve call is logged at warn (`sleeves: <call> sleeve=<i> failed: <detail>`). That sleeve, or that purchase, is skipped for this evaluation and retried at the next one. There is no retry within an evaluation and the worker never crashes. A false return from `setToFactionWork` also appends the work type to `rejectedWork[faction]`.

### 7.3 Manual override and game-forced changes (closes residual gaps "distinguishing game-forced from manual" and "status fields for manual")

Each evaluation, for each sleeve `i` with a readable live task `live = taskKey(getTask(i))`:

1. **Reset first** (§ 7.7). If the reset marker changed, every record is cleared and treated as first sight.
2. **First sight** (no record, or `lastSet === null` and `manual === null`): if `live === "IDLE"` or `live === desired`, the suite adopts the sleeve (no manual window). Otherwise it opens a manual window: `manual = { since: now, until: now + manualWindowSec·1000, task: live }`, reason `pre-existing task`. This is conservative and respects whatever the player had set (user-accepted default, § 15.1).
3. **Game-forced:** `live === "IDLE"` is **never** treated as a manual change. Every game-initiated stop ends in idle (`research/sleeve-api-v3.0.1.md` § 4.1). The sleeve is reclaimed and assigned `desired` in this evaluation. Exception: inside an open manual window an idle sleeve stays untouched until `until` (conservative).
4. **Manual detected:** if `live !== "IDLE"`, `live !== lastSet`, and there is no open window, the suite opens a window with `task = live`.
5. **Manual changed again:** if a window is open and `live !== "IDLE"` and `live !== manual.task`, the window **restarts** (`since = now`, `until = now + window`, `task = live`).
6. **Window open:** zero writes and zero aug purchases for that sleeve. The sleeve still occupies its live faction or Bladeburner slot for conflict purposes (§ 7.4).
7. **Expiry** (`now ≥ until`): the window closes and the sleeve is reclaimed: `desired` is written in this evaluation (subject to § 7.2), and on success `lastSet = desired`.
8. **Unreadable sleeve** (`getTask` or `getSleeve` threw): phase `skipped`, no writes. If its record's `lastSet` is a FACTION or BLADEBURNER contract key, that faction or contract counts as occupied for this evaluation.

`manualWindowSec = 0` disables manual respect: every differing task is reclaimed at once.

### 7.4 Phase table assignment (pure `decideSleeves`)

Pool `P` = sleeves that are readable and not in an open manual window. Expired windows are already closed by § 7.3 step 7. Assignment runs in this fixed order. Each step removes the sleeves it assigns from `P`. "Incumbent" means the sleeve's live TaskKey already equals the task being assigned.

#### 7.4.1 Recovery
Every sleeve in `P` with `shock > phases.shockThreshold` gets `RECOVERY`. With the default threshold 0, any sleeve whose shock is above 0 recovers. Recovery stops itself at 0 and the next evaluation reassigns the sleeve.

#### 7.4.2 Synchronize (if `phases.sync.enabled`, the default; user decision 2026-11-28)
Every remaining sleeve (shock ≤ threshold) with `sync < phases.sync.target` (default 50) gets `SYNCHRO`. This happens **before any ranked phase**: no faction, Bladeburner, gym or crime task is assigned to a sleeve until its sync reaches the target. Synchronize stops itself at 100 (`SleeveSynchroWork.ts:18`). For a target below 100, the next evaluation at or past the target reassigns the sleeve, and the suite's write is what ends SYNCHRO.

Interactions:
- Aug purchases still need only shock 0 (§ 7.5), so they can happen during sync.
- Sync raises the karma and exp share (`SleeveCrimeWork.ts:46`, `Work.ts:17-25`), so `karmaGoal` becomes effective at full rate.
- Duration: at player int 0, sync rises 0.001/s (`SleeveSynchroWork.ts:13-19`), so the default 1 → 50 takes ≈ 13.6 h, or 10 → 50 ≈ 11.1 h once the memory floor of 10 is bought (§ 7.5). Together with recovery (≈ 18.5 h), that is ≈ 30–32 h before a fresh sleeve earns. Sync resets to `max(memory, 1)` on every augmentation install (`Sleeve.ts(person):253`), so the sync stage repeats after each reset, shortened by memory.

#### 7.4.3 Faction (if `"faction"` is in `phases.order` and `phases.faction.enabled`)
- **Eligible factions** = `coordination.repFactions` in planner order (§ 4.3; the rep-target factions, user decision 2026-11-28), minus `coordination.playerFaction` **only when** `maxSleevesOnPlayerFaction === 0` (default 1: the player's faction stays eligible and takes its single slot like any other faction), minus the gang faction (always) (`inGang() ? getGangInformation().faction`), minus factions that will still be occupied after this evaluation's writes (a manual-window sleeve whose live task is FACTION on it, or a skipped sleeve whose live or last-set task is FACTION on it; a sleeve in `P` that is being moved off a faction frees it, see § 7.4.6), minus factions whose three work types are all in `rejectedWork`. The rest are kept in coordination order. With no coordination or an empty `repFactions`, the eligible set is empty and the phase is skipped. Those sleeves fall through to Bladeburner and then crime. `savingFor` does not affect this phase.
- **Slots:** the first `phases.faction.maxSleeves` eligible factions in `repFactions` (planner) order, one sleeve each (game rule, `NetscriptFunctions/Sleeve.ts:152-164`). The `playerFaction` slot counts as that faction's single slot and toward `maxSleeves`. With the defaults (`maxSleeves 1`, `maxSleevesOnPlayerFaction 1`) in the rep phase, the one faction sleeve joins the player on the planner's main target.
- **Sleeve choice per slot (tie-break for contested faction slots):**
  1. an incumbent working that faction;
  2. otherwise the sleeve in `P` with the highest faction score for its best non-rejected work type;
  3. ties go to the lowest index.
- **Work type:** the argmax of the simplified rep score among non-rejected types. Ties follow the order `field > security > hacking`. Scores, with the common factors faction_rep, favour, int bonus and shock dropped (`reputation.ts:16-52`; share bonus taken as 1):
  - hacking `= (hack + int/3)`
  - security `= 0.9 × (str + def + dex + agi + hack + int) / 4.5`
  - field `= 0.9 × (str + def + dex + agi + cha + hack + int) / 5.5`
- Factions never trigger gym. No faction task has a stat requirement in v3.0.1 (`Sleeve.ts(person):418-442`).

#### 7.4.4 Bladeburner (if `"bladeburner"` is in `order`, `phases.bladeburner.enabled`, and `inBladeburner()`)
- **Capacity** `k = maxSleeves − (sleeves outside P whose live task is BLADEBURNER or INFILTRATE)`, floored at 0. Manual Bladeburner sleeves count toward the cap.
- **Sleeve choice (tie-break for contested Bladeburner slots):**
  1. incumbents (live BLADEBURNER or INFILTRATE), lowest index first;
  2. then the sleeves in `P` with the **lowest best-crime $/s** (least opportunity cost), ties to the lowest index.
- **Contracts low** (closes residual gap "contracts-low threshold"): `m = min(getActionCountRemaining("Contracts", c))` over the three contracts.
  - When `state.bladeburnerInfiltrating` is false: infiltrate iff `m < contractsLowThreshold` (default 10).
  - When it is true: stay infiltrating iff `m < contractsRecoveredThreshold` (default 20). This hysteresis band stops flapping.
  - Unknown counts (the call threw) mean no infiltration, with reason `contract counts unavailable`.
  - Grounding: natural growth is about 0.5 per contract per minute (`Bladeburner.ts:1386-1393`). One infiltrator adds 0.5/min to every contract and operation, and `n` infiltrators add `√n/2` (`Bladeburner.ts:1253-1258`), so returns diminish.
- **Tasks:** when infiltrating, the first `maxInfiltrators` chosen sleeves (default 1; an incumbent infiltrator first) get `INFILTRATE` (`setToBladeburnerAction(i, "Infiltrate Synthoids")`). The rest get `BLADEBURNER:General:Field Analysis` (`setToBladeburnerAction(i, "Field Analysis")`).

#### 7.4.5 Crime (always the final fallback, even if `"crime"` is omitted from `order`)
- **Objective:** karma iff `phases.crime.karmaGoal !== null && player.karma > karmaGoal`; otherwise money.
- **Rates per crime** `c` for the sleeve's own `skills` and `mults` (`getSleeve`):
  - `success = min(1, (Σ w·skill + 0.025·int) / 975 / difficulty × mults.crime_success × BN_CRIME_SUCCESS_RATE[bn] × (1 + int^0.8/600))` (`Crime.ts:120-136`)
  - `moneyPerSec = money × mults.crime_money × success / (time/1000)` (the BN `CrimeMoney` factor is common to every crime and omitted; `Work/Formulas.ts:58-79`)
  - `karmaPerSec = karma × success / (time/1000)` (sync is a common per-sleeve factor; `SleeveCrimeWork.ts:46`)
- **Choice:** `c*` = argmax of the objective rate. Ties go to the higher success, then to crime-table order. In BN8 (`BN_CRIME_MONEY_ZERO`) the money objective ranks by success alone, with the same tie-break. A BN8 override such as `{"8": {"phases": {"crime": {"karmaGoal": -54000}}}}` is the intended lever.
- **Gym rule** (closes residual gap "gym stat targets and choice"): if `phases.gym.enabled`, `success(c*) < gym.minCrimeSuccess` (default 0.5), and some combat stat `k ∈ {str, def, dex, agi}` with `weight_k(c*) > 0` has `skill_k < gym.maxStatLevel` (default 100), the sleeve trains the qualifying `k` with the largest weight (ties `str > def > dex > agi`) at `gym.location`. Otherwise it commits `c*`. Worked example: a fresh sleeve → `c*` = Shoplift (success 0.041) → trains dex at Powerhouse until dex + agi ≥ 24.4, then shoplifts (`research/sleeve-api-v3.0.1.md` § 6). Gym is blocked, and the sleeve commits `c*` with reason `gym skipped: <why>`, when:
  - spending is paused (§ 7.5);
  - the gym cost reservation does not fit the cycle budget (§ 7.5);
  - travel is needed but `phases.travel.enabled` is false.
- **Travel:** needed only when `getSleeve(i).city !== gym city` (crimes have no city requirement, `Sleeve.ts(person):192-195`). Travel costs $200k against the cycle cap and is the sleeve's single write this evaluation. The gym is set next evaluation, because travel idles the sleeve. The default Powerhouse Gym is in Sector-12, where sleeves start and reset (`Sleeve.ts(person):248`), so default travel is rare.

#### 7.4.6 Writes
For each sleeve, `desired` is compared with `live`, and a write happens only on difference. Write order within one evaluation:
1. writes for sleeves **leaving** a FACTION or BLADEBURNER-contract task;
2. all other non-faction writes in index order;
3. faction writes last.

This way a faction vacated in the same evaluation is free when the game checks other sleeves (`NetscriptFunctions/Sleeve.ts:152-164`). Before each `setToFactionWork`, the executor re-checks the target against the conflict set it decided with: member, not gang, and no other sleeve's decided-or-live task on that faction. If the check fails, it skips with reason `faction conflict` and never calls the setter.

### 7.5 Spending (closes interview spending decisions)

- **Pause:** zero purchases, zero travel and zero gym reservations when `coordination === null` or `coordination.savingFor !== null`. The reason line reads `paused: saving for <name> at <price>` or `paused: coordination unavailable (<why>)`. Task assignment still runs. While paused, gym degrades to crime.
- **Budget** (computed once from money at evaluation start): `spare = money − sleeves.reserve`. If `spare ≤ 0`, nothing is bought (`hold: money M below sleeves reserve R`). Otherwise `cap = maxSpendShare × spare`.
- **Zero-cost rule (user decision 2026-11-28):** a purchase or travel whose cost is exactly `0` is **always allowed**. No reserve blocks it (`sleeves.reserve`, `spending.reserve`), the saving and stale-coordination pauses do not block it, and it does not count against the cap. It still counts toward `maxBuysPerCycle`, the one-Covenant-buy limit and every non-money gate (shock 0 for augs, BN10 + Covenant membership, manual window). A negative, NaN or non-finite cost is always refused. This matches the separate fix that makes `evaluateSpend` (`orchestrator/budget.ts:31`) allow cost 0. The executor relies on that, and must not add its own `cost > 0` or `balance > reserve` precondition that would refuse a $0 buy. Every pause and refusal line elsewhere in this section applies to positive costs only.
- **Order of spend within one evaluation** (each item must satisfy `spent + cost ≤ cap`, `money − spent − cost ≥ reserve` and `count < maxBuysPerCycle`, and spending stops at the first item that does not fit, as strict priority):
  1. **Gym reservations:** `120 × costMult × evalIntervalSec` per sleeve assigned to gym (no backdoor discount, so it overestimates). This is not a purchase call, but it counts toward `spent` and `cap`. A sleeve whose reservation does not fit is reassigned to `c*`.
  2. **Travel** for sleeves that need it ($200k each).
  3. **Sleeve augmentations**, only if `augs.enabled`: candidates are `(sleeve, aug)` pairs from `getSleevePurchasableAugs` for sleeves with **shock === 0**, not in a manual window and readable. They are sorted by `cost` ascending, then sleeve index, then aug name. That is cheapest first across all sleeves. The game list does not filter by shock (`Sleeve.ts(person):90-171`), so the shock gate is enforced here.
  4. **Covenant (one buy at most per evaluation; user decision 2026-11-28, § 15.1 item 6).** The gate: `covenant.enabled`, `currentNode === 10` and `"The Covenant" ∈ player.factions`. Exactly one **chosen** buy is selected by this rule, first match wins:
     1. **Memory floor:** if any owned, readable sleeve has `memory < covenant.memoryFloor` (default 10), the chosen buy is a +1 memory upgrade for the cheapest such sleeve. That is the lowest memory, because step cost rises with memory, with ties to the lowest index. Cost comes from `getMemoryUpgradeCost(i, 1)`.
     2. **Else, new sleeve:** if `covenant.buySleeves` and `getSleeveCost()` is finite, the chosen buy is the next sleeve (the game sells them in sequence at `10^n × 10e12`, `SleeveCovenantPurchases.tsx:13-27`).
     3. **Else, memory to the cap:** the cheapest +1 upgrade among sleeves with `memory < covenant.memoryCap`, lowest memory first, ties to the lowest index.

     **Strict:** if the chosen buy does not fit the budget (or its cost is Infinity), Covenant spending stops for this evaluation and nothing cheaper is substituted. That means:
     - no new sleeve while an owned sleeve is below the floor;
     - no memory above the floor while a sleeve is purchasable.

     A sleeve bought this evaluation is first observed next evaluation, at memory 1, so it enters the floor rule then.
- **Executor live checks:** before every purchase or travel the executor re-reads `getPlayer().money` and calls `evaluateSpend({ label, balance: live, cost, reserve: sleeves.reserve })`. It also re-checks `spent + cost ≤ cap`. Before the first purchase of the evaluation it re-reads coordination (`readCoordination`) and aborts all purchases if a pause now applies (log `sleeves: purchase aborted — <reason>`). For `purchaseSleeve`/`upgradeMemory` it treats `{ success: false }` as a failure (log the game's message). Covenant calls are never made outside BN10, because they throw there (`NetscriptFunctions/Sleeve.ts:24-28`).
- **Costs:** costs are fixed within an evaluation. Aug cost is `baseCost`, and at most one Covenant buy (one memory step or one sleeve) happens per evaluation. No projection is needed.

### 7.6 Execution errors

- A setter returns false: log at warn, `lastSet` is unchanged, and the next evaluation re-decides. For a faction setter, the work type is recorded in `rejectedWork`.
- A setter throws: log at warn with the game's message and skip the sleeve. The thrower is never retried in the same evaluation.
- A purchase returns false, `{success:false}`, or throws: log, stop **purchases** for this evaluation (task writes are unaffected), and re-observe next evaluation.
- `runSleevesOnce` wraps the whole evaluation. An unexpected exception is logged at error as `sleeves: evaluation failed: <msg>`, written to `status.lastError`, and the worker sleeps and continues. It never crashes.

### 7.7 Sleeve count changes and resets (closes residual gap "sleeve count changing mid-run")

- `getNumSleeves()` is read every evaluation. Records for indices ≥ n are dropped, with a log line naming the dropped indices. New indices start as first sight; a newly bought Covenant sleeve is in RECOVERY with shock 100, so it is adopted.
- If the count shrinks between `getNumSleeves` and a per-sleeve call, the `Invalid sleeve number` throw is caught and that sleeve is skipped.
- When the reset marker changes (`getResetInfo().lastAugReset` or `lastNodeReset` differs from `state.resetMarker`), every record is cleared, including `rejectedWork` and manual windows, and `bladeburnerInfiltrating = false`. Rationale: prestige forces every sleeve to RECOVERY (`Sleeve.ts(person):228-256`), and this must not register as manual play.

### 7.8 Per-BitNode overrides, in game (closes residual gap "malformed overrides")

`resolveSleevesConfig(base, currentNode)` is pure and never throws:
1. `bitnodeOverrides` that is not an object: ignored, with warning `sleeves.bitnodeOverrides: not an object; ignored`.
2. Keys that are not an integer string 1–15: ignored, with a warning naming the key.
3. A value for the current BN that is not an object: ignored, with a warning.
4. A value that is an object: each leaf is checked against the § 5.1 bounds and type.
   - A valid leaf overrides the base.
   - An invalid leaf (wrong type, out of bounds, unknown key, or a non-overridable key) is dropped, with a warning naming the full path, e.g. `sleeves.bitnodeOverrides.8.phases.gym.minCrimeSuccess: 2 out of bounds 0–1; base value kept`.
   - `phases.order` must be a non-empty unique subset of the three names, or it is dropped.
   - The cross-field rules `contractsRecoveredThreshold ≥ contractsLowThreshold` and `memoryFloor ≤ memoryCap` are checked after the merge. If either fails, both values of that pair revert to base, with a warning.
5. Base values themselves are trusted as merged by `mergeConfig`. The same leaf validator is applied to the base `sleeves` block, so a hand-edited malformed base leaf falls back to the default, with a warning.

The warnings go into `status.configWarnings` and are printed once per distinct warning set, not every evaluation. `validateConfig` (schema) rejects the same inputs outright on the bridge and UI path.

### 7.9 Logging (C3)

There is one decision line per evaluation on the `print` channel of `tail sleeves/worker.ts`, e.g. `sleeves: decision sleeves=3 writes=1 buys=0 paused=no reason=…`. Every write, buy, hold, pause, skip and manual transition prints one line naming the rule and threshold. Examples:
- `sleeves: sleeve=0 crime "Shoplift" money/s=3.75e3 success=0.50≥0.50`
- `sleeves: sleeve=1 gym "Powerhouse Gym" dex (Shoplift success 0.04<0.50; dex 1<100)`
- `sleeves: sleeve=2 manual until <iso> (live CRIME:Mug ≠ last set CRIME:Shoplift; window 1800s)`
- `sleeves: sleeve=2 reclaimed (manual window expired)`
- `sleeves: buy aug "X" sleeve=0 cost=1.2e8 spent=1.2e8/cap=4.5e8 reserve=1e7`
- `sleeves: hold: paused: saving for Neurotrophic at 5e9`
- `sleeves: faction skipped: CyberSec is the gang faction`

`tprint` is used only if `logging.tprintDecisions` and only for the decision summary (existing convention).

### 7.10 `SleevesStatus` (in `/data/sleeves.json` `status`)

```ts
interface SleevesStatus {
  readonly at: number;
  readonly state: "running" | "unavailable" | "disabled";
  readonly reason: string;                       // non-empty for unavailable/disabled; last decision reason otherwise
  readonly bitNode: number;
  readonly numSleeves: number;
  readonly nextEvalAt: number;
  readonly paused: boolean;
  readonly pauseReason: string | null;
  readonly budget: { readonly reserve: number; readonly cap: number; readonly spent: number };
  readonly sleeves: readonly {
    readonly index: number;
    readonly phase: "recovery" | "synchronize" | "faction" | "bladeburner" | "crime" | "gym" | "travel" | "manual" | "skipped";
    readonly task: string;                       // live TaskKey
    readonly desired: string | null;             // null when manual/skipped
    readonly shock: number | null;
    readonly sync: number | null;
    readonly manualUntil: number | null;         // ms epoch, set iff phase === "manual"
    readonly manualRemainingSec: number | null;
    readonly reason: string;                     // rule + threshold
  }[];
  readonly purchases: readonly { readonly kind: "aug" | "memory" | "sleeve" | "travel"; readonly sleeve: number | null; readonly what: string; readonly cost: number; readonly ok: boolean }[];
  readonly configWarnings: readonly string[];
  readonly coordination: { readonly fresh: boolean; readonly ageSec: number | null; readonly savingFor: string | null; readonly repFactions: readonly string[]; readonly playerFaction: string | null };
  readonly lastError: string | null;
}
```

## 8. Design Direction and Auth

There is no UI surface in this run, and `phases/03-visuals.md` is skipped (recorded). `.tenet/project/design.md` governs the future React UI. `SleevesStatus` (§ 7.10) and `status.sleeves` are the forward-compatible inputs for the U4 sleeves dashboard. The manual state carries its remaining time and reason, matching design doctrine ("Name the threshold", "The player can always take over"). **Auth flow:** not applicable. The suite runs inside the game with no accounts, there are no network endpoints, and state lives in game files under `/data/` only.

## 9. Success Criteria

1. **A8 phase table (unit, the A8 gate):** table-driven tests of `decideSleeves` give each sleeve **exactly** the expected TaskKey for each of these cases:
   - recovery (shock 50 → RECOVERY, even at sync 10; shock 0 → not recovery);
   - sync, default on with target 50 (shock 0, sync 40 → SYNCHRO, even when a rep faction, Bladeburner and a better crime are available; sync 50 and sync 60 → next phase; `sync.target: 100` with sync 60 → SYNCHRO), and sync disabled (sync 40 → next phase);
   - faction for the rep target, with sleeves at shock 0 and sync ≥ 50 and `repFactions = [A, B]`:
     - `playerFaction = A` with defaults (`maxSleeves 1`, `maxSleevesOnPlayerFaction 1`) → one sleeve gets `FACTION:A:<best type>`, and none gets B;
     - `maxSleeves 2` → one sleeve on A and one on B, never two on A;
     - `maxSleevesOnPlayerFaction 0` → `FACTION:B:<best type>`;
     - `playerFaction = null` → `FACTION:A:<best type>`;
   - faction excluded when it is the gang faction (always), `playerFaction` with `maxSleevesOnPlayerFaction 0`, occupied by a manual sleeve, or has all types rejected → the sleeve falls to the next phase;
   - `repFactions = []` or coordination `null` → Bladeburner or crime; `savingFor` set with non-empty `repFactions` → the faction is still assigned (the pause affects spending only);
   - Bladeburner with `inBladeburner` true (≤ `maxSleeves`, incumbents kept, lowest-opportunity-cost choice) and false (none);
   - contracts low (`m = 5` → one INFILTRATE plus Field Analysis), hysteresis (`m = 15` keeps the current mode either way), recovered (`m = 25` → Field Analysis);
   - crime money argmax at three stat profiles: fresh → Shoplift; mid stats → the formula's argmax; and one profile that picks Homicide under the karma objective;
   - the gym rule (fresh → `CLASS:Powerhouse Gym:dex`; success ≥ 0.5 → crime; stat at `maxStatLevel` → crime; paused → crime);
   - travel (city ≠ gym city → travel only, then gym next evaluation);
   - `phases.order` permutations (bladeburner before faction);
   - each tie-break named in § 7.4 (one test each).

   The expected crimes are computed in the test from the cited formula table, and at least one case is checked by hand against `research/sleeve-api-v3.0.1.md` § 6 (Shoplift 0.041).
2. **Spending guards (property, fixed seeds):** at least 200 fast-check runs with a **fixed seed list** checked into the test. The runs fuzz sleeve counts (0–8), shock, sync, memory, stats, purchasable aug lists and costs (including $0 costs), money (including below reserve), BN (1–15, including 10 with and without Covenant), sleeves-from-Covenant count (0–5), coordination (fresh / stale / null / `savingFor` set), and config (reserve, share, maxBuys, memoryFloor, memoryCap, buySleeves). After `executeSleeves` against the fake, every run satisfies all of:
   - live money ≥ `sleeves.reserve` after every purchase or travel of positive cost;
   - every $0 purchase that passes the non-money gates (shock 0, BN10 + Covenant, not manual, buy limits) is executed, even below reserve, when paused or stale, or with `savingFor` set; a negative or non-finite cost is never executed;
   - total cycle spend (purchases + travel + gym reservations) ≤ `maxSpendShare × (startMoney − reserve)`;
   - zero positive-cost purchases when paused, stale or `savingFor !== null`;
   - zero aug purchases for sleeves with shock > 0;
   - zero Covenant calls outside BN10 or without Covenant membership;
   - at most one Covenant buy (memory step or sleeve) per evaluation;
   - no new sleeve bought while an owned, readable sleeve has `memory < memoryFloor` and that sleeve's upgrade is affordable within the budget;
   - no memory upgrade for a sleeve at or above `memoryFloor` while a new sleeve is purchasable (finite `getSleeveCost()` and `buySleeves`);
   - no memory upgrade at or above `memoryCap`;
   - strict: when the chosen Covenant buy does not fit, no other Covenant buy happens that evaluation;
   - ≤ `maxBuysPerCycle` purchases;
   - ≤ 1 task write per sleeve.

   Each guard has a mutation test: removing the guard makes at least one seed fail.
3. **Manual override (integration, fake clock):** a sleeve whose task is changed on the fake (`mutate.setSleeveTask`) to a non-idle task is marked manual for exactly `manualWindowSec`. Zero writes reach it. Its status shows `phase: "manual"` with `manualUntil` and `manualRemainingSec`. A second change at +10 min restarts the window (no reclaim at +30 min, reclaim at +40 min). At expiry the suite writes the phase-table task. Game-forced idles (recovery reaching shock 0, after which the next write is SYNCHRO; synchronize reaching 100; the contract count hitting 0; travel) are **not** marked manual and are reclaimed in the next evaluation. An aug-reset (changing `lastAugReset` with all sleeves → RECOVERY) produces zero manual windows.
4. **No-sleeves no-op:** with the fixture at BN1 and no SF10, a full `runOrchestrator` run of N ticks, plus a direct `runSleevesOnce` call, records **zero** `sleeve.*` calls on the fake's call log. `status.sleeves.state === "unavailable"` with a reason naming BN and SF10, nothing throws, and the worker is never `exec`ed. The same holds with `sleeves.enabled: false`, giving `state: "disabled"`.
5. **Conflicts never reach the game:** in every criterion-1 and criterion-2 run, the fake's `setToFactionWork` never throws. The fake implements the three v3.0.1 throws, and the test asserts that the fake recorded zero throws. `setToBladeburnerAction` is never called when `inBladeburner()` is false.
6. **Error resilience:** with the fake injecting a throw into `getTask(1)`, `setToCommitCrime(2)` and `purchaseSleeveAug`, the evaluation completes. Sleeves 0 and 3 still get their writes, the failures are logged at warn, the next evaluation retries, and the worker loop keeps running.
7. **Config:** schema and validator tests reject an unknown gym name, a `phases.order` with a duplicate or unknown entry, `contractsRecoveredThreshold < contractsLowThreshold`, `memoryFloor > memoryCap`, `maxSleevesOnPlayerFaction > 1`, a `karmaGoal > 0`, an override key `"16"` or `"x"`, and a non-overridable key inside an override. All three presets load (C4). `resolveSleevesConfig` unit tests cover every § 7.8 rule, never throw, and emit the specified warning text.
8. **Integration:** a `runOrchestrator` test with a BN10 fixture and enough home RAM shows, in order:
   - tick 1 writes `status.coordination` and `status.sleeves.state = "launched"`, and `exec("sleeves/worker.ts", "home", 1)` is called once;
   - with too little RAM: `not-launched` with the `need X GB, free Y GB` reason;
   - driving `runSleevesOnce` on the same fake reads that coordination, writes `/data/sleeves.json` with the § 6.1 and § 7.10 shape, and prints one `sleeves: decision …` line on the `print` channel.
9. **RAM boundary:** a static test `tests/unit/sleeves-ram-boundary.test.ts`, modelled on `tests/unit/contracts-ram-boundary.test.ts` (it builds `main.ts` with the same esbuild options as `tools/push.mjs`, plus a metafile), proves that no `sleeve`, `bladeburner` or `gang` namespace member reference reaches `main.ts`. It greps the bundle for `\.sleeve\b`, `\.bladeburner\b`, `\.gang\b` and the sleeve-unique names `getSleeve`, `setToShockRecovery`, `setToSynchronize`, `setToCommitCrime`, `setToGymWorkout`, `setToBladeburnerAction`, `getSleevePurchasableAugs`, `purchaseSleeveAug`, `getSleeveCost`, `purchaseSleeve`, `getMemoryUpgradeCost`, `upgradeMemory`, `getActionCountRemaining`, `getGangInformation`. It also proves the worker bundle *does* contain them, and that `main.ts` imports from `sleeves/` only `launch.ts`, `coordination.ts` and type-only `types.ts`. `node tools/push.mjs --dry-run` lists `sleeves/worker.ts`.
10. **Sim:** `npm run test:sim` runs a 24 h simulated BN10 scenario: 3 sleeves at shock 1 and sync 40 (so recovery and the sync to 50, about 2.8 h, both finish inside the window), the fake's sleeve process model on, $1b start, balanced preset. It finishes in < 60 s and shows recovery → SYNCHRO → (gym →) crime transitions, no ranked-phase task before sync reaches 50, total sleeve crime income > 0, reserve never breached at any write, and at most one write per sleeve per evaluation across the whole trace.
11. **Acceptance:** `tests/acceptance/sleeves.test.ts` (shapes in `scenarios.md`) passes. All existing acceptance tests stay green.
12. All existing gates stay green: `npm run typecheck && npm test && npm run test:acceptance && npm run lint && npm run format:check`, and `node tools/push.mjs --dry-run` exits 0.

## 10. Test Layers

| Layer | Status | Notes |
|---|---|---|
| Unit (`unit`) | live | `crime.ts` formulas, `decideSleeves` table (criterion 1), `taskKey`, manual state machine, `resolveSleevesConfig`, `readCoordination`, `planSleevesLaunch`, config schema |
| Property (`prop`) | live, fixed seed list | criterion 2 |
| Integration (`integration`) | live, fake NS + fake clock | criteria 3–6 and 8 through `runSleevesOnce` and `runOrchestrator` |
| Sim (`sim`) | live, fake NS | criterion 10 |
| Acceptance | live | `tests/acceptance/sleeves.test.ts` plus the existing files |
| E2E surface | **library/CLI**, no browser UI. Interaction probing = running the npm gates and `node tools/push.mjs --dry-run`. Playwright Layer 2: **skipped** (no UI in this run). |
| Live game | **mocked** because CI has no game (K3). The fake implements exactly the § 3 calls, faithful to v3.0.1 (§ 13), and throws on anything else. |

Each test uses its own fake instance; tests share no mutable state, so eval may run in parallel.

## 11. Out of Scope

- The U4 sleeves dashboard (UI surface). This run only produces its data (`/data/sleeves.json`).
- Full Bladeburner automation (A11): contracts, operations, Support main sleeve, Take on contracts, Recruitment, Diplomacy, Training, Regen, and city or chaos management. This run uses only Field Analysis and Infiltrate Synthoids.
- Gang automation (A6), including creating a gang and owning the karma target long-term (§ 5.3).
- University courses (user decision) and company work. No phase needs company work: crime and faction cover money and rep, and company rep has no consumer in the planner.
- Sleeve grafting, Stanek (ZOE is bought only if it shows up in `getSleevePurchasableAugs` and fits the budget like any other aug).
- Formulas.exe or `getBitNodeMultipliers` usage. The constants table is used instead.
- Reading the player's manual work through `singularity.getCurrentWork` (Known Risk 3).
- Visual artifacts (no UI).

## 12. Known Risks

| # | Risk | Mitigation |
|---|---|---|
| 1 | Worker RAM (~73 GB) may not fit home for a long time (early BN10, or HWGW batches filling home) | Launcher logs `not-launched` with numbers every tick, and sleeves keep their game task (RECOVERY by default). H5 added no home-RAM headroom rule (`contracts/launch.ts:53-58` only compares free RAM with script RAM), so sleeves uses the same simple rule. Splitting the worker is a future option, not this run's. |
| 2 | A sleeve shares the player's faction (allowed by default, § 15.1 item 4). This is legal in-game, but it takes the single faction slot, so a second unmet-rep faction gets no sleeve unless `maxSleeves ≥ 2` | User decision. The status lists `repFactions` and the slot choice. `maxSleevesOnPlayerFaction: 0` restores the old rule. |
| 3 | Manual player faction work is invisible (no `getCurrentWork`), so a sleeve may share the player's hand-picked faction | That is legal in-game (no such rule in v3.0.1). Documented. |
| 4 | Sync-first delays every earning task per reset at int 0: 1 → 50 takes ≈ 13.6 h (10 → 50 ≈ 11.1 h once the memory floor is bought), on top of ≈ 18.5 h recovery. Sync resets to `max(memory,1)` on install (`SleeveSynchroWork.ts:13-19`, `Sleeve.ts(person):253`) | User decision (target 50). Visible in status (`phase: "synchronize"`, sync value). The memory floor (10) shortens every later re-sync. |
| 5 | Aug purchase resets sleeve exp (`Sleeve.ts(person):215-225`), so crime success drops and the gym rule may re-trigger | Expected. The gym is bounded by `maxStatLevel` and the cap. |
| 6 | A player setting a sleeve idle by hand cannot be told apart from a game stop | Treated as reclaimable (§ 7.3 step 3). user-accepted default (§ 15.1). |
| 7 | Fake formula drift | Every constant and formula is cited. Fake unit tests pin source values (Shoplift success 0.041 at stats 1; memory +1 at memory 1 costs 1e12; sleeve cost 10e12; Powerhouse $2,400/s). |
| 8 | Coordination file race (status rewritten each second) | `ns.write(..., "w")` writes the whole file, and a JSON parse failure means `null` → paused, which is safe. The worker re-reads before purchases. |

## 13. Fixture Oracles — fake NS sleeve world (faithful to v3.0.1)

`packages/suite/src/testing/fakeNs.ts` gains namespaces `sleeve`, `bladeburner` (2 members) and `gang` (2 members), plus `getResetInfo`. Unknown members throw `UnmockedNsCall` (existing proxy, `:1792-1838`). State is seeded through new fixture overlay fields `{ bitNode, sourceFile10, sleeves[], covenantMember, inBladeburner, contractCounts, gangFaction, karma }`, and `mutate.setSleeveWorld / setSleeveTask / setResetInfo` drive the "player" and the game. Required behaviour, each pinned by a fake unit test:

1. **Access:** every `sleeve.*` throws the v3.0.1 message `You do not have access to the Sleeve API…` unless `bitNode === 10 || sourceFile10 > 0` (with an override field honoured as active level). `purchaseSleeve`/`upgradeMemory` throw `You must be in BitNode 10 to use this API.` unless `bitNode === 10`. Index outside `[0, n)` throws `Invalid sleeve number: <n>`.
2. **Tasks:** `getTask` returns the v3.0.1 shapes (§ 6.3 source fields, plus progress fields that advance). Each setter has its v3.0.1 return values and throws:
   - `setToFactionWork` throws for non-member, duplicate (another sleeve's current work) and gang faction, and returns false for an unoffered type. The fixture declares offered types per faction.
   - `setToGymWorkout` returns false for the wrong city or an unknown gym.
   - `travel` charges $200k, returns false when unaffordable, and **idles** the sleeve.
   - `setToBladeburnerAction` returns false when not in Bladeburner.
   - `setToCommitCrime` throws on an unknown crime name.
3. **Process model** (sim only, per simulated second, 5 cycles):
   - shock −0.0003/cycle in recovery and −0.0001/cycle otherwise (int 0);
   - recovery idles at 0 and synchro idles at 100;
   - crime completes every `time` ms, succeeding with a seeded RNG at the cited success chance, adding money to the player, and adding exp with shock scaling;
   - gym adds `expMult × shockBonus` exp/s and charges `120 × costMult` per second;
   - Bladeburner: contract counts fall when a sleeve does contracts (not used) and grow by the infiltration formula; a contract task idles at count < 1;
   - skills come from exp via the existing `testing/gameRules.ts` `calculateSkill`.
4. **Augs:** `getSleevePurchasableAugs` returns the fixture list regardless of shock (as the game does). `purchaseSleeveAug` returns false at shock > 0, when unaffordable, or when owned. On success it charges `baseCost`, resets that sleeve's exp to 0 and removes the aug from the list.
5. **Covenant:** `getSleeveCost` is `10^n × 10e12`, Infinity at n ≥ 5. `getMemoryUpgradeCost` follows the cited sum and gives Infinity past 100. The purchase calls return `{success:false, message}` without Covenant membership or when unaffordable. A successful sleeve purchase appends a new sleeve in RECOVERY at shock 100.
6. **Reset:** `mutate.setResetInfo({ lastAugReset })` with `prestige: true` applies the v3.0.1 `prestige()` effects to every sleeve (`Sleeve.ts(person):228-256`).
7. **Counters:** `counters.sleeveCalls`, `counters.sleeveWrites` (setters + travel) and `counters.sleevePurchases`, plus `counters.factionWorkThrows` (criterion 5).
8. **Script RAM:** `scriptRam["sleeves/worker.ts"]` is supplied by tests (no default), matching the existing "missing script is an error" rule (`fakeNs.ts:73`).

No tautological fixture: expected crime rankings in tests are computed from the cited table in the test file, never by calling `crime.ts`. Fake formulas are transcribed from source with per-line citations.

## 14. Pinned Build Details

1. **Worker config load:** `sleeves/worker.ts` calls `loadConfigFile(ns)` from `config/load.ts` (`:72-96`, reading `CONFIG_PATH` `:19`), like `contracts/worker.ts:38`. It then applies `resolveSleevesConfig(config.sleeves, resetInfo.currentNode)`.
2. **Time source:** `runSleevesOnce(ns, config, now)` takes `now` from the caller. The worker passes `Date.now()` and tests pass the fake clock. `decideSleeves` receives `now` in `context`, never reads a clock, and computes all manual-window arithmetic from it.
3. **`getResetInfo` in the port:** `NsPort.getResetInfo()` returns `ResetInfoView` (`ownedSF` as `ReadonlyMap<number, number>`), and the access predicate is a pure `hasSleeveAccess(view)` in `sleeves/launch.ts`. The worker's `SleeveWorkerPort` declares the same member.
4. **State/status write path:** `SLEEVES_PATH = "/data/sleeves.json"` is a named constant in `sleeves/state.ts`, so the safety scanner can trace it (`tests/unit/suite-safety-static.test.ts`). The safety and C1 scanners must scan `sleeves/**` and keep passing.
5. **Executor ordering test:** a unit test proves that when sleeve 0 leaves faction F and sleeve 1 takes F in the same evaluation, the fake sees sleeve 0's write before sleeve 1's `setToFactionWork` and does not throw.
6. **Status-file coupling:** `readCoordination` tolerates any extra fields in `status.json` and reads only `coordination`. `buildCoordination` is unit-tested against real `decide()` output from existing fixtures in three cases:
- a rep-phase tick: `repFactions[0] === playerFaction`, the head being the `workForFaction` faction;
- a tick with a second unmet-rep member faction, which appears at `repFactions[1]`;
- a `savingFor` tick (the H3 fixtures in `tests/unit/orchestrator-hacknet-decide.test.ts`).

Expected `repFactions` are derived in the test from the fixture's catalogue and config priority, not by calling `buildCoordination`'s helpers.
7. **Launcher placement:** `ensureSleevesWorker` runs in `act.ts` right after `ensureContractsWorker` (`act.ts:560`), skipped on `resetThisTick` (`:555-557`). `tests/unit/contracts-act-launch.test.ts` and `tests/unit/contracts-worker-launch.test.ts` are the patterns for `tests/unit/sleeves-act-launch.test.ts` and `sleeves-worker-launch.test.ts`.
8. **No module state:** the worker loop keeps only the parsed state object between iterations. That object is also persisted every evaluation, so a killed worker resumes from `/data/sleeves.json`.

## 15. Decisions (user, 2026-11-28)

### 15.1 Decisions

1. **Faction target = the progression plan's rep factions** (changed from `savingFor`). Sleeves work the factions the planner is building reputation with, for augmentations whose rep requirement is not yet met. The list is read through the existing exports `evaluateNextAugmentation`, `detectInvites` and `nextRepGoal` into `status.coordination.repFactions` (§ 4.3). The ranking is **faction (rep target) > Bladeburner > crime**. `savingFor` now only pauses spending. With no known rep faction, sleeves fall through to Bladeburner, then crime. The gang faction is never worked.
2. **Sync first.** After recovery reaches shock 0, each sleeve synchronizes to `phases.sync.target` before any ranked phase, gym or crime. `phases.sync.enabled` defaults to true. `karmaGoal` is unchanged, and aug buys still need only shock 0.
3. **Accepted defaults:**
   - shock threshold 0;
   - `maxInfiltrators: 1`;
   - a hand-set idle sleeve is reclaimed;
   - a first-sight non-table task gets a manual window;
   - stale coordination (> 120 s) pauses spending;
   - gym defaults: Powerhouse, 0.5 crime-success target, stat cap 100;
   - no augs for manual sleeves;
   - presets: conservative $100m / 5%, aggressive $1m / 25%.
4. **A — player's faction allowed.** At most `phases.faction.maxSleevesOnPlayerFaction` (default 1; 0 restores "never") sleeves may work `playerFaction`, so a sleeve helps the planner's main rep target. Faction slots follow `repFactions` order. The player's faction slot counts as that faction's single slot and toward `maxSleeves`. Every other faction still gets at most one sleeve, and the gang faction is never worked.
5. **B — sync target 50.** `phases.sync.target` defaults to 50 (bounds 1–100). The order is recovery → sync to 50 → ranked phases. At int 0 the sync stage takes ≈ 13.6 h from sync 1, or ≈ 11.1 h from the memory floor of 10.
6. **C — sleeves first, with a small memory floor.** There is one Covenant buy per evaluation, under the reserve, cap and saving/stale pauses:
   1. a +1 memory step for the cheapest owned sleeve below `covenant.memoryFloor` (default 10);
   2. else the next new sleeve, if one is purchasable;
   3. else the cheapest +1 memory step up to `covenant.memoryCap` (default 100).

   The rule is strict: an unaffordable chosen buy stops Covenant spending for that evaluation (§ 7.5).

### 15.2 Remaining notes (no decision needed)

- With the defaults (`maxSleeves 1`), the single faction sleeve joins the player on the main rep target in the rep phase. A second unmet-rep faction gets a sleeve only if `maxSleeves ≥ 2`.
- Reaching the memory floor costs about $9.75e12 per sleeve (memory 1 → 10, `Sleeve.ts(person):198-213`), which is close to the first new sleeve ($10e12). Under the strict rule, each owned sleeve below the floor delays the next sleeve purchase by its floor cost. A new sleeve itself enters below the floor (memory 1), so it is floored before the following sleeve is bought.

## 16. Proposed run-scoped critics

The prompts are written at `critics/{sleeve-spend-guard,sleeve-manual-coexistence,sleeve-fake-fidelity}.md`, and the coordinator registers them. Job ids refer to `decomposition.md` (S1–S5, report-only I1 and F1). Summary:
- **S1** foundations: config + schema + presets + mirror + merge; `NsPort.getResetInfo`; the fake sleeve world (§ 13); `GAME_CONSTANTS`; C1, safety and coverage pins.
- **S2** pure core: `crime.ts`, `tasks.ts`, `config.ts`, `coordination.ts`, `strategy.ts` with the manual state machine and spend plan.
- **S3** worker runtime: `observe.ts`, `execute.ts`, `state.ts`, `status.ts`, `run.ts`, `worker.ts`.
- **S4** main integration: `launch.ts`, act/loop/types status wiring, push entry, RAM-boundary test. It may run concurrently with S3.
- **I1** checkpoint: report-only.
- **S5** final assembly: `viaMain` driver, 24 h sim, end-to-end integration, acceptance green.
- **F1** final integration: report-only.

| id | focus | spec sections | applies to |
|---|---|---|---|
| `sleeve-spend-guard` | Every money path (aug, memory, sleeve, travel, gym reservation): `sleeves.reserve` via `evaluateSpend` on live money, the per-cycle cap including gym and travel, the pause on `savingFor`/stale coordination, the shock-0 aug gate, the BN10 + Covenant gate before Covenant calls, **Covenant order** (one Covenant buy per evaluation; memory floor first, cheapest sleeve, while any owned sleeve is below `memoryFloor`; then the next new sleeve; then memory up to `memoryCap`; strict: an unaffordable chosen buy stops Covenant spending; no new sleeve while a below-floor upgrade is affordable; no above-floor memory while a sleeve is purchasable), `maxBuysPerCycle`. Also: is the property test seeded, does it fuzz game state, and does each guard have a failing mutation? | § 5.1, § 7.5, § 7.6, § 9 SC2 | S1, S2, S3, S5 |
| `sleeve-manual-coexistence` | A15 fidelity and phase order: recovery → sync (to `sync.target`) → faction(rep target) > Bladeburner > crime, with `repFactions` built from the planner exports (§ 4.3), at most `maxSleevesOnPlayerFaction` sleeves on `playerFaction`, one sleeve per other faction, and the gang faction never; the TaskKey identity ignores progress fields; idle is never manual; the reset marker absorbs prestige; the window restarts on change; zero writes and buys inside a window; ≤ 1 write per sleeve; conflicts are resolved before `setToFactionWork`; vacate-before-take ordering; state survives a worker restart; corrupt state is recovered without deletion. | § 4.3, § 6, § 7.2–7.4, § 7.7, § 9 SC1, SC3, SC5 | S2, S3, S5 |
| `sleeve-fake-fidelity` | Fake sleeve world vs v3.0.1 source: the three faction throws, BN10-only Covenant throws, access-error text, travel idling, shock and sync stop rules, aug shock gate plus exp reset, cost formulas, and prestige effects, each with a citation and a pinned unit test. Also the RAM boundary: no `sleeve`/`bladeburner`/`gang` reference in `main.ts`'s graph. | § 3, § 4.4, § 13, § 9 SC4, SC9 | S1, S3, S4, S5 |
