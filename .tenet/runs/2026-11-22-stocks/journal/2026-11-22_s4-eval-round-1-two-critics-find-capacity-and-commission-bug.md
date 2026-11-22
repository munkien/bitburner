# s4 eval round 1 two critics find capacity and commission bugs

type: journal
source_job: 20d137b7-ac3f-4f59-8896-91ca4e97553f
job_name: Observe and allocate
created: 2026-11-22T10:29:53.513Z

## Findings

- **worker**: {"commit":"017919c","duration_ms":442787,"gates":"typecheck 0; 54 files/575 tests; lint 0; format 0; BN1 11/11"}
- **eval**: {"code_critic":"FAIL - 4 product_bug: |V| computed after dropping zero-capacity symbols (breaks capFraction); zero-capacity viable symbol dropped without a liquidity reason; NaN/negative commission not validated (reserve breach); failed getConstants silently becomes zero costs and still trades","test_critic":"FAIL - 5 test_bug: clamp branch never exercised; |edge| >= threshold equality untested; aggregate remainingCapital guard untested; limitOffsetFraction never varied; wse-only tier and throwing capability reads untested","stocks_risk_critic":"PASS","market_fidelity_critic":"PASS"}
- **action**: retry S4: fix V definition, capacity notes, commission validation, unreadable-observation guard; add the five missing test groups
