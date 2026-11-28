# Research: how a new always-on module plugs into the suite

Confidence: `[scanned-not-verified]`. Read from the working tree on 2026-11-28 at `4435fb6` (hacknet-contracts H3 committed). **The line numbers refer to that commit.** While this note was being written, the hacknet-contracts run was editing `orchestrator/{act,decide,loop}.ts` and `hacknet/*`, and lines have already shifted (for example `withHacknet` moved from `decide.ts:632` to `:648`). Treat the named symbol as the anchor and the line as a hint. H5 (contracts runtime) and H6/I1 are still pending (`.tenet/status/job-queue.md`). Every path is relative to the repo root.

## 1. The orchestrator pipeline (observe → decide → act → status)

| Stage | File | What hacknet and stocks do there |
|---|---|---|
| Port | `packages/suite/src/orchestrator/ns.ts:248-337` | `NsPort` is the only surface the orchestrator may call. Namespaces are typed from module files: `stock: StockPort` (`:312`), `hacknet: HacknetPort` (`:317`), `codingcontract: ContractPort` (`:324`), imported at `:144-146`. The comment at `:319-323` records that `codingcontract` must never be reached from `main.ts`'s import graph. |
| Observe | `packages/suite/src/orchestrator/observe.ts:173-244` | Gated per module by `ObserveOptions` (`:25-39`). Stocks go through `observeStocks` when `options.stocks.enabled` (`:213-221`) and hacknet through `observeHacknet` when `hacknet.enabled` (`:222-224`). The result is deep-frozen (`:41-50, :226`). A disabled module makes zero calls. |
| Observation type | `packages/suite/src/orchestrator/types.ts:88-123` | Optional fields `stocks?` and `hacknet?`. |
| Decide | `packages/suite/src/orchestrator/decide.ts:662-673` | `decide = withHacknet(obs, cfg, withStocks(obs, cfg, ledger, decidePhase(...), options))`. Each `with*` wrapper is pure and catches its module's exception, turning it into a zero-action decision with a reason (`withStocks :586-627`, `withHacknet :632-656`). |
| Saving signal | `decide.ts:498-503` (`decidePhase`), `:305-321` (`unaffordableAugmentation`), `:324-331` (`purchasedThisTick`). Type at `types.ts:189-193` (`SavingFor {name, price}`) and `types.ts:250-255` (`Decision.savingFor?`). | `savingFor` is computed in one place only, and always-on modules read it (`decide.ts:637-641`). It is set **only** for a purchase this tick, an `unaffordable` next augmentation, or the Red Pill farm. |
| Saving semantics | `packages/suite/src/progression/augmentations.ts:89-140` | `unaffordable` is `step.kind === "needMoney"`: the rep is already met and the money is short. `needs-rep` produces `phase: "rep"` with **no** `savingFor` (`packages/suite/src/progression/planner.ts:91-140`). |
| Player faction work | `decide.ts:259-293` (`repDecision`) | In the rep phase the decision carries a `workForFaction` action with `faction` and `workType: "hacking"` every tick. This is the only knowledge the suite has of the faction the player works for. `NsPort.singularity` has no `getCurrentWork` (`ns.ts:204-246`). |
| Act | `packages/suite/src/orchestrator/act.ts:534-541` | Hacknet runs after the phase actions. `refreshSpendState` (`:132-140`) re-reads live money first; then `executeHacknet(decision.hacknet, ns, config)` runs. The `ExecutionResult` carries `hacknet?` (`:108-109`). |
| Spend gate | `packages/suite/src/orchestrator/budget.ts:31-52` | `evaluateSpend({label, balance, cost, reserve})` refuses a non-finite or negative cost and refuses `balance − cost < reserve`. Hacknet passes `hacknet.reserve`, not `spending.reserve` (hacknet-contracts spec § 5). |
| Status | `packages/suite/src/orchestrator/loop.ts:94-105` (`hacknetStatusRecord`), `:158` (`buildStatus`), `:187-195` (`writeStatus` returns false rather than throwing), `:240-241` (one `hacknet: decision …` print line per evaluation), `:279-293` (status built and written **every tick**). `Status` type is at `types.ts:160-181`. Path `STATUS_PATH = "/data/status.json"` is at `packages/suite/src/orchestrator/ledger.ts:6`. |
| Loop cadence | `loop.ts:477, :515, :644-645`; `main.ts:35` | `main.ts` passes `tickDelayMs: 1_000`, so `status.json` is rewritten about once per second while `main.ts` runs. |

## 2. Separate-script precedent (contracts)

- The hacknet-contracts spec § 4.3 and § 14.7 define the pattern. A worker entry (`contracts/worker.ts`) imports only types and `config/load.ts`. `main.ts` launches it through a pure `planContractsLaunch({running, homeFreeRam, scriptRam}, config)` plus an impure `ensureContractsWorker(ns, config)`, called once per tick from `act.ts` after hacknet. The worker writes its own `/data/contracts.json`.
- **Status at HEAD `9d2c782` (hacknet-contracts merged):** H5 landed:
  - `contracts/{launch,run,scan,state,worker}.ts`;
  - `planContractsLaunch` / `currentContractsConfig` / `ensureContractsWorker` (`contracts/launch.ts:36-151`, contracts-specific, not generic);
  - the call in `orchestrator/act.ts:550-560` after hacknet, skipped on `resetThisTick`, result in `ExecutionResult.contractsLaunch` (`:111-112`; not written to `status.json`);
  - the worker loop `runContractsWorker` (`contracts/worker.ts:26-61`), which uses `loadConfigFile` (`config/load.ts:72-96`);
  - `runContractsScenario` (`simulation/runContractsScenario.ts:190`);
  - the RAM-boundary test `tests/unit/contracts-ram-boundary.test.ts`.

  Sleeves mirrors all of these (spec § 4.1–4.2, § 14).
- `tools/push.mjs:31-38` `ENTRYPOINTS` lists main, supervisor, the three HWGW workers and `contracts/worker.ts`. This run adds `sleeves/worker.ts`.
- RAM boundary precedent: hacknet-contracts spec § 9 criterion 8, a static test over the bundled `game-upload/main.js` or the import graph proving no `codingcontract` reference reaches `main.ts`.

## 3. Config: schema, presets, in-game mirror, merge

| Piece | File | Notes |
|---|---|---|
| JSON Schema | `packages/config-schema/schema.json` | `required` top-level list (`:16-17` ends with `"hacknet", "contracts"`). `hacknet` block at `:299+` with `additionalProperties: false`, per-key bounds and descriptions. |
| Types | `packages/config-schema/src/types.ts:175-187` (`Config`) | One interface per section. |
| Defaults | `packages/config-schema/src/defaults.ts:76-91` | Balanced values. |
| Validation | `packages/config-schema/src/validate.ts:59-70` | ajv compile plus cross-field checks (`stockRelationErrors :27-56`). Throws `ConfigError`. |
| Presets | `packages/config-schema/src/presets.ts:90-92`, `packages/config-schema/presets/{conservative,balanced,aggressive}.json` | `deepMerge` overlay (`merge.ts:9-23`; arrays replace, objects merge). |
| In-game mirror | `packages/suite/src/config/types.ts:178-190`, `packages/suite/src/config/defaults.ts:82-97` | The game cannot resolve workspace packages, so the suite carries its own copy. `defaults.ts` holds the `@c1-allow-thresholds` pragma (pinned in the C1 test). |
| In-game merge | `packages/suite/src/config/load.ts:88-132` | Lists every top-level key explicitly, so **unknown top-level keys are dropped** (`:95-96`). Each section shallow-merges over `DEFAULTS`; nested objects need explicit second-level merges (stocks `access`/`tuning` at `:106-111`; hacknet `hashSpend` replaced wholesale at `:112-118`). There is no ajv in the game: a malformed value inside a section passes through untouched, apart from the one reserve guard at `:121-130`. `CONFIG_PATH = "/data/config.json"` (`:85`), shared by every entry script (`:81-84`). |
| Sync tests | `packages/config-schema/tests/types-sync.test.ts:22-35`, `tests/unit/config-type-parity.test.ts:12-13`, `tests/unit/main-entrypoint.test.ts:6-22`, `tests/unit/config-load.test.ts` | Any new section must keep all four green. |
| Root config | `config.json` (hacknet block at `:80+`) | Gains the balanced sleeves values. |

Consequence for sleeves: `mergeConfig` must gain an explicit `sleeves` entry, with second-level merges for its nested objects and wholesale replacement for `phases.order` and `bitnodeOverrides`. Otherwise the whole `sleeves` key would be dropped as unknown.

## 4. Fake NS

- `packages/suite/src/testing/fakeNs.ts`: `createFakeNs(options)` (`:1780-1856`) wraps the methods and each namespace (`singularity, cloud, stock, hacknet, codingcontract`, `:1784-1790`) in Proxies. These record every call into `calls` (`:1807, :1838`) and throw `UnmockedNsCall` for any member that is not implemented (`:17-24, :1792-1794`).
- Options are at `:65-76` (`fixture`, `clock`, `fs`, `scriptRam`, `onExec`). Test-only setters live on `mutate`; uncounted reads on `peek`. Counters for asserted calls are at `:141` (hash calls, hacknet writes).
- Print and tprint go to separate channels, `printLogs`/`tprintLogs` (`:300-313`). That is the H1 split from hacknet-contracts spec § 14.8.
- The singularity namespace throws `SingularityAccessError` without SF4 (`:31-36`). That precedent is the model for a sleeve namespace that throws the v3.0.1 access message without SF10/BN10.
- Fixtures: `packages/suite/src/testing/fixtures.ts`. `FixtureKind = "fresh" | "sf4" | "fuzzedBalance" | "crashLoop"` (`:37`), `money` overlay (`:166-168`), `sourceFile4` flag. **There is no BitNode number or SF10 field yet.** The sleeve world must be added as fixture/mutate state.
- Coverage pin: `tests/unit/harness-fake-ns-coverage.test.ts:13-14` asserts that the fake implements every method the suite depends on.

## 5. Safety and C1 scanners

- `tests/unit/c1-suite-threshold-literals.test.ts`. Quantity terms are `money|ram|time|msec|security|rep|favor|cost|price|cap|reserve|thread|balance|hackinglevel` (`:29-30`) and only `0, 1, 100` are allowed (`:39`). The opt-out pragma `@c1-allow-thresholds` (`:47`) is pinned to exactly four files (`:80-90`): `completion/data/gates.ts`, `config/defaults.ts`, `contracts/solvers/constants.ts`, `hacknet/types.ts`. A test proves the hacknet and contracts trees are scanned (`:92-97`). Sleeves needs `sleeves/types.ts` (`GAME_CONSTANTS`) added to the pinned list.
- `tests/unit/suite-safety-static.test.ts`. Writes must match `WRITABLE = /^\/data\/(?:runs\/[^/]+\.(?:txt|json)|[^/]+\.json)$/` (`:36`), with no deletion and no network (`:1111-1122`). `/data/sleeves.json` already matches.

## 6. Simulation runners

- `packages/suite/src/simulation/runHacknetScenario.ts` drives the **production** loop (`runOrchestrator`, `:258`) over `createFakeNs` with the `sf4` fixture plus overlays (`:144, :159`). The sleeves runner follows the same shape. Because sleeves runs in a worker, it drives `runOrchestrator` ticks (for launch and coordination) and the worker's `runSleevesOnce` against the same fake and clock.
- Existing sims live in `tests/sim/*.sim.test.ts` (`npm run test:sim`). The sims include `hacknet.sim.test.ts`.

## 7. RAM implications (cross-reference: `sleeve-api-v3.0.1.md` § 2)

- `main.ts`'s static RAM already covers singularity calls at the SF4 multiplier. Adding the 16 sleeve functions the spec needs would add **64 GB** (4 GB each, `RamCostGenerator.ts:51, :396-419`). Fresh-save installs (A1) would break, and so would early BN10, where home RAM is small.
- The worker pays about 64 (sleeve) + 4 (`bladeburner.getActionCountRemaining`) + 2 (`gang.getGangInformation`) + 1 (`getResetInfo`) + 0.5 (`getPlayer`) + 1.6 (script base) ≈ **73 GB**. `read`/`write`/`fileExists`/`sleep`/`print` are free or part of the base.
- `main.ts` adds only `getResetInfo` (1 GB) for the access check, plus `ps`/`getServer`/`getScriptRam`/`exec` (already in `NsPort`, `ns.ts:255, :277-286`) to launch the worker.

## 8. Patterns sleeves should copy

1. Pure strategy with no `ns`, clock or module state. Observe is the only reader and execute the only writer (hacknet-contracts harness, Architecture Rules).
2. The access check yields `unavailable: reason` and never throws (`stocks/access.ts` header, observe singularity handling at `orchestrator/observe.ts:183-210`).
3. Every buy goes through `evaluateSpend` with the module's own reserve, re-read against live money.
4. One decision line per evaluation on the `print` channel (`loop.ts:240-241`).
5. The status record is built by a pure summary (`hacknet/status.ts:30-55`).
6. Game constants live in a cited `GAME_CONSTANTS` object in the module's `types.ts` with the C1 pragma (`hacknet/types.ts`).
