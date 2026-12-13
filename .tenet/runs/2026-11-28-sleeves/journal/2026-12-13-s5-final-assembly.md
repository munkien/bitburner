# S5 final assembly: viaMain driver, 24 h sim, SC8 end to end, acceptance green

type: journal
job: S5 (decomposition.md)
created: 2026-12-13

## Deliverables

- `packages/suite/src/simulation/runSleevesScenario.ts`
  - Refactored into a shared recorder (sleeve writes, purchases, money, exec) plus two modes.
  - **`viaMain`**: one `runOrchestrator` tick per evaluation, using the production executor and launcher, on the same fake and clock. Inside the loop's post-tick `sleep`, the worker evaluation runs through `runSleevesOnce`, carrying `state` and `printedWarnings` forward. `mainTicks` adds main-only ticks.
  - **Coordination is never injected in viaMain.** The requested `repFactions` / `savingFor` / `playerFaction` are turned into planner fixture state:
    - each rep goal becomes a faction selling an augmentation at `targetRep`, with rep set to `currentRep`;
    - a goal that leaves the list is met, and its augmentation is installed;
    - a null-augmentation goal becomes `factions.repTargets`;
    - `savingFor` becomes a seller faction that is a member only while the saving is requested; its augmentation leads the priority and `keepReserve` makes it unaffordable.
    - Faction priority is the order of first appearance.
  - The driver throws on a requested state the real planner cannot produce: a pinned `playerFaction` it would not work, list order that is not planner order, a goal added mid-run or returning after it was met, or a changed goal or price.
  - New result field `moneyByEvaluation` (additive).
- `tests/sim/sleeves.sim.test.ts` (SC10)
  - Setup: 24 h, BN10, 3 sleeves at shock 1 / sync 40, process model, $1b, balanced.
  - Runs in about 1 s.
  - Observed trace: SYNCHRO at eval 12, gym (dex) at 179, crime from 180 (Shoplift → Mug → Homicide). Money went from $1e9 to $2.2e9.
- `tests/integration/sleeves-end-to-end.test.ts` (SC8)
  - Main tick: real-planner coordination, launch and exec once; then `runSleevesOnce` on the same fake. Checks the `/data/sleeves.json` § 6.1 / § 7.10 shape and exactly one decision line.
  - Stale coordination pauses spending and drops the faction phase; the next main tick clears it.
  - Too little RAM: `not-launched`, zero sleeve calls, no sleeves file.
- `tests/integration/sleeves-scenario-viamain.test.ts`: covers the driver's honesty checks.
- I1 non-blocking finding fixed: the ajv strict-mode warnings on the sleeves schema are gone. `"type": "object"` was added to the 9 `allOf` required-only subschemas in `packages/config-schema/schema.json`. This is semantically a no-op, because the `$ref` already forces an object. S1-owned file, edited under S5's "I1 finding in run scope".
- Numbers for the lint rule `no-threshold-literals` are in `testing/data/numbers.json`: `sleevesWorkerRam`, `sleevesScenarioHomeRam`, `sleevesScenarioKeepReserve`.

## Finding (spec subtlety, no assertion changed)

H3 sets `decision.savingFor` from the plan's unaffordable augmentation **only while money < price** (`decide.ts` `unaffordableAugmentation`, :308-322). Scenario 2 runs with $1e10 while saving for a $5e9 augmentation.

In viaMain, a requested saving therefore lowers the wallet to price − 1 at that evaluation. `money` is the starting wallet, and this is documented in the driver header. The acceptance assertions are unchanged.

## Gates (all pass)

| Gate | Result |
|---|---|
| `typecheck` | pass |
| `npm test` | 102 files / 1434 tests |
| `test:props` | 15 tests |
| `test:sim` | 20 tests, 41.6 s total |
| `test:acceptance` | 67/67, including all 38 sleeves tests |
| `lint` | pass |
| `format:check` | pass |
| `push --dry-run` | exit 0; 7 bundles, `sleeves/worker.ts` 98,364 B, `main.ts` 224,677 B |

The fake's `getScriptRam` for the worker is 73.4 GB, the spec estimate. It was not measured in-game.

### doctrine-drift: project/testing.md

- doctrine_file: project/testing.md
- current_claim: A8 (sleeves) is listed under the "Simulation" layer gates.
- observed_reality: A8 is gated by the unit phase-table test (SC1, `tests/unit/sleeves-strategy.test.ts`) plus the 24 h sim (`tests/sim/sleeves.sim.test.ts`) and acceptance.
- proposed_change: list A8 under Unit (phase-table gate) and Simulation (24 h BN10 sleeve sim), naming both test files.
