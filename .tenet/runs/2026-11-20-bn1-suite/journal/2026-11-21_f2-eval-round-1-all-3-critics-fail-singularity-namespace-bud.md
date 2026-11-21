# F2 eval round 1 — all 3 critics FAIL; singularity namespace + budget gate remediation

type: journal
source_job: f24510d0-3188-40a0-b763-588bd79d3fc0
job_name: Orchestrator core and watchdog
created: 2026-11-21T14:06:39.432Z

## Findings

- **gates**: direct: typecheck 0, npm test 137/137 (15 files), lint 0, format 0 at e9f2694
- **convergent**: unpriced purchaseAugmentation bypasses evaluateSpend (Iron Law 5 cap bypass), blessed by a test
- **product_bugs**: faction/aug APIs are ns.singularity.* in v3.0.1 (top-level does not exist); getPlayer has no programs field (must use fileExists for the 5 port openers); multi-purchase decisions reuse pre-tick balance; spending.reserve never enforced (only keepReserve)
- **design_tension**: singularity APIs require Source-File 4, so a fresh BN1 save cannot call them in-game. Decision: simulation assumes SF4; harness stays permissive; deviation must be journaled, not hidden.
- **tests_missing**: workForFaction executor path, time-independence, full status.json shape, Daedalus-no-Red-Pill park, hackWorldDaemon persist-false refusal, ledger reload from home fs, no-module-state structural check
- **action**: consolidated retry (retry 1) with explicit remediation prompt
