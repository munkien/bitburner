# s6 eval round 3 resting long maker reserve gap resolved by marketable-only design

type: journal
source_job: 8b7edbc4-807a-4e06-a169-32c89ac7dfa2
job_name: Shorts and order-book fallbacks
created: 2026-11-22T12:19:02.962Z

## Findings

- **worker**: {"commit":"65042ca","duration_ms":223576,"gates":"typecheck 0; 56 files/660 tests; lint 0; format 0; BN1 11/11"}
- **eval**: {"code_critic":"FAIL - long limit fills at the ask while reserving shares*limit, so a resting order + a second entry can breach the reserve; needs a cross-cycle reservation test","test_critic":"FAIL - applied cap not asserted on the side=limit-long line; no test for an immediately marketable limit filling and reconciling","stocks_risk_critic":"PASS but noted the same reservation concern is unreachable from decideStocks","market_fidelity_critic":"PASS"}
- **decision**: spec amended again: limit entries are marketable at the current ask and any order still open in the same cycle is cancelled immediately. No order ever rests across ticks, so the reservation is exact and the cross-cycle gap disappears.
- **action**: retry S6 round 4 with the marketable-only design and the tests
