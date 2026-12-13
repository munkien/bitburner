# Decomposition: Sleeves (A8)

Run: `.tenet/runs/2026-11-28-sleeves/`
Delivery: `autonomous` (spec front matter) · Model tier: `frontier` (interview § Model Tier Decision) → fewer, goal-oriented jobs · Standard mode
Spec: `spec.md` · Harness: `harness.md` · Scenarios: `scenarios.md` · Research: `research/`
Base: branch `tenet/2026-11-28-sleeves` at `6e88a68` (hacknet-contracts merged at `2fa3278`; budget zero-cost fix `4bb463b`)
Precondition for S3: the separate budget fix (`orchestrator/budget.ts` `evaluateSpend` allows cost 0 regardless of reserve; negative and non-finite costs are still refused) has landed (it did: commit `4bb463b`, present at `6e88a68`), because the sleeves zero-cost rule (spec § 7.5) relies on it. If it has not, S3 stops and reports it; S3 must not edit `budget.ts` itself.
Acceptance (red until S5): **already written** (phase 04 § 3), outside the jobs, at `6e88a68`:
- `tests/acceptance/sleeves.test.ts` has 38 tests: Scenarios 1–8, A1 (20 fixed seeds), A5, A7, A11 and A14.
- The placeholder `packages/suite/src/simulation/runSleevesScenario.ts` rejects with `not implemented until S3/S5`.
- All 38 tests fail red. 37 fail for the placeholder reason, and A7 fails because `main.ts` does not yet bundle `sleeves/launch.ts`.
- The three existing acceptance files stay green.

The placeholder's exported types are the driver contract. Jobs must not weaken any acceptance assertion; a genuine spec conflict is a blocking finding.

## DAG

```
S1 foundations (config + schema + presets + mirror + merge, NsPort.getResetInfo,
   sleeves/types.ts + GAME_CONSTANTS, fake sleeve world, C1/safety/coverage pins;
   moves the placeholder's interim types into sleeves/types.ts)
 │
S2 pure core (crime.ts, taskKey, config.ts resolveSleevesConfig, coordination.ts,
   strategy.ts phase table + manual state machine + spend plan)
 │
 ├────────────────────────────┐
S3 worker runtime             S4 main integration
 (observe, execute, state,     (launch.ts, act/loop/types wiring,
  status, run, worker,          status.coordination + status.sleeves,
  runSleevesScenario            push entry, RAM-boundary test)
  worker mode, prop test)
 │                            │
 └──────────────┬─────────────┘
                I1 integration checkpoint (report-only)
                │
                S5 final assembly (viaMain driver, 24 h sim, end-to-end
                   integration, acceptance green)
                │
                F1 final integration (report-only): all gates + full acceptance
```

**Concurrency:** S3 and S4 touch disjoint files and may run concurrently once S2 is done.
- S3 owns `sleeves/{observe,execute,state,status,run,worker}.ts`, `simulation/runSleevesScenario.ts` and its own tests.
- S4 owns `sleeves/launch.ts`, `orchestrator/{act,loop,types}.ts`, `tools/push.mjs` and its own tests.
- `orchestrator/ns.ts` and `testing/fakeNs.ts` are S1's. After S1 they change only if S3 or S4 finds a fake defect, and then only in S3 (S4 must report it, not patch the fake).

All other jobs are serial.

## Jobs

### S1 — Foundations (dev)

- **Depends on:** none
- **Deliverables:**
  - **Config:** the `sleeves` section exactly as spec § 5.1–5.2, including `phases.sync`, `phases.faction.maxSleevesOnPlayerFaction` and `covenant.memoryFloor`/`memoryCap`.
    - Files: `packages/config-schema/{schema.json,src/types.ts,src/defaults.ts,src/validate.ts,src/presets.ts}`, `packages/config-schema/presets/*.json`, mirrored in `packages/suite/src/config/{types,defaults}.ts`.
    - An explicit `sleeves` entry in `mergeConfig` (`packages/suite/src/config/load.ts:22-67`) with per-level merges, and wholesale replacement for `phases.order` and `bitnodeOverrides`.
    - Root `config.json` gets the balanced values.
    - Cross-field checks in `validate.ts`: `contractsRecoveredThreshold ≥ contractsLowThreshold` and `memoryFloor ≤ memoryCap`.
  - **Port:** `NsPort.getResetInfo(): ResetInfoView` in `orchestrator/ns.ts` (spec § 4.2, § 14.3).
  - **`sleeves/types.ts`:** `SleevePort`, `SleeveWorkerPort`, the observation/decision/state/status/coordination types (spec § 4.1, § 4.3, § 6, § 7.10), and `GAME_CONSTANTS` with the `@c1-allow-thresholds` pragma and per-entry citations (spec § 5.4).
  - **Fake NS sleeve world** (spec § 13 items 1–8) in `packages/suite/src/testing/fakeNs.ts`, plus fixture overlay fields in `testing/fixtures.ts`:
    - the `sleeve`, `bladeburner` (`inBladeburner`, `getActionCountRemaining`) and `gang` (`inGang`, `getGangInformation`) namespaces, plus top-level `getResetInfo`;
    - access and BN10 throws, the three faction throws, travel idles the sleeve;
    - process model, aug rules, Covenant costs, prestige;
    - counters and `mutate.setSleeveWorld / setSleeveTask / setResetInfo`.
  - **Pins:** the C1 pin list gains `src/sleeves/types.ts`, and the tree scan asserts `src/sleeves/strategy.ts` once it exists. `tests/unit/suite-safety-static.test.ts` scans `sleeves/**`. `tests/unit/harness-fake-ns-coverage.test.ts` lists the new members.
  - **Interim types:** move `TaskKey`, `SleevesStatus`, `SleevePhase` and `SleevesConfigOverlay` from the placeholder `simulation/runSleevesScenario.ts` into `sleeves/types.ts`. `SleevesConfigOverlay` becomes a `DeepPartial<Config["sleeves"]>`. The placeholder then imports and re-exports them, and still rejects. The acceptance file must keep loading and failing red for the same reasons.
- **Verification:**
  - Fake unit tests pin these source values:
    - Shoplift success 0.041 at stats 1 and int 0;
    - memory +1 at memory 1 costs 1e12, and memory 10 → 11 costs ≈ 1.195e12;
    - `getSleeveCost` gives 10e12 at n=0 and Infinity at n=5;
    - Powerhouse costs $2,400/s;
    - `purchaseSleeve` throws outside BN10;
    - `setToFactionWork` throws on a duplicate, the gang faction and a non-member, and returns false for an unoffered type;
    - travel idles the sleeve and charges $200k;
    - recovery idles at shock 0, synchro at 100;
    - prestige resets shock to 100 and sync to `max(memory,1)`.
  - Config tests cover SC7 (schema and validator side).
  - typecheck, `npm test`, lint and format pass.
  - The existing acceptance files stay green, and the new file loads red.
- **Gates:** `npm run typecheck`, `npm test`, `npm run lint`, `npm run format:check`.

### S2 — Pure core (dev)

- **Depends on:** S1
- **Deliverables** (all pure; no `ns`, no clock, no module state):
  - `sleeves/crime.ts`: the spec § 7.4.5 formulas.
  - `sleeves/tasks.ts`: `taskKey` (spec § 6.3).
  - `sleeves/config.ts`: `resolveSleevesConfig` (spec § 7.8).
  - `sleeves/coordination.ts`: `buildCoordination(observation, config, ledger, decision)` (spec § 4.3, `repFactions` built from `evaluateNextAugmentation` / `detectInvites` / `nextRepGoal`) and `readCoordination(statusText, now, maxAgeSec)`.
  - `sleeves/strategy.ts`: `decideSleeves(obs, config, context, state)`:
    - the manual state machine (spec § 7.3);
    - the phase table in fixed order: recovery → sync to target 50 → faction (rep target, `maxSleevesOnPlayerFaction`) > Bladeburner > crime / gym / travel, with every tie-break (spec § 7.4);
    - the write list and ordering (§ 7.4.6);
    - the spend plan: gym reservation → travel → augs cheapest-first → one Covenant buy in floor → sleeve → cap order, strict (spec § 7.5);
    - the next state.
- **Verification:**
  - **SC1:** the phase-table unit tests (every case listed in spec § 9.1, one test per tie-break). Expected crimes and `repFactions` come from cited tables or hand values in the test, never from the module.
  - **Manual state machine:** first sight, the idle rule, restart, expiry, reset marker.
  - **SC7:** the `resolveSleevesConfig` side, with exact warning text.
  - `buildCoordination` tests against real `decide()` output (spec § 14.6).
  - The spend-plan unit tests cover the floor → sleeve → cap order and the strict stop.
  - Each guard and tie-break test fails when its rule is deleted (state the mutation in the journal).
- **Gates:** typecheck, `npm test`, lint, format.

### S3 — Worker runtime (dev)

- **Depends on:** S2
- **May run concurrently with:** S4 (disjoint files)
- **Deliverables:**
  - `sleeves/observe.ts`: never throws; marks per-sleeve read errors.
  - `sleeves/execute.ts`:
    - live `evaluateSpend` against `sleeves.reserve`, the cap re-check, and a coordination re-read before the first purchase;
    - the vacate-before-take faction order and the faction conflict pre-check;
    - ≤ 1 task write per sleeve, ≤ 1 Covenant buy, `{success:false}` handling.
  - `sleeves/state.ts`: `SLEEVES_PATH`, parse/serialize, corrupt-file recovery, no deletion.
  - `sleeves/status.ts`: decision line and status summary.
  - `sleeves/run.ts`: `runSleevesOnce(ns, config, now)`.
  - `sleeves/worker.ts`: `runSleevesWorker(ns, { maxCycles?, now? })` + `main`, mirroring `contracts/worker.ts:26-65` and using `loadConfigFile`; exits on disabled or lost access.
  - `simulation/runSleevesScenario.ts`: replaces the placeholder, worker mode only (`viaMain` throws `not implemented until S5`).
- **Verification:**
  - **SC2:** a property test with ≥ 200 fixed committed seeds, covering all invariants including the Covenant order, each with a mutation check.
  - **SC3:** manual override through `runSleevesOnce` on the fake clock.
  - **SC5:** zero faction throws, and no Bladeburner call when the player is not in Bladeburner.
  - **SC6:** error resilience.
  - **The § 14.5 executor ordering test.**
  - The worker exit tests (disabled, unavailable, zero sleeves).
  - Acceptance tests Scenarios 1, 3, 4, 5, 7 and 8, plus A1, A5, A11 and A14, pass (the file is read-only).
- **Gates:** typecheck, `npm test`, `npm run test:props`, lint, format.

### S4 — Main integration (dev)

- **Depends on:** S2
- **May run concurrently with:** S3 (disjoint files)
- **Deliverables:**
  - `sleeves/launch.ts`:
    - `SLEEVES_WORKER_SCRIPT`, `hasSleeveAccess(view)`, pure `planSleevesLaunch`, `currentSleevesConfig(io, config)`;
    - `ensureSleevesWorker(ns, startupConfig)`, which never throws and returns `{ state, reason, pid? }`;
    - modelled on `contracts/launch.ts:36-151` (spec § 4.1).
  - **`orchestrator/act.ts`:** the call goes immediately after `ensureContractsWorker` (`:560`), under the `resetThisTick` guard (`:555-557`), and `ExecutionResult.sleevesLaunch?` is added.
  - **`orchestrator/types.ts`:** `Status.coordination?` and `Status.sleeves?`.
  - **`orchestrator/loop.ts`:** writes both fields in `buildStatus` (`:164`) when `sleeves.enabled`, and prints one `sleeves: unavailable …` line on a state change only.
  - **`tools/push.mjs`:** `ENTRYPOINTS` gains `sleeves/worker.ts`.
  - **`tests/unit/sleeves-ram-boundary.test.ts`:** modelled on `contracts-ram-boundary.test.ts` (spec § 9.9).
- **Verification:**
  - Launch unit tests cover the plan's refusals: disabled, unavailable, already running, script not on home, need/free RAM.
  - An act-launch test (pattern: `tests/unit/contracts-act-launch.test.ts`) covers the call order after contracts, no launch on a reset tick, and a mid-run disable picked up from `/data/config.json`.
  - **SC4:** zero `sleeve.*` calls over a BN1 `runOrchestrator` run, no worker exec, and status `unavailable` with the reason. `enabled:false` gives `disabled`.
  - **SC8:** the `main.ts` half (coordination and launch in `status.json`).
  - **SC9:** RAM boundary.
  - `node tools/push.mjs --dry-run` lists the worker.
  - Acceptance test A7 passes. Scenario 6 needs the `viaMain` driver and goes green in S5; S4 proves SC4 with its own `runOrchestrator` test.
- **Gates:** typecheck, `npm test`, lint, format, `node tools/push.mjs --dry-run`.

### I1 — Integration checkpoint: worker + main (integration_test, report-only)

- **Depends on:** S3, S4
- **Steps:**
  1. Run `npm run typecheck && npm test && npm run test:props && npm run lint && npm run format:check && node tools/push.mjs --dry-run`.
  2. Run `npx vitest run --config vitest.acceptance.config.ts tests/acceptance/sleeves.test.ts -t "Scenario [134578]|A1|A5|A7|A11|A14"`, plus the existing acceptance files.
- **Report:**
  - pass/fail per command and per test;
  - which Scenario 2 and 6 assertions still depend on `viaMain`;
  - blocking findings via `tenet_report_blocking_finding`.

  Do not fix code.

### S5 — Final assembly (dev)

- **Depends on:** I1
- **Deliverables:**
  - **`runSleevesScenario` `viaMain` mode:** drives `runOrchestrator` ticks over the same fake and clock, then the worker via `runSleevesOnce`, with `savingFor` / `repFactions` coming from real planner fixture state. Pattern: `runContractsScenario` `viaMain`.
  - **`tests/sim/sleeves.sim.test.ts`** (SC10): a 24 h BN10 run, 3 sleeves at shock 1 and sync 40, process model on, < 60 s. It asserts recovery → SYNCHRO → (gym →) crime, no ranked task before sync 50, income > 0, the reserve never breached, and ≤ 1 write per sleeve per evaluation.
  - **SC8:** the end-to-end integration test.
  - **Acceptance:** S2 and the rest of `tests/acceptance/sleeves.test.ts` go green.
  - **Findings:** any fix for an I1 finding inside the run's scope.
- **Verification:**
  - the full acceptance file passes;
  - `npm run test:sim` passes;
  - all gates pass.
- **Gates:** typecheck, `npm test`, `npm run test:props`, `npm run test:sim`, `npm run test:acceptance`, lint, format, `node tools/push.mjs --dry-run`.

### F1 — Final integration (integration_test, report-only)

- **Depends on:** S5
- **Steps:**
  1. Run every gate in harness § Testing: `npm run typecheck && npm test && npm run test:props && npm run test:sim && npm run test:acceptance && npm run lint && npm run format:check && node tools/push.mjs --dry-run`.
  2. Check that every acceptance test in `tests/acceptance/` passes (existing + sleeves).
  3. Confirm `git diff 9d2c782 --stat` touches no danger-zone path (harness § Danger Zones).
- **Report:** per-command results and any blocking findings. Do not fix code.

## Interface Contracts

### S1 → S2/S3/S4
- **`ResetInfoView`:** `{ currentNode: number; lastAugReset: number; lastNodeReset: number; ownedSF: ReadonlyMap<number, number> }` on `NsPort` and `SleeveWorkerPort`.
- **`SleeveWorkerPort`:** exactly the spec § 3.1 members (sleeve ×16, `bladeburner.inBladeburner` / `getActionCountRemaining`, `gang.inGang` / `getGangInformation`, `getResetInfo`, `getPlayer`, `read`, `write`, `fileExists`, `sleep`, `print`, `tprint`).
- **Types and constants:** `Config["sleeves"]` as spec § 5.1. `GAME_CONSTANTS` keys as spec § 5.4.
- **Fake handle additions:**
  - `mutate.setSleeveWorld({ bitNode, sourceFile10, sleeves, covenantMember, covenantSleevesBought, inBladeburner, contractCounts, gangFaction, karma, factions })`;
  - `mutate.setSleeveTask(i, taskKey)`;
  - `mutate.setResetInfo({ lastAugReset?, lastNodeReset?, prestige? })`;
  - `counters.{sleeveCalls, sleeveWrites, sleevePurchases, factionWorkThrows}`;
  - `fake.advanceSleeves(seconds)` (process model).

### S2 → S3/S4
```ts
decideSleeves(obs: SleeveObservation, config: ResolvedSleevesConfig,
  context: { now: number; money: number; coordination: SleevesCoordination | null },
  state: SleevesState): SleeveDecision
interface SleeveDecision {
  readonly assignments: readonly { sleeve: number; phase: SleevePhase; desired: TaskKey | null; write: SleeveWrite | null; reason: string }[];
  readonly writeOrder: readonly number[];          // sleeve indices, vacate-before-take
  readonly purchases: readonly SleevePurchase[];   // planned, in spend order; executor re-checks live
  readonly budget: { reserve: number; cap: number; plannedSpend: number };
  readonly paused: { reason: string } | null;
  readonly nextState: SleevesState;                // lastSet updated only after execution confirms success
  readonly configWarnings: readonly string[];
  readonly reason: string;
}
type SleeveWrite =
  | { call: "setToShockRecovery" | "setToSynchronize" }
  | { call: "setToCommitCrime"; crime: string }
  | { call: "setToFactionWork"; faction: string; workType: "hacking" | "field" | "security" }
  | { call: "setToGymWorkout"; gym: string; stat: "str" | "def" | "dex" | "agi" }
  | { call: "travel"; city: string }
  | { call: "setToBladeburnerAction"; action: "Field Analysis" | "Infiltrate Synthoids" };
type SleevePurchase =
  | { kind: "travel"; sleeve: number; city: string; cost: number }
  | { kind: "aug"; sleeve: number; aug: string; cost: number }
  | { kind: "memory"; sleeve: number; cost: number; tier: "floor" | "cap" }
  | { kind: "sleeve"; cost: number };
buildCoordination(observation: Observation, config: Config, ledger: Ledger, decision: Decision): SleevesCoordination
readCoordination(statusText: string | null, now: number, maxAgeSec: number): { coordination: SleevesCoordination | null; why: string | null }
resolveSleevesConfig(base: Config["sleeves"], bitNode: number): { config: ResolvedSleevesConfig; warnings: string[] }
taskKey(task: SleeveTask | null): TaskKey
```

### S3 → S5
```ts
runSleevesOnce(ns: SleeveWorkerPort, config: Config, now: number): SleevesCycle
runSleevesWorker(ns: SleeveWorkerPort, options?: { maxCycles?: number; now?: () => number }): Promise<{ cycles: number; state: SleevesState }>
runSleevesScenario(options: SleevesScenarioOptions): Promise<SleevesScenarioResult>   // shapes: scenarios.md
```

### S4 → S5
```ts
ensureSleevesWorker(ns, startupConfig: Config): SleevesLaunchResult  // { state: "disabled"|"unavailable"|"not-launched"|"launched"|"running"; reason: string; pid?: number }
// /data/status.json: Status.coordination?: SleevesCoordination; Status.sleeves?: { state; reason }
```

### File ownership (for concurrency and scope_conflict)

| Job | Owns |
|---|---|
| S1 | `packages/config-schema/**`, `packages/suite/src/config/**`, `config.json`, `orchestrator/ns.ts`, `testing/{fakeNs,fixtures}.ts`, `sleeves/types.ts`, `simulation/runSleevesScenario.ts` (type moves only), the C1, safety and coverage test files. `tests/acceptance/sleeves.test.ts` is read-only for every job except a documented, spec-backed correction. |
| S2 | `sleeves/{crime,tasks,config,coordination,strategy}.ts` + their unit tests |
| S3 | `sleeves/{observe,execute,state,status,run,worker,index}.ts`, `simulation/runSleevesScenario.ts`, prop and integration tests for the worker; `testing/fakeNs.ts` only for a documented fake defect; **ratified 2026-12-13:** additive optional `gangReadError` observation field in `sleeves/types.ts` (S1-owned, additive, no contract break) |
| S4 | `sleeves/launch.ts`, `orchestrator/{act,loop,types}.ts`, `tools/push.mjs`, launch, act and RAM-boundary tests; **ratified 2026-12-13:** `packages/suite/src/config/load.ts` (the keyed `phases.bladeburner` helper in S4 commit `3b38216` is required for A7/SC9 and is a behaviour-preserving ownership transfer from S1) |
| S5 | `simulation/runSleevesScenario.ts` (viaMain), `tests/sim/sleeves.sim.test.ts`, integration tests, acceptance-driven fixes in run scope |

## Critic applicability

| Critic | Applies to | parallel_safe |
|---|---|---|
| built-in `code_critic`, `test_critic` | every dev job (S1–S5) | defaults |
| `sleeve-spend-guard` | S1, S2, S3, S5 | false (runs tests and worktree mutations) |
| `sleeve-manual-coexistence` | S2, S3, S5 | false (same) |
| `sleeve-fake-fidelity` | S1, S3, S4, S5 | false (same) |
| global `stocks-risk`, `market-fidelity` | none: disable for this run | — |

The report-only checkpoints I1 and F1 get no run-scoped critics.
