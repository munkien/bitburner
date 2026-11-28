# Zero-cost spend fix complete

type: journal
source_job: def050eb-258b-4b3f-8a92-e0ca81cf3968
job_name: fix-zero-cost-spend-always-allowed
created: 2026-11-28T13:24:07.492Z

## Findings

- **result**: PASS first attempt; code, test, stocks_risk, market_fidelity critics passed.
- **commit**: 4bb463b
- **change**: evaluateSpend allows cost === 0 regardless of reserve; negative/NaN/±Infinity still refused. Red Pill ($0) now purchased under $1t balanced reserve.
- **callers**: 11-12 evaluateSpend call sites checked; none relied on $0 being refused; hacknet/execute refuses cost<=0 itself (unchanged).
- **notes**: Two prop tests updated (they encoded the old rule). Hacknet pauses on the tick the $0 Red Pill is bought (test asserts it; side effect, not a requirement). Worker briefly committed pre-staged .tenet files then soft-reset; history clean.
