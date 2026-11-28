# H4 contract solvers complete

type: journal
source_job: 57f442ca-98ee-4776-bcd5-e559b3ac8093
job_name: Contract fixtures (from game source) + 30 solvers
created: 2026-11-28T10:20:33.049Z

## Findings

- **result**: PASS first attempt; contract_oracle_critic, test_critic, code_critic passed (hacknet_spend_guard not applicable).
- **commit**: d9994e8 (11 files, H4 scope only — verified no H3 files included)
- **deliverables**: tools/gen-contract-fixtures.mjs bundles real v3.0.1 contract code (seed 20261128); contracts-v3.0.1.json 30 types x 50; solvers in 5 grouped files + index.ts (SOLVERS, ContractTypeName, solverFor); 38 tests; code_critic validated 12,000 extra instances through the game's own checker.
- **open_item**: Full npm test and format:check were not clean at d9994e8 due to contention with H3's uncommitted edits (orchestrator/*, fakeNs.ts, numbers.json). Orchestrator must re-run full gates after H3 commits; I1/H6 will also cover this.
- **notes_for_H5**: Use solverFor(type) to detect unknown types before calling. Square Root solver returns a decimal string (attempt accepts it) and takes bigint or string.
