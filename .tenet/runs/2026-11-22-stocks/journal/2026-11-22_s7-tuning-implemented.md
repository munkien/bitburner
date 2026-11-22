# S7 auto-tuning implemented

type: journal
job_name: Auto-tune persistence
created: 2026-11-22T13:35:00.000Z

## Findings

- **worker**: new pure module `packages/suite/src/stocks/tuning.ts` implements spec § 7.7: signed realized edge per closed trade, exact EWMA (`alpha × sample + (1 - alpha) × previous`, starting at 0), 5%-of-range threshold/minFraction steps, clamping to the configured tuning bounds, one adjustment per symbol per stock cycle, the 200-symbol prune, and one before/after log line per adjusted symbol. No `ns`, clock or module state.
- **samples**: `applyTuningSamples(tuning, config, samples, now)` groups by symbol so a cycle that closes both sides of one symbol adjusts it once; `applyTuningSample` is the single-trade wrapper. Invalid samples are ignored rather than poisoning the average, and `tuning.enabled = false` returns the map untouched.
- **hard limits**: tuning returns only the tuning map; caps, the reserve and loss limits live in `Config` and are never read for write. The clamp bounds are `minThreshold`/`maxThreshold` and `minFractionFloor`/`minFractionCeiling`.
- **tests**: 21 behavioural tests in `tests/unit/stocks-tuning.test.ts` cover exact EWMA/realized-edge values, improving vs decaying direction and reversal, one step per cycle, both clamp pairs, one log per change (and none when clamped), multi-symbol logging, prune keeps the newest 200 and evicts the oldest, a config immutability/hard-limit check, a JSON ledger round-trip continuing from the persisted edge, disabled tuning and invalid samples.
- **followup**: S8 must feed closed-trade samples into `applyTuningSamples` (for example from successful exits) and persist the returned map under `ledger.stocks.tuning`; the strategy already reads `ledger.tuning[symbol].threshold` through `tunedThreshold`.
- **gates**: typecheck 0; `npm test` 57 files / 683 tests; lint 0; format:check 0. `test:acceptance` remains red only for the S9 module (`simulation/runStockScenario.ts`) that does not exist yet.
