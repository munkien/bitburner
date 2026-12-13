# S3 retry 1 — round-1 critic findings fixed

type: journal
job: S3 Worker runtime (retry #1)
created: 2026-12-13

## Product fixes
- **Gym live re-check (Iron Law 6, anti-scenario 2):** `execute.ts` no longer pre-counts the plan's gym
  reservations. Before any write, each pool sleeve with phase `gym` (or a `setToGymWorkout` write) is
  re-admitted through the same `admit` path as travel/purchases: live coordination pause, cycle cap,
  live money via `evaluateSpend` on `sleeves.reserve` (`maxBuysPerCycle` not applied, it is not a buy).
  A refused reservation degrades the sleeve to its best crime (`bestCrime`, same objective rule as the
  strategy) and that crime is written instead — incumbent gym sleeves included. Manual/skipped sleeves
  are never touched. `SleeveExecution.gymReservations` lists admitted sleeves.
- **Transient global read failures (spec § 7.1):** `observeSleeves` returns `{ failed }` (new
  `SleeveObservationFailed`, in observe.ts) for a throwing `getResetInfo`/`getPlayer`, or a
  `getNumSleeves` throw that is not the v3.0.1 access error. `runSleevesOnce` records it as
  `status.state = "running"`, `reason = "evaluation skipped: …"`, `lastError` set; the worker keeps
  looping. Only real loss of access (`getResetInfo` without BN10/SF10, or the access-error text) is
  `unavailable` → exit.
- **Gang read failure fails safe (Iron Laws 9/10, anti-scenario 5):** a throwing `inGang` or
  `getGangInformation` sets `SleeveObservationAvailable.gangReadError` (optional, additive in
  types.ts) instead of a silent `gangFaction: null`. `run.ts` then gives the strategy a coordination
  with `repFactions: []` (no faction phase this evaluation, logged), and the executor refuses every
  `setToFactionWork` while the gang faction is unknown.
- Override-disable semantics unchanged: `run.ts` resolves the node override and a disabled resolved
  config writes `disabled` and the worker exits. `launch.ts` not touched (S4's).

## Tests added (mutation-checked, 14/14 killed by named assertions)
Driver: `/tmp/s3mut/mutate.mjs` (string-replace mutant, run sleeves unit/integration/prop, restore).
| Mutant | Killed by |
|---|---|
| gym live admit removed | executeSleeves gym tests (paused re-read, saving incumbent, over cap) |
| cap check skipped for gym (`purchase && …`) | gym over-cap unit test + SC2 executor prop (cap now unconditional) |
| `spent += TRAVEL_COST` deleted | travel accumulation test ($200k + $900k > $1m cap) |
| spendStop short-circuit removed | strict-priority test; live-reserve stop test |
| spendStop not set on refused positive cost | live-reserve stop test (B not bought, $0 still bought) |
| `shock !== 0` → `shock > 1` | shock 0.5 / 1 boundary test |
| write-on-change guard → `if (false)` | writes-only-on-change test |
| cross-sleeve decided pre-check → `if (false)` | decided-not-live faction pre-check test |
| rejected → failed | runtime rejectedWork test (field → security → hacking, persisted) |
| executor gang-unknown check | executor gangReadError test |
| run.ts gang fail-safe | runtime gang inGang/getGangInformation tests |
| observe gang error dropped | observe gangReadError tests |
| getPlayer / getResetInfo throw → unavailable | runtime transient tests + worker keeps-running test |

SC2 prop: removed `if (spent > 0)`; hostile writes include `setToGymWorkout`; asserts
`spent + admitted × reservation ≤ cap`, no admitted gym while paused or below live reserve, no
`setToGymWorkout` for an unadmitted sleeve. Gym coverage over 200 seeds:
`{"admitted":41,"refusedPaused":49,"refusedMoney":19}` (each ≥ 3 asserted).

## Gates
typecheck, `npm test` (99 files / 1407 tests), `test:props` (14), lint, format:check: pass.
Acceptance: 62/67 — sleeves 33/38; the 5 red are Scenario 2 ×4 and Scenario 6 (`viaMain`, S5).
Note: `orchestrator/loop.ts` and `sleeves/launch.ts` had concurrent uncommitted edits (S4 retry); not
included in this commit.
