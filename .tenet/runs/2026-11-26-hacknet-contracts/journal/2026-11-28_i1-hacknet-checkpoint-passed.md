# I1 hacknet checkpoint passed

type: journal
source_job: 1afd0a01-b641-48a6-9e90-123ed9da5f2f
job_name: Integration checkpoint: Hacknet
created: 2026-11-28T12:15:55.629Z

## Findings

- **result**: PASS at 4b399ff; code_critic and test_critic passed.
- **gates**: typecheck, lint, format pass; 962 tests; test:sim 19/19 34s; stocks 6/6, bn1-completion 11/11; hacknet acceptance Scenario 1-4, A1, A2, A6 pass; contract tests wait on H5.
- **non_blocking_test_gaps**: Scenario 3 lacks writeCalls===0 check; Scenario 4 does not check minimal sell; A1 does not check stop right after drift; A2 weak (12m << 1t).
