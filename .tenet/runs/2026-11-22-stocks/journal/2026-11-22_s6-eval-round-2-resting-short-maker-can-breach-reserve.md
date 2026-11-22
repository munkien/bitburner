# s6 eval round 2 resting short maker can breach reserve

type: journal
source_job: 8b7edbc4-807a-4e06-a169-32c89ac7dfa2
job_name: Shorts and order-book fallbacks
created: 2026-11-22T12:09:40.086Z

## Findings

- **worker**: {"commit":"85d24b9","duration_ms":380202,"gates":"typecheck 0; 56 files/654 tests; lint 0; format 0; BN1 11/11"}
- **eval**: {"code_critic":"PASS","test_critic":"PASS","stocks_risk_critic":"FAIL - product_bug: a resting SHORT maker fills at the current bid when price >= limit (unbounded stop-buy), so the submission-time reserve check cannot protect the fill; placeLimit logs maxFraction instead of the applied cap; cancelOrder still calls the game when orderBookDisabled is set. Plus two missing tests.","market_fidelity_critic":"PASS (noted the thin-liquidity acceptance needs a /maxShares/i log line at S9)"}
- **decision**: spec amended: maker limit entries are LONG-ONLY; short entries are always market (buyShort). A short Limit Buy is a stop-buy with an unbounded fill price, so no resting short can guarantee the reserve.
- **action**: retry S6: long-only maker, shorts always market, applied cap on placeLimit, skip cancelOrder when disabled, log maxShares notes, and add the tests
