# S7 retry round 2: tuned-threshold persistence tests

type: journal
job_name: Auto-tune persistence
created: 2026-11-22T13:37:00.000Z

## Findings

- **worker**: test-only change on HEAD `8d15137`. Added two tests to
  `tests/unit/stocks-tuning.test.ts` that pin the gate to the persisted
  per-symbol threshold rather than `config.stocks.entryThreshold`:
  - persisted `threshold = 0.06`, `realizedEdge = 0.4`, `ewmaAlpha = 0.2` →
    EWMA edge `0.08`; the 0.06 gate improves → threshold `0.06 -> 0.05`,
    minFraction `0.02 -> 0.0245`, log `rule=lower-gate`. A config-default (0.1)
    comparison would instead raise the gate to `0.07` / cut minFraction to
    `0.0155`.
  - persisted `threshold = 0.2`, `realizedEdge = 0.75` → EWMA edge `0.15`;
    the 0.2 gate tightens → threshold `0.2 -> 0.21`, minFraction
    `0.02 -> 0.0155`, log `rule=raise-gate`. A config-default comparison would
    instead ease the gate to `0.19` / raise minFraction to `0.0245`.
- **mutation check**: replacing
  `Math.abs(edge) >= beforeThreshold` with
  `Math.abs(edge) >= config.stocks.entryThreshold` fails both new tests
  (`expected 0.07 to be close to 0.05`; `expected 0.19 to be close to 0.21`).
  Restoring the gate makes all 23 tuning tests pass.
- **gates**: `typecheck` 0; `npm test` 57 files / 685 tests; `lint` 0;
  `format:check` 0; BN1 completion acceptance 11/11.
