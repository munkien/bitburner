# S4 observe allocate implemented

type: journal
source_job: 20d137b7-ac3f-4f59-8896-91ca4e97553f
job_name: Observe and allocate
created: 2026-11-22T10:20:25.728Z

## Findings

- **worker**: observeStocks + pure decideStocks implemented; 24 targeted tests
- **gates**: typecheck 0; npm test 54 files/573 tests; lint 0; format 0; BN1 acceptance 11/11
- **design**: StockObservation extended with balance and costs.commission because spec §7.3 needs cash and §13 sizing subtracts the $100k commission; both come from getPlayer().money and getConstants(), never literals.
- **behavior**: capacity = maxShares - longShares - shortShares; per-symbol budget = capFraction * allocatable; capFraction = 1 for one viable else clamp(1/|V|, minFraction, maxFraction); tuned threshold read from ledger.stocks.tuning with config.entryThreshold fallback; shorts excluded from V when shortsDisabled.
- **followups**: ["S5 must add exits/halt evaluation before the entry pass without changing the decideStocks signature","S6 must treat a refused maker entry as a one-probe transition and still fill via market in the acceptance fixtures (rally fixtures have no order book but observation cannot know before probing)","S8 should pass ledger fallback flags into observeStocks and reconcileOrders only when ledger.openOrders is non-empty"]
