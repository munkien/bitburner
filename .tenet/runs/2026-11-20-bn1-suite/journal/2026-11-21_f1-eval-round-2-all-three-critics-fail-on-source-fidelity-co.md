# F1 eval round 2 — all three critics FAIL on source fidelity; consolidated retry planned

type: journal
source_job: 5939c085-d3a4-4469-b9ac-5823040a306c
job_name: Mock-NS harness and fake Remote API
created: 2026-11-21T13:15:11.993Z

## Findings

- **gates**: all critics confirmed typecheck 0, 88/88, lint 0, format 0 at HEAD 8277e99
- **convergent**: fixture security pinned to minSecurity instead of v3.0.1 starting hackDifficulty (10/10/15/15/15/20 for foodnstuff/sigma/joesguns/hong-fang-tea/harakiri/nectar); pinned hackTime is calculateHackingTime at starting difficulty but source.derivation claims minSecurity (false provenance); fakeNs getHackTime/grow/weaken linearly scale security/minSecurity instead of v3.0.1 calculateHackingTime with +500 term
- **code_critic**: also fakeRemoteApi error should be a string (not {code,message}); FileMetadata timestamps should be numeric epoch ms, mtime on write, atime on read, getAllFiles updates atime
- **test_critic**: tautological tests bake wrong security; growthAnalyze('home',2) should be Infinity not throw; scp/nuke/port-openers should return false not throw; purchaseServer test must fund player first; add method:123/method:null cases
- **suite_invariants**: C1 regex misses 1e9 / 1_000 / 100e9 forms
- **action**: single consolidated retry (retry 5) with category-routed prompt
