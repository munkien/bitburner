# S5 retry 1: fail-loud viaMain driver, derived worker RAM, stronger sim

type: journal
job: S5 (decomposition.md), retry 1
created: 2026-12-13

## Blocking finding 1: viaMain fails loud (Iron Law 10)

`runSleevesScenario` viaMain now checks the `runOrchestrator` result and what main wrote on every tick.

- **`stopWhen`**, after every evaluation tick and before the worker runs: `coordinationMismatch(status, expected, now)`.
  - The coordination must exist, and `at` must equal `status.updatedAt` and the fake clock, so it is never stale.
  - `savingFor`, `repFactions` identity (faction, targetRep, augmentation, order) and `playerFaction` must equal the requested values.
  - `currentRep` must be in `[requested, targetRep)`. Reputation is game progress: the player's or a sleeve's faction work accrues it between the driver setting it and main observing it. The strict check found this as a real 1000 → 1000.3 drift.
  - With `sleeves.enabled` false, no coordination may be written.
  - On a mismatch the run stops and throws `tick N: <why>`.
- **`onEvent`** records the first `exception`. The watchdog's restart pause calls `sleep`, which throws `tick N: main crashed: <msg>` out of `runOrchestrator`, so the worker never evaluates on the previous tick's coordination.
- **After the run**, `mainRunFailure` throws on any of:
  - an exception;
  - `stoppedBecause` other than `maxTicks` (a watchdog or early stop);
  - fewer ticks than requested;
  - fewer worker evaluations than requested.
- **Wallet lowering for `savingFor` is now explicit.** H3 sets `savingFor` only while money < price (`decide.ts` `unaffordableAugmentation`), so this stays the mechanism. Every lowering is reported in the new additive result field `walletAdjustments` (`{evaluation, from, to, reason}`), and the stopWhen check proves the planner then emitted exactly that `savingFor`.
- **Tests:**
  - `tests/unit/sleeves-scenario-driver-checks.test.ts`: every mismatch and run-failure branch, with exact texts.
  - `tests/integration/sleeves-scenario-viamain.test.ts`:
    - a non-member requested goal throws at tick 0;
    - the wallet adjustment is recorded and asserted;
    - no adjustment when the wallet is already below the price.
  - `tests/integration/sleeves-scenario-viamain-crash.test.ts`: a real crash inside the `runOrchestrator` try block (`runSleevesOnce` mocked to throw on its 2nd call) rejects with `tick 1: main crashed: injected evaluation failure`.

## Blocking finding 2: worker RAM derived (73.2 GB, not 73.4)

From the v3.0.1 `RamCostGenerator.ts`, the total is 73.2 GB:

| Item | GB |
|---|---|
| base (:11) | 1.6 |
| 16 sleeve members × SleeveBase 4 (:51, :396-419) | 64 |
| `getActionCountRemaining` (:352) | 4 |
| `inBladeburner` (:335) | 0 |
| `getGangInformation` GangApiBase/2 (:276) | 2 |
| `inGang` (:273) | 0 |
| `getResetInfo` (:653) | 1 |
| `getPlayer` SingularityFn1/4 (:650) | 0.5 |
| `fileExists` (:621) | 0.1 |
| read/write/sleep/print/tprint | 0 |
| **Total** | **73.2** |

- `N.sleevesWorkerRam` is now 73.2, and its comment carries this derivation.
- `tests/unit/sleeves-worker-ram.test.ts` bundles the worker as push does. It requires the set of `ns.*` members in the bundle to equal the cited cost table exactly, and requires the table sum to equal `N.sleevesWorkerRam`, rendered as `73.20`.
- The e2e test now uses `N.sleevesWorkerRam` and pins "73.20 GB". The other launch, act and orchestrator tests were updated from 73.4/73.40 to 73.2/73.20.

## Test-critic notes

- **SC10 gym step pinned.** Each sleeve's first post-sync task is `CLASS:Powerhouse Gym:dex`, with at least one gym step before the first crime.
- **Status/tasks cross-check made robust.**
  - `statusByEvaluation` must have one entry per evaluation, 60 s apart.
  - The sync-first check uses the status's own `desired`, plus every write in an evaluation where the sleeve's sync was below target.
- **The reserve assertion can now fail.**
  - A new tight-wallet sim run uses reserve + $100k (cap $10k, below one $144k gym reservation). It asserts no gym task or write, at least one `gym skipped` reason, crime income, and that min(moneyTrace) ≥ reserve.
  - Mutation check: removing the strategy reservation gate together with the executor admit gates for gym makes it fail. Removing only the strategy gate does not, because the executor's cap and `evaluateSpend` checks still hold; that is defense in depth. The 24 h run also asserts that the balance really fell below the start.

## Gates

| Gate | Result |
|---|---|
| `typecheck` | pass |
| `lint` | pass |
| `format:check` | pass |
| `npm test` | 105 files / 1447 tests |
| `test:props` | 15 |
| `test:sim` | 21 |
| `test:acceptance` | 67/67 |
| `push --dry-run` | exit 0, 7 bundles |
