# s8c eval round 2 failed commit leaks in-memory completion

type: journal
source_job: 47a3e53d-6b7b-449c-9647-9e4820f06a0d
job_name: Fix singularity API namespace and error visibility
created: 2026-11-22T14:11:24.698Z

## Findings

- **worker**: {"commit":"b4b5b4f","duration_ms":351640,"gates":"typecheck 0; 62 files/747 tests; props 11; sim 15; acceptance 17 twice; lint 0; format 0"}
- **good**: checkFactionInvitations + destroyW0r1dD43m0n (void) + ledger-before-destroy + full 17-member audit; fake rejects old names
- **eval**: {"code_critic":"FAIL - act.ts:316 returns committed.ledger when commit failed to persist; the loop sees BN1 complete while disk says in_progress and destroy was never called","stocks_risk":"FAIL - same bug reproduced","test_critic":"PASS (non-blocking: assert nextBN passed, fake validBitNodes, custom-hook completion fallback, joinFaction already-member)","market_fidelity":"PASS"}
- **action**: retry S8c r3: return the pre-commit ledger when commit fails, plus the regression tests
