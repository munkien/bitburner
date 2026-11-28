# H2 caveats for H3 integration

type: knowledge
source_job: 875b73d2-8ff2-42ff-a4a6-d55c4abc4534
job_name: Hacknet module (observe/strategy/execute/status)
confidence: scanned-not-verified
created: 2026-11-28T10:01:25.152Z

## Findings

- **scenario1_cap_match**: In Acceptance Scenario 1 the H2 tick stops on maxBuysPerCycle=50, not the $500k cycle cap; the scenario's /cap/ regex passes only because the limit line also prints spent=…/cap=…. H3 should check the scenario actually exercises the cap.
- **status_max_infinity**: In node mode hacknet status.max is Infinity, which JSON.stringify writes as null in /data/status.json. H3 should serialize it deliberately (e.g. null with documented meaning, or a string).
