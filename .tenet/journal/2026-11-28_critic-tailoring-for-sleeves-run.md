# critic tailoring for sleeves run

type: journal
source_job: def050eb-258b-4b3f-8a92-e0ca81cf3968
job_name: fix-zero-cost-spend-always-allowed
created: 2026-11-28T13:32:38.806Z

## Findings

- **run**: 2026-11-28-sleeves
- **step0_orphan_sweep**: hacknet-contracts run-scoped critics were already dropped at that run's end; no orphans
- **step1_disabled_globals_for_this_run**: ["stocks-risk: stock orders/loss limits; sleeves touches no stocks code (danger zone)","market-fidelity: fake stock market; not exercised by sleeves"]
- **step1_note**: security already disabled (prompt file absent); interaction_e2e left disabled (library/CLI surface probed via npm gates, as in hacknet-contracts). Re-enable stocks-risk and market-fidelity at run end.
- **step2_run_scoped_created**: ["sleeve-spend-guard (S1,S2,S3,S5): reserve/cap/pauses/zero-cost rule/shock-0 and BN10 gates/Covenant floor→sleeve→memory order/seeded property test","sleeve-manual-coexistence (S2,S3,S5): task identity, idle never manual, reset marker, window restart, ≤1 write per sleeve, faction conflicts, write ordering, state persistence","sleeve-fake-fidelity (S1,S3,S4,S5): fake sleeve namespace vs v3.0.1 source, main.ts RAM boundary"]
- **eval_parallel_safe**: readiness verdict true (in-process fakes); critics told to mutate only in throwaway worktrees
