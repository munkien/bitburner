# s2 eval round 1 test critic finds fake coverage gaps

type: journal
source_job: 5663b30d-a6f0-4c51-843d-d852a30b9d29
job_name: Stock port and fake market
created: 2026-11-22T10:02:07.020Z

## Findings

- **worker**: {"commit":"4b2454c","duration_ms":398382,"gates":"typecheck 0; 53 files/533 tests; lint 0; format 0; BN1 acceptance 11/11"}
- **eval**: {"code_critic":"PASS","test_critic":"FAIL - 6 test_bug: equality-bound limit fills untested; no-TIX gaps for cancelOrder/getOrders/buyShort/sellShort; short+stop fill table untested; getConstants unpinned; purchase4SMarketData untested; short clipping/shared capacity untested. Plus scope_conflict note: stock acceptance is red by design until S9.","stocks_risk_critic":"PASS","market_fidelity_critic":"PASS"}
- **process_fix**: S2's gate included npm run test:acceptance, which is expected red until S9. Retry gates only the BN1 acceptance file; S8's stored prompt has the same premature gate and will be re-registered with corrected gates.
- **action**: retry S2 with the six test groups
