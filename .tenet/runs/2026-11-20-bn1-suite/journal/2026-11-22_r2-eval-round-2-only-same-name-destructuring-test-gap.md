# r2 eval round 2 only same-name destructuring test gap

type: journal
source_job: 244446e8-2d31-4436-880d-6d6c8d3f3ec5
job_name: Strengthen restart/install/resource-safety acceptance tests
created: 2026-11-22T08:47:27.126Z

## Findings

- **worker**: {"commit":"0a72fca","duration_ms":549500,"gates":"typecheck 0; 44 files/368 tests; props 9; sim 5; acceptance 11 (36.42s); lint 0; format 0","tree":"clean"}
- **eval**: {"code_critic":"PASS","test_critic":"FAIL - test_bug: only renamed destructuring is tested; deleting the same-name branch in collectAliases leaves all 7 safety tests green. Scanner works at runtime (both other critics probed it) but the required const { rm, write } = ns form is unguarded.","suite_invariants":"PASS"}
- **action**: retry R2 round 3: add same-name destructuring tests (const { rm, write } = ns and const { deleteFile, write } = ns) and prove the mutation kills them
