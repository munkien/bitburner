# F1 eval round 1 — failed (product + test findings), retry dispatched

type: journal
source_job: 5939c085-d3a4-4469-b9ac-5823040a306c
job_name: Mock-NS harness and fake Remote API
created: 2026-11-21T12:54:15.003Z

## Findings

- **direct_gates**: typecheck 0, npm test 68/68 across 8 files, lint 0, format:check 0 — verified by orchestrator
- **eval**: code_critic FAIL (3 product_bug), test_critic FAIL (5 test_bug + 7 missing_tests), suite_invariants_critic PASS
- **product_findings**: non-object JSON request crashes respond(); fixture numbers approximate and contradict documented BN1 table (n00dles 1.1M vs 70k, foodnstuff 2M vs 5M, sigma growth 3000 vs 10); getSaveFile save uses invented base64 encoding
- **test_findings**: 18 required NS methods untested; fixture stats unpinned; loose analyzer assertions; getDefinitionFile only typeof string; missing negative paths
- **orchestrator_correction**: C1 test banned every digit in suite .ts (stricter than harness.md, blocks array indexing and the ledger '1' key); retry instructs aligning it to the no-bare-threshold-literal wording while keeping a firing probe test
- **action**: single consolidated tenet_retry_job with category-routed enhanced prompt (retry_count 1)
