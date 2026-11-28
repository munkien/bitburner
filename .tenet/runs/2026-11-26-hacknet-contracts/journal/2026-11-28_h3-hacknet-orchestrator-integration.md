# H3 — Hacknet orchestrator integration

type: journal
job: H3
created: 2026-11-28

## Delivered

- `Decision.savingFor` (`orchestrator/types.ts`), computed only in `decidePhase`
  (`orchestrator/decide.ts`): a `purchaseAugmentation` action this tick wins;
  otherwise the progression farm step uses `evaluateNextAugmentation` (already
  exported from `progression/augmentations.ts`, so `planner.ts` was not touched)
  when its state is `unaffordable` and the cycle is not capped; the Red Pill
  `farm` step sets `{ "The Red Pill", price }`. Never parsed from `nextGoal`.
- `withHacknet` wraps `withStocks` in `decide()`; a thrown `decideHacknet`
  becomes a zero-action `hold: hacknet evaluation failed: <msg>`.
- `observe()` takes `hacknet: config` and delegates to `observeHacknet` only
  when `hacknet.enabled` (disabled ⇒ zero `ns.hacknet` calls, tested).
- `act.ts` runs `executeHacknet` after the phase actions, with
  `refreshSpendState` first; `ExecutionResult.hacknet` exposes the execution.
- `loop.ts` prints one `hacknet: decision …` line per evaluation on `print`,
  writes `status.hacknet` (node-mode `max` is written as `null`, documented on
  `HacknetStatusRecord`), and returns `TickResult.hacknet`.
- `simulation/runHacknetScenario.ts` per the interface contract, plus two
  optional extensions: `tickMs` option (default = `main.ts` 1 s loop delay) and
  `hashesWasted` result (hashes lost to the cap while accruing between ticks).
- Fake NS: `setLiveCostInflation`, uncounted `peek.{money,hashes}`, and
  `balanceAfter` on every hacknet write record.
- `simulation/runContractsScenario.ts` is a **typed placeholder that rejects**
  ("not implemented until job H5") so the shared acceptance file loads and the
  Hacknet subset can run; H5 must replace it.

## Tests

- `tests/unit/orchestrator-hacknet-decide.test.ts` — savingFor (purchase,
  unaffordable, Red Pill farm, null), pause, disabled, `hacknet.reserve` vs
  `$1t` global reserve, thrown-evaluation hold.
- `tests/integration/hacknet-orchestrator.test.ts` — criterion 7 hacknet half;
  same-tick augmentation purchase runs before hacknet and the live re-check
  refuses.
- `tests/sim/hacknet.sim.test.ts` — criterion 10 (sf4, 3000-tick budget, no
  money overlay needed: 5 nodes bought, every write's `balanceAfter ≥ 1e7`);
  24 h server mode at the real 1 s tick with `hashesWasted === 0`, strict list
  priority with `maxLevel`; node-mode day makes zero hash calls.
- Acceptance: Scenarios 1–4, A1, A2, A6 pass; existing 17 pass; the 4 contracts
  tests stay red (H5). `npm run test:sim` ≈ 32 s.

## Isolation changes

Hacknet is on by default, so worlds that claim "every balance change is the
stock module's" now disable it: `runStockScenario` config and the
`stocks-integration-wiring` test config set `hacknet.enabled: false`. No stock
assertion changed.

## Caveats for I1 / later jobs

- **Hash waste between ticks (A6 shape).** The § 7.4 overflow guard sells only
  to `< threshold × capacity` at tick time. When production per tick exceeds
  `(1 − hashSellThreshold) × capacity` (A6: 19 h/s into a 64-hash bucket at
  1 s ticks), hashes hit the cap between ticks: A6 passes on the contract's
  tick-end trace but `hashesWasted` ≈ 5.6k over 500 ticks. Spec-level, not
  fixed here; a later run could size the sell by one tick of production.
- **Scenario 1 stops on `maxBuysPerCycle=50`, not the $500k cap** (H2 note
  confirmed: 50 buys spend ≈ 4.7e4). The `/cap/` match comes from the
  `spent=…/cap=…` budget note in the limit line.
- With the balanced preset's `$1t` global reserve, any rep-ready augmentation is
  "unaffordable", so `savingFor` pauses Hacknet whenever such an augmentation
  is offered (Scenario 3 saves for Neurotrainer I at 4e6). This is the pinned
  § 4.2 behaviour, but expect long pauses in real BN1 play.
