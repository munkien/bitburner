# H3 eval: spec amendments for savingFor and hashes

type: journal
source_job: dc26c14c-9866-4909-8d3c-e4389d9e6c00
job_name: Hacknet orchestrator integration + scenario runner + sims
created: 2026-11-28T10:38:16.268Z

## Findings

- **attempt_0**: 4435fb6 — all 3 critics failed: savingFor judged against $1t effectiveReserve (Hacknet paused most of BN1 sim); join-then-buy intent missed; Scenario 1 not really a cap stop; A6 hides between-tick hash waste; loose lastReason regex; refreshSpendState untested.
- **decision**: Orchestrator amended spec.md §4.2 (savingFor = intent judged against price only; join-then-buy and Red Pill non-member count; global-reserve hold and cap reached → null) and §7.4 step 1 (sell-down target leaves one evaluation interval of production headroom; A6 asserts hashesWasted === 0). Basis: interview (only hacknet.reserve binds Hacknet), anti-scenarios 2 and 6, criterion 4. Not escalated to adviser/user because both follow directly from recorded user decisions; surfaced to user in the chat summary.
- **retry**: retry 1 dispatched with consolidated findings.
