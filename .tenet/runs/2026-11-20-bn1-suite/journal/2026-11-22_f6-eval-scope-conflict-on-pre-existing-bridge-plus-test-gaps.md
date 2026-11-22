# f6 eval scope conflict on pre-existing bridge plus test gaps

type: journal
source_job: 124ea015-2fc1-418b-a9f8-82d5c80073dc
job_name: Acceptance verification
created: 2026-11-22T08:07:54.199Z

## Findings

- **worker**: {"status":"completed","duration_ms":163009,"verdict":"OVERALL PASS","gates":"typecheck 0; 43 files/361 tests; props 9; sim 5; acceptance 11 (19.17s); lint 0; format 0"}
- **eval**: {"code_critic":"FAIL - scope_conflict: packages/bridge has source (commit 6e45337)","test_critic":"FAIL - scope_conflict + test_bug: scenario 6 restart test does not preserve game state or assert progression; scenario 5/6 uniqueness assertions vacuous; requirement 5 no-deletion/no-network proof only manual grep","suite_invariants":"FAIL - scope_conflict on packages/bridge"}
- **resolution**: ["bridge source is deliberate milestone-2.5 work moved up 2026-11-21 (6e45337), pre-existing before this run's scope; amended spec s3/s10, scenarios anti-8 and decomposition F6 to allow it (BN1 jobs must not add to it); packages/ui stays README-only","registered R2 dev job for the three test gaps + stale packages/bridge/README.md","F6 will be retried with an amended prompt after R2 passes"]
