# s2 accepted plus fake refusal fidelity followup

type: journal
source_job: 5663b30d-a6f0-4c51-843d-d852a30b9d29
job_name: Stock port and fake market
created: 2026-11-22T10:09:07.713Z

## Findings

- **worker**: {"commit":"dc165b8","duration_ms":166373,"gates":"typecheck 0; 53 files/551 tests; lint 0; format 0; BN1 acceptance 11/11"}
- **eval**: 4/4 PASS
- **followup**: {"finding":"market-fidelity noted a documented deviation: v3.0.1 buyStock/buyShort REFUSE an order when shares + long + short > maxShares (src/StockMarket/BuyingAndSelling.tsx:84,261); the fake clips instead.","risk":"a strategy bug that requests oversized orders would be masked in the fake but refused by the real game","action":"registered S2b to make the fake refuse (not clip), update the short-capacity tests, and fix two swapped test titles; S4's strategy must size to maxShares - existing"}
