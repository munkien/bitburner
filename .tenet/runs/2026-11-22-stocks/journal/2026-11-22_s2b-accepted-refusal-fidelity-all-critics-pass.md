# s2b accepted refusal fidelity all critics pass

type: journal
source_job: a5f41aa5-c2d8-49d1-abbe-2b85aad2f949
job_name: Fake market refusal fidelity
created: 2026-11-22T10:13:50.074Z

## Findings

- **worker**: {"commit":"ee31451","duration_ms":95046,"gates":"typecheck 0; 53 files/551 tests; lint 0; format 0; BN1 acceptance 11/11; targeted 38/38"}
- **eval**: 4/4 PASS
- **changes**: fake refuses oversized buyStock/buyShort (shared long+short capacity) instead of clipping; tests updated to refusal; swapped titles fixed
- **followups**: ["S4 must size orders to the remaining capacity (maxShares - long - short)","S9 property tests assert the requested order size, not just the resulting position"]
- **docs**: spec §13 / scenarios 10 / thin-liquidity fixture wording updated from clipped to sized
