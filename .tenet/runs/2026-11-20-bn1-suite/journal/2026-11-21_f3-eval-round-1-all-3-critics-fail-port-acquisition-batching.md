# F3 eval round 1 — all 3 critics FAIL; port acquisition, batching tolerance, caps remediation

type: journal
source_job: 1cd81c90-8db4-4ced-8f08-a8997d30235e
job_name: Hacking economy
created: 2026-11-21T14:45:46.074Z

## Findings

- **gates**: direct at 97c4bc4: typecheck 0, npm test 203/203 (23 files), props 6/6, sim 5/5, lint 0, format 0
- **convergent**: rooting never purchases port programs (canNuke false positive); launched threadRatioError 0.21-0.43 vs 0.05 gate; hardcoded STEAL_LIMIT/RATIO_TARGET bypass config
- **unique**: purchaseHomeRam cap bypassable via caller count; duplicate HWGW batches on consecutive ticks; fake upgrade-home-RAM cost formula wrong (100k*maxRam vs maxRam*32000*1.58^log2)
- **action**: consolidated retry (retry 1) with 12 numbered fixes/tests
