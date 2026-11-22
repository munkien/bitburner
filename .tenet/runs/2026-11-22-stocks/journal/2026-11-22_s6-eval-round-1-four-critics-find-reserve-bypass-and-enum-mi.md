# s6 eval round 1 four critics find reserve bypass and enum mismatch

type: journal
source_job: 8b7edbc4-807a-4e06-a169-32c89ac7dfa2
job_name: Shorts and order-book fallbacks
created: 2026-11-22T11:55:08.595Z

## Findings

- **worker**: {"commit":"b1c5b11","duration_ms":495726,"gates":"typecheck 0; 56 files/642 tests; lint 0; format 0"}
- **eval**: {"code_critic":"FAIL - market-entry C3 lacks side/symbol key; test only asserts maker line; report overstates C3","test_critic":"FAIL - no successful short entry test; no same-tick one-probe tests; no short maker e2e; C3 assertions incomplete","stocks_risk_critic":"FAIL - market entries bypass the reserve (no evaluateSpend in runMarketEntry; balance change between observe/act can breach); short maker opens exposure without a buyShort probe; cap logged is maxFraction not the applied capFraction","market_fidelity_critic":"FAIL - order-book enums use implementation strings ('LimitBuy'/'Long') instead of v3.0.1 script values ('Limit Buy Order'/'L'/'S'); the fake mirrors the bug so the real game would refuse and set orderBookDisabled"}
- **action**: retry S6: gate every market entry through evaluateSpend with live balance, use the game enum strings everywhere, probe shorts with a first market short before allowing maker shorts, log symbol/side/applied cap, and add the missing tests
