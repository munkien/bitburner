# ops-fixes run close-out

type: journal
source_job: 3baf7f46-db82-43f6-ad91-a2bbce3473d8
job_name: Ops fixes verification
created: 2026-11-22T17:35:52.951Z

## Findings

- **o3**: {"verdict":"PASS","gates":"typecheck 0; 65 files/775 tests; props 11; sim 15; acceptance 17 twice; lint 0; format 0; push dry-run 5 bundles/181673B"}
- **bridge_proof**: focused 15 tests + temp-dir smoke: connect push 12ms, edit push+restart 256ms, exactly 2 restart requests, hash matches treeHash, no deleteFile, game-only preserved
- **stocks_proof**: flat reason + one line; rally entry reason; throw failure line then recovery; cadence 2 lines for 2 evaluations
- **critics**: no run-scoped critics (Quick skipped tailoring); promoted stocks-risk/market-fidelity remain global
- **doctrine**: 1 proposal in doctrine-proposals.md (fake must preserve print vs tprint channels)
- **nonblocking**: ns.print vs tprint channel not distinguished by the fake; coalescing/250ms debounce assertions are end-to-end rather than unit
