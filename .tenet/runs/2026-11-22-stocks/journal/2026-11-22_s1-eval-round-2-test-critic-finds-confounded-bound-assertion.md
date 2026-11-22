# s1 eval round 2 test critic finds confounded bound assertions

type: journal
source_job: 0bb9427e-3721-4471-9e35-dd8689c2f369
job_name: Stocks config schema
created: 2026-11-22T09:43:07.893Z

## Findings

- **worker**: {"commit":"c8c6cd8","duration_ms":86956,"gates":"typecheck 0; 52 files/503 tests; lint 0; format 0"}
- **eval**: {"code_critic":"PASS","test_critic":"FAIL - test_bug: entryThreshold.maximum not independently pinned (0.401 rejection is actually rejected by the tuning.maxThreshold relation); minFraction.minimum not independently pinned (0.0009 rejected by minFractionFloor relation); tuning 0..1 clamps unpinned if intended","stocks_risk_critic":"PASS","market_fidelity_critic":"PASS"}
- **action**: retry S1 round 3: make each bound rejection isolate the schema rule (valid relation fields) and assert the ajv path/keyword; pin the tuning clamps if the schema declares them
