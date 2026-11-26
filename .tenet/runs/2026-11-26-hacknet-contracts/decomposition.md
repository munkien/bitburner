# Decomposition: Hacknet (A4) + Coding Contracts (A5)

Run: `.tenet/runs/2026-11-26-hacknet-contracts/`
Delivery: `autonomous` · Model tier: `frontier` (fewer, goal-oriented jobs) · Standard mode
Spec: `spec.md` · Harness: `harness.md` · Scenarios: `scenarios.md`
Acceptance (red until H6): `tests/acceptance/hacknet-contracts.test.ts`

## DAG

```
H1 foundations (config, loader, fake NS hacknet+contracts, NsPort, C1 pins)
 ├──────────────┐
 H2 hacknet     H4 contract fixtures + 30 solvers
 module (pure)  │
 │              │
 H3 hacknet     │
 orchestrator   │
 integration    │
 │              │
 I1 integration checkpoint: hacknet acceptance subset (report-only)
 │              │
 └──────┬───────┘
        H5 contracts runtime (worker, launch, scan, /data/contracts.json, push entry)
        │
        H6 final integration: all gates + full acceptance (report-only)
```

H2 and H4 touch disjoint files and may run concurrently. H5 depends on H3 (both edit `orchestrator/act.ts`), on I1, and on H4.

## Jobs

### H1 — Foundations (dev)

- **Depends on:** none
- **Deliverables:**
  - Config: `hacknet` + `contracts` sections per spec § 5 (incl. `projectionDriftTolerance`, `maxBuysPerCycle`, `hashSpend` enum + conditional `target`) in `packages/config-schema/{schema.json,src/types.ts,src/defaults.ts,src/validate.ts,src/presets.ts}`, mirrored in `packages/suite/src/config/{types,defaults}.ts`; root `config.json` gains balanced values. Validator tests for criterion 9.
  - `packages/suite/src/config/load.ts` with `mergeConfig` moved from `main.ts` (re-exported from `main.ts`), spec § 14.2.
  - `NsPort` gains `hacknet: HacknetPort`, `codingcontract: ContractPort`, `ls(host, filter?)` — exact v3.0.1 names from spec § 3. Port types live in `hacknet/types.ts` and `contracts/types.ts` (new files; types only plus constants below).
  - `hacknet/types.ts` contains `GAME_CONSTANTS` (pragma `@c1-allow-thresholds`) transcribed with citations: node/server constants, production and cost formulas inputs, hash upgrade `cost`/`costPerLevel` table, `HASH_MONEY_VALUE`. `contracts/solvers/constants.ts` created with pragma and an empty-but-typed `PROBLEM_CONSTANTS` (H4 fills it).
  - Fake NS (`packages/suite/src/testing/fakeNs.ts`): `hacknet` namespace implementing v3.0.1 costs/production/limits/`Infinity` at max/server-mode via `maxNumNodes`/hash calls 0-Infinity-false in node mode/hash upgrade costs; `codingcontract` namespace (contracts on any host, format-error throw without consuming a try, `""` on wrong, self-destruct at `numTries`, `getContractTypes`); `ls`. Unknown members throw. `printLogs`/`tprintLogs` split per spec § 14.8 (keep `logs`). Call counters for hash calls and write calls exposed to tests.
  - C1 scanner extended to `hacknet/**`, `contracts/**`; pragma pin test lists the two new files. Safety scanner covers new dirs.
- **Verification:** fake-NS unit tests pin known source values (level-1 node production `1.5 × mult`; first node cost 1000; level-200 upgrade cost `Infinity`; Improve Studying cost 50/100/150; `attempt` bad-format throws with tries unchanged). Typecheck, `npm test`, lint, format green; existing acceptance 17 still green.

### H2 — Hacknet module (dev)

- **Depends on:** H1
- **Deliverables:** `hacknet/{observe,strategy,execute,status,index}.ts` per spec § 4.1, § 7.1–7.4, § 14.3, § 14.5. Pure `decideHacknet(obs, config, { money, savingFor })`; `executeHacknet` with live `evaluateSpend` against `hacknet.reserve`, cycle cap, projection drift stop, `maxBuysPerCycle`, error handling § 7.3, hash overflow + ordered list + cache rule § 7.4, C3 lines § 7.6.
- **Verification:** unit tests for criterion 2 (cheapest-eligible and each tie-break), criterion 3 (pause; overflow still sells), node-mode zero hash calls, hash ordering/caps/target, Infinity exclusion; property test for criterion 1 (≥ 200 fixed seeds). Each guard test fails if its guard is removed.

### H3 — Hacknet orchestrator integration (dev)

- **Depends on:** H2
- **Deliverables:** `Decision.savingFor` (spec § 4.2, § 14.1; `evaluateNextAugmentation` export-only change allowed); `withHacknet` in `decide()` (§ 14.10); hacknet execution after phase actions with `refreshSpendState` in `act.ts`; `observation.hacknet` in `observe.ts`; `status.hacknet` + `hacknet: decision` print line in `loop.ts`; `packages/suite/src/simulation/runHacknetScenario.ts` (interface below); BN1 sim criterion 10 (§ 14.6) and 24 h server-mode hash sim (criterion 4).
- **Verification:** integration test through `runOrchestrator` (criterion 7, hacknet half); the hacknet tests in `tests/acceptance/hacknet-contracts.test.ts` (Scenarios 1–4, A1, A2, A6) pass; existing 17 acceptance pass; `test:sim` < 120 s.

### I1 — Integration checkpoint: Hacknet (integration_test, report-only)

- **Depends on:** H3
- Run `npm run typecheck && npm test && npm run lint && npm run format:check`, then `npx vitest run --config vitest.acceptance.config.ts -t "Scenario [1-4]|A1|A2|A6"` plus the two existing acceptance files. Report pass/fail per test; report blocking findings via `tenet_report_blocking_finding`; do not fix code.

### H4 — Contract fixtures and solvers (dev)

- **Depends on:** H1
- **Deliverables:** `tools/gen-contract-fixtures.mjs` (spec § 13, § 14.9) run against `/tmp/opencode/bitburner-src-3.0.1`; committed `packages/suite/src/testing/data/contracts-v3.0.1.json` (≥ 50 instances × 30 types, header with source/seed, per-type `numTries`); `contracts/solvers/*.ts` + `solvers/index.ts` registry (`SOLVERS`, `ContractTypeName` union of the 30 names); `PROBLEM_CONSTANTS` filled with citations.
- **Verification:** criterion 5 — solver test over the fixture with the spec § 13 equivalence per type; registry key set equals the pinned 30 names; a test proves the fixture file was not produced by our solvers (header source = game, and the generator imports no `contracts/solvers` module).

### H5 — Contracts runtime (dev)

- **Depends on:** H3, H4, I1
- **Deliverables:** `contracts/{types,scan,run,worker,launch}.ts` per spec § 4.3, § 6, § 7.5, § 14.7; `/data/contracts.json` read/write with corrupt-file recovery; `ensureContractsWorker` called once per tick from `act.ts` after hacknet; `tools/push.mjs` ENTRYPOINTS gains `contracts/worker.ts`; `packages/suite/src/simulation/runContractsScenario.ts` (interface below); RAM-boundary test (criterion 8).
- **Verification:** criterion 6 unit tests (unknown/wrong/format/tries); criterion 7 contracts half; `node tools/push.mjs --dry-run` exit 0 listing the worker; acceptance Scenarios 5–6, A3, A4 pass.

### H6 — Final integration (integration_test, report-only)

- **Depends on:** H5
- Run every gate in harness § Testing: `npm run typecheck && npm test && npm run test:props && npm run test:sim && npm run test:acceptance && npm run lint && npm run format:check && node tools/push.mjs --dry-run`. All acceptance tests in `tests/acceptance/` (existing 17 + this run's) must pass. Report per-command results and any blocking findings; do not fix code.

## Interface Contracts

### `runHacknetScenario(options) → Promise<HacknetScenarioResult>` (H3)

```ts
interface HacknetScenarioOptions {
  mode: "nodes" | "servers";
  money: number;
  nodes: { level: number; ram: number; cores: number; cache?: number }[];
  ticks: number;
  preset?: "conservative" | "balanced" | "aggressive"; // default balanced
  hashes?: number; hashCapacity?: number;              // servers mode
  hashSpend?: { upgrade: string; target?: string; maxLevel?: number }[];
  augmentationSaving?: { ticks: number };              // fixture state makes the planner report an unaffordable augmentation for the first N ticks (real planner path, not a decision override)
  liveCostInflation?: number;                          // fake multiplies live upgrade costs after the first buy of each kind, to force projection drift
}
interface HacknetScenarioResult {
  buys: { tick: number; kind: "node" | "level" | "ram" | "core" | "cache"; node: number; cost: number; paybackHours: number }[];
  stopReason: string;           // last cycle's stop reason line
  moneyTrace: number[];         // money after every write call and at every tick end
  hashTrace: number[];          // hashes at every tick end and after every spend
  overflowSpends: { tick: number; count: number }[];
  listSpends: { tick: number; upgrade: string; target?: string }[];
  hashSpends: { tick: number; upgrade: string; target?: string }[]; // overflow + list, in call order
  hashCalls: number;            // calls to any hash API on the fake
  writeCalls: number;           // hacknet buy/upgrade calls on the fake
  printLogs: string[];          // print channel only
  status: { hacknet?: { count: number; mode: string } } | undefined; // parsed /data/status.json
}
```
Runs `runOrchestrator` over the fake NS (`sf4` BN1 fixture + overlays), hash generation per tick from the fake's formula.

### `runContractsScenario(options) → Promise<ContractsScenarioResult>` (H5)

```ts
interface ContractsScenarioOptions {
  contracts: { host: string; file: string; type: string; rooted: boolean; forceWrongAnswer?: boolean }[]; // data from the committed fixture's first instance of that type; unknown type → arbitrary data
  cycles: number;
  homeFreeRam?: number;   // for viaMain
  viaMain?: boolean;      // drive runOrchestrator ticks and observe worker launch instead of calling runContractsOnce
}
interface ContractsScenarioResult {
  attempts: { host: string; file: string; answer: unknown; result: string }[];
  contractsFile: { skipped: { host: string; file: string; type: string; reason: string }[]; lastCycle: { scanned: number; attempted: number; solved: number; failed: number; skippedUnknown: number } };
  execCalls: { script: string; host: string; threads: number }[];
  printLogs: string[];
}
```
`forceWrongAnswer` makes the fake's checker reject this contract's answer (models a solver defect).

### Other boundaries
- H1 → H2/H4: `HacknetPort`, `ContractPort`, `GAME_CONSTANTS`, config types; fake NS behaviour above.
- H2 → H3: `observeHacknet`, `decideHacknet`, `executeHacknet`, `hacknetStatusSummary` signatures from spec § 4.1.
- H4 → H5: `SOLVERS`, `ContractTypeName`, fixture JSON shape `{ header, types: { [name]: { numTries, instances: { data, answer }[] } } }`.

## Critic applicability

`hacknet-spend-guard` → H1, H2, H3. `contract-oracle` → H1, H4, H5. Built-ins (code, test) on every job; `interaction_e2e` stays disabled (no UI; spec § 10).
