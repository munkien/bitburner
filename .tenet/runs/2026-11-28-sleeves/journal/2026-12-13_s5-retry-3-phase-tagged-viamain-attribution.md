# S5 retry 3: phase-tagged viaMain error attribution

Root cause (round-3 code_critic): `runViaMain` decided main vs worker blame by checking whether `workerFailure` was set. Driver and fake work in the post-tick sleep (timeline / planner.apply / capture / clock / advanceSleeves) ran outside any wrapper, so a bad scenario input reached the loop's catch as "main crashed".

Change (`packages/suite/src/simulation/runSleevesScenario.ts`):
- `ViaMainPhase = "main_tick" | "worker_evaluation" | "driver_after_tick"`, `ViaMainPhaseFailure { phase, tick, evaluation, message }`, `ViaMainPhaseError` (message = `runSleevesScenario viaMain: tick N: <reason>`), and `viaMainPhaseReason`, which gives three distinct wordings. Only `main_tick` says "main crashed".
- A `phase` variable is set at each boundary. `inPhase(tag, body)` wraps the worker call once and every driver step once (including preparing instant 0 before main's first tick), tags the error and records the first failure. `onEvent` classifies a loop `exception` from the current phase, so it is "main crashed" only while the main-tick phase runs. The redundant `workerFailure` guard is removed.
- Kept: the restart-pause sleep rethrows the tagged failure, the coordination `stopWhen` check, early-stop/short-run checks, walletAdjustments and the 73.2 GB derived RAM.

Tests:
- new `tests/integration/sleeves-scenario-viamain-driver-failure.test.ts`: the exact repro `playerActions [{atSec:60, sleeve:7, task:'CRIME:Mug'}]` gives `tick 1: scenario driver failed after evaluation 0 (main did not crash): fake sleeve world: no sleeve 7` and asserts the message does not contain "main crashed". The instant-0 variant gives "before any worker evaluation".
- Mutation check: with HEAD's `runSleevesScenario.ts` restored, both new tests fail with `... tick 1: main crashed: fake sleeve world: no sleeve 7`.
- Unit tests pin the three wordings and that they differ. The main-crash and worker-failure integration tests are unchanged and green.

Gates: typecheck 0; npm test 1457/1457; test:props 15/15; test:sim 21/21; test:acceptance 67/67; lint 0; format:check 0; push --dry-run 0.
