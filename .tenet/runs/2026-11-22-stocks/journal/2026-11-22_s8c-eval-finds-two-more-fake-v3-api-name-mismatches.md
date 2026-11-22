# s8c eval finds two more fake v3 api name mismatches

type: journal
source_job: 47a3e53d-6b7b-449c-9647-9e4820f06a0d
job_name: Fix singularity API namespace and error visibility
created: 2026-11-22T14:00:06.358Z

## Findings

- **worker**: {"commit":"12ff95c","duration_ms":195988,"gates":"typecheck 0; 62 files/745 tests; props 11; sim 15; acceptance 17; lint 0; format 0"}
- **good**: getOwnedAugmentations moved to singularity; narrowed catch; error surfacing
- **eval**: {"code_critic":"PASS","test_critic":"PASS","market_fidelity":"PASS","stocks_risk":"FAIL - getFactionInvitations does not exist in v3.0.1 (checkFactionInvitations); destroyW0r1dD43mN does not exist (destroyW0r1dD43m0n, void); the fake implements the fake names"}
- **action**: retry S8c: rename both APIs, make destroy void with ledger-before-call ordering, real-surface fake, audit the whole SingularityPort
