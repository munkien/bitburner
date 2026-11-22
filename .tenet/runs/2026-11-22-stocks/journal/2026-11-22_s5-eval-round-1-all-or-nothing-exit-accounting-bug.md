# s5 eval round 1 all-or-nothing exit accounting bug

type: journal
source_job: d0848e77-31ea-4f1a-beeb-56d37d109d22
job_name: Exits and risk brakes
created: 2026-11-22T11:07:49.499Z

## Findings

- **worker**: {"commit":"863bd6e","duration_ms":412701,"gates":"typecheck 0; 55 files/613 tests; lint 0; format 0"}
- **eval**: {"code_critic":"FAIL - product_bug: executeStocks discards realized P&L for successful exits when any exit fails; BitNode reset does not clear portfolio at none/wse access; crash test does not assert zero entries on the exit tick","test_critic":"FAIL - 8 test_bug: short realized/unrealized P&L signs, halt stickiness, exit-failure containment, C3 exit log, lastTradeAt, startValue at TIX-only, halt-clear entries resume","stocks_risk_critic":"FAIL - same all-or-nothing exit bug with a reproduced -6e9 loss vs -6e9 limit where the halt never trips","market_fidelity_critic":"PASS"}
- **action**: retry S5: per-exit realized deltas, BitNode reset at every access tier, and the eight missing tests
