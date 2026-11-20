# critic tailoring: bn1-suite run

type: journal
source_job: 513d282a-e08b-4b9a-9649-5d84a6f5a3a5
job_name: eval-mwpa9eyt
created: 2026-11-20T18:02:15.319Z

## Findings

- **orphan_sweep**: No run-scoped entries from other runs existed (the doctrine-review entries were already dropped at that run's close). No-op.
- **globals_reviewed**: security remains disabled and its prompt file .tenet/critics/security.md is still missing; left disabled and re-noted rather than enabled broken.
- **run_scoped_added**: suite-invariants - enforces the seven Iron Laws plus cap discipline, ledger-before-irreversible, re-derive-not-cache, fail-loudly, and test-must-be-able-to-fail. parallel_safe true (read-only).
- **builtins**: code, test and interaction_e2e all enabled; interaction_e2e is meaningful here because the harness is a runnable simulation surface (npm run test:sim).
