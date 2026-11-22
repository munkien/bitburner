# s4 eval round 2 residual V and hidden-position defects

type: journal
source_job: 20d137b7-ac3f-4f59-8896-91ca4e97553f
job_name: Observe and allocate
created: 2026-11-22T10:42:18.232Z

## Findings

- **worker**: {"commit":"80edfee","duration_ms":258238,"gates":"typecheck 0; 54 files/588 tests; lint 0; format 0; BN1 11/11"}
- **eval**: {"code_critic":"PASS","test_critic":"FAIL - 4 test_bug: maxShares>0 viability; entry-price validity in V; observe short-position mapping; committed short exposure","stocks_risk_critic":"FAIL - 2 product_bug + 1 test_bug: per-symbol quote read failure drops the symbol BEFORE reading getPosition, hiding committed exposure and overstating allocatable; V still filters by ask/bid (widens capFraction); no multi-symbol partial-read-failure test with a held position","market_fidelity_critic":"PASS"}
- **action**: retry S4 round 3: read positions independently (fail loudly on position read failure), make V signal-only and move execution-price validity to the orderable/notes path, add the five tests
