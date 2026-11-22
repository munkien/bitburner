# s8 eval round 1 shared-reserve and cadence bugs

type: journal
source_job: 897a0271-ead7-4c27-bbe8-d5630ec7d43c
job_name: Orchestrator integration
created: 2026-11-22T13:01:13.652Z

## Findings

- **worker**: {"commit":"dc9ecbd","duration_ms":315681,"gates":"typecheck 0; 59 files/709 tests; lint 0; format 0; BN1 11/11"}
- **eval**: {"code_critic":"FAIL - spendState.balance not reduced after access/stock spend (same-tick augmentation breaches reserve); actEveryStockUpdates never read (acts every 1s tick); partial stocks ledger not normalized (TypeError); tuning persistence test only in-memory","test_critic":"FAIL - status assertions vacuous on rally-one; cadence untested; tuning test does not prove the exit filled or persisted; tuned minFraction test uses an out-of-bounds 0.3","stocks_risk_critic":"FAIL - reproduced same-tick reserve breach and the missing cadence","market_fidelity_critic":"FAIL - reproduced two action sets within one 6s market update"}
- **action**: retry S8: refresh spendState after access/stock spend, implement actEveryStockUpdates gating, normalize partial stock ledgers, add status/cadence/tuning tests
