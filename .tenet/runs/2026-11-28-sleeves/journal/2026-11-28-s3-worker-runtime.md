# S3 — sleeves worker runtime

type: journal
job: S3 (decomposition.md § S3)
created: 2026-11-28

## Precondition

`orchestrator/budget.ts` `evaluateSpend` allows cost 0 whatever the reserve and refuses negative/non-finite costs (commit 4bb463b). Verified before starting; `budget.ts` was not edited.

## Deliverables

`packages/suite/src/sleeves/`:
- `observe.ts`: `observeSleeves(ns, now)` never throws. A global read failure gives `{ unavailable }`: `getResetInfo`, `getPlayer`, `getNumSleeves`, or no access. Without access no `ns.sleeve` call is made. A per-sleeve `getTask`/`getSleeve` failure gives `{ readError }`. An optional read that throws gives `null` (unknown, never `[]`/0). Covenant cost reads (`getSleeveCost`, `getMemoryUpgradeCost`) happen only in BN10 with The Covenant joined. Also exports `sleeveAccess`, `noAccessReason` (the § 7.1 reason text) and `MEMORY_STEP`.
- `execute.ts`: `executeSleeves(decision, ns, config, context)` is the only game writer. Context: `obs, now, coordination, rereadCoordination, log`. It trusts nothing in the plan:
  - the cap is recomputed from the starting money;
  - gym reservations count toward `spent`;
  - every travel/buy reads live `getPlayer().money` and goes through `evaluateSpend` with `sleeves.reserve`;
  - coordination is re-read once, before the first positive spend;
  - prices come from the observation, never from the plan;
  - $0 passes the money gates and the pause.

  It also enforces aug shock 0 and no manual window; the BN10 + Covenant + `covenant.enabled` gate; one Covenant buy per evaluation (the first candidate uses the slot, even if refused, which makes it strict); `memory < memoryCap`; `buySleeves`; `maxBuysPerCycle` with travel counted; at most one write per sleeve; no writes to manual or skipped sleeves; write-on-change only; no Bladeburner call outside Bladeburner; and a faction pre-check (member, not gang, player's-faction limit, no other sleeve's live or decided task on it, with live updated by earlier writes this evaluation). Failure handling follows § 7.6: false/throw → WARN, skip, faction `false` → `rejectedWork`; a failed purchase stops purchases.
- `state.ts`: `SLEEVES_PATH = "/data/sleeves.json"`, `parseSleevesFile`, `serializeSleevesFile`, `loadSleevesState`, `saveSleevesState` (returns a warning, never throws). A corrupt file or wrong version starts empty with `sleeves: state file unreadable — starting empty (…)`; a malformed record becomes an empty record. The file is never deleted.
- `status.ts`: `sleevesStatusSummary`, `sleevesInactiveStatus`, `sleevesDecisionLine` (§ 7.9–7.10).
- `run.ts`: `runSleevesOnce(ns, config, now, { state?, printedWarnings? })` runs resolve config → disabled check → observe → `readCoordination` → decide → execute → status → save → log, wrapped: an unexpected exception gives `ERROR sleeves: evaluation failed: …` plus `status.lastError` and carries the state. Config warnings print once per distinct set; state-load warnings go into `status.configWarnings`.
- `worker.ts`: `runSleevesWorker(ns, { maxCycles?, now? })` + `main`. It reloads `loadConfigFile` every evaluation, sleeps `evalIntervalSec`, and exits after the final status when disabled (base or per-BN override) or unavailable. Result `{ cycles, state, exit }`.
- `index.ts`: barrel, not for `main.ts`.
- `simulation/runSleevesScenario.ts`: worker-mode driver over the production `runSleevesWorker`. Coordination is injected fresh into `/data/status.json` before every evaluation; player actions, resets and world changes apply at the evaluation boundary; the process model is advanced in the worker's `sleep`. `viaMain` rejects with `not implemented until S5`.

## Decisions inside the spec's latitude

- `executeSleeves` takes a 4th `context` argument, because the spec signature `(decision, ns, config)` cannot re-check obs/coordination without it. `runSleevesOnce` takes an optional 4th `options` argument for in-memory state (§ 6.1 "carries the in-memory state").
- Travel is executed as the sleeve's write, gated like a purchase. The planned `travel` purchase entry is not executed a second time.
- `status.sleeves[].task` for an unreadable sleeve is `"UNKNOWN"`.
- The decision line counts only successful writes and buys.

## Tests

- `tests/prop/sleeves-spend-guard.prop.test.ts` (SC2): 200 committed seeds × 2 properties.
  - End-to-end `runSleevesOnce` with invariants read from the fake's recorded calls and money, plus the same guards on the planned list.
  - Executor vs a hostile plan, including money drained between observe and execute.
  - Profiles: every 4th seed is Covenant-heavy and every 4th (offset 1) is gym-heavy. A coverage gate requires ≥ 3 seeds per path. Last run: positiveBuy 85, zeroBuy 63, zeroBuyWhilePaused 16, memory 16, sleeve 6, travel 38, gym 21, faction 43, bladeburner 39.
- `tests/unit/sleeves-execute.test.ts`: one deterministic case per executor guard.
- `tests/unit/sleeves-observe.test.ts`.
- `tests/integration/sleeves-runtime.test.ts`:
  - SC3: window and restart (+10 min restart, none at +30, reclaim at +40); game-forced idles (recovery→SYNCHRO, sync 100, travel→gym, generic idle); prestige; no aug in a window.
  - SC5.
  - § 14.5 vacate-before-take, with the taker at the lower index so index order alone would fail; a failed vacate gives a logged conflict skip.
  - SC6.
- `tests/integration/sleeves-worker.test.ts`: exits (disabled, mid-run disable, no access, access lost, zero sleeves), cadence and decision line; state round-trip, corrupt → overwrite (no `rm`), failed write carries state, restart resumes a manual window.
- `tests/unit/sleeves-runtime-harness.ts`: shared recording harness (not a test file).
- Acceptance `tests/acceptance/sleeves.test.ts` (unedited): 33/38 pass — Scenarios 1, 3a–d, 4, 5, 7, 8, A1 ×20, A5, A7, A11, A14. The 5 red are Scenario 2 ×4 and Scenario 6, which need `viaMain` (S5).

## Mutation checks (separate worktree /tmp/s3-mut, removed afterwards)

Each mutant was applied alone and the named tests run. All 29 were killed by assertion failures, none by syntax errors.

| id | mutation | killed by |
|---|---|---|
| E1 | `evaluateSpend` verdict ignored | prop + execute unit (2) |
| E2 | cap re-check removed | 4 |
| E3 | pause removed | 2 |
| E4 | pause applied to $0 (zero-cost rule) | 2 |
| E5 | plan cost trusted over observed price | 3 |
| E6/E7 | aug shock-0 / manual-window gate | 2 / 2 |
| E8 | Covenant BN10/membership gate | 1 (unit with an obs that has costs but no membership) |
| E9/E10/E11 | one Covenant buy / memory cap / maxBuys | 2 / 2 / 2 |
| E12 | faction pre-check | 2 (prop + runtime) |
| E13/E14/E15 | Bladeburner gate / one write per sleeve / manual-skipped write guard | 1 / 1 / 1 |
| E16 | live money not re-read | 2 |
| E17 | coordination not re-read | 2 |
| E18/E19/E20 | buySleeves / gym reservation in cap / refused candidate uses the Covenant slot | 2 / 1 / 2 |
| S1–S4 | plan: floor-first / BN10 gate / pause / shock-0 | 1 / 3 (incl. S2 strategy unit) / 1 / 1 |
| S5 | plan: vacate-first write order | 1 (runtime § 14.5) |
| O1 | observe reads Covenant costs outside BN10/membership | 2 |
| W1 | worker never exits on disabled/unavailable | 4 (exit tests bounded by maxCycles 5) |
| D1 | state version unchecked | 1 |
| R1 | config warnings printed every evaluation | acceptance Scenario 8 |

Survivors fixed along the way: E1/E16 (added a reserve-edge drain to the hostile property), E4 (fuzz had too many pre-set tasks), E8 (shadowed by observe; unit test now bypasses it), E10/E11/E19 (deterministic unit cases), S5 (index order coincided), W1 (the unbounded loop hung; tests now bounded).

## Gates

`npm run typecheck`, `npm test` (98 files, 1363 tests), `npm run test:props` (14), `npm run lint`, `npm run format:check` all pass. `node tools/push.mjs --dry-run` exits 0: `main.ts` 223,757 bytes, `sleeves/worker.ts` 94,116 bytes. No `getScriptRam` figure is exposed by the dry run.

## Notes for S5

- The `viaMain` branch is at the top of `runSleevesScenario`. Worker mode injects coordination; `viaMain` should source it from `runOrchestrator`'s `status.json` (S4 wiring) and then drive `runSleevesWorker` the same way (the `sleep` hook does capture + advance + prepare).
- The fake needed no change in S3.
