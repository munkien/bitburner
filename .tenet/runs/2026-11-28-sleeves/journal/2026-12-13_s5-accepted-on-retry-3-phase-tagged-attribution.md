# S5 accepted on retry 3 — phase-tagged attribution

type: journal
source_job: 95608fdd-b36f-4815-8bc8-eb4fd800c0a7
job_name: Final assembly: viaMain driver, 24 h sim, end-to-end integration, acceptance green
created: 2026-12-13T08:51:27.277Z

## Findings

- **job**: S5 Final assembly retry 3, commit 2b22876
- **eval_mode**: parallel; 5/5 PASS (code 66785d0d, test 9dc971bb, spend-guard 0a78565d, manual-coexistence f5745505, fake-fidelity 1b8cbdf2)
- **gates**: typecheck, npm test 1457, props 15, sim 21, acceptance 67/67, lint, format, push dry-run all pass
- **fix**: phase-tagged ViaMainPhaseError with main_tick/worker_evaluation/driver_after_tick labels; main crashed only during main's tick; redundant workerFailure guard removed; repro test asserts no 'main crashed' wording
- **concurrency**: Two tenet serve instances detected (50159/194167) sharing one DB. The other instance produced the authoritative round-3 finding. Duplicate-eval guard used: no eval was in flight at retry-3 completion.
- **decision**: S5 complete; proceed to F1 with queue guard
