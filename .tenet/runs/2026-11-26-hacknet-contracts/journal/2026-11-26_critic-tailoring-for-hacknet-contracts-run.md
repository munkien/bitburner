# critic tailoring for hacknet-contracts run

type: journal
source_job: ac6f251a-0e3f-4572-aa59-6018ac8f91ad
job_name: eval-mwxy6nni
created: 2026-11-26T19:34:52.767Z

## Findings

- **run**: 2026-11-26-hacknet-contracts
- **step0_orphan_sweep**: no run-scoped entries from other runs in .tenet/critics.json; no-op
- **step1_disabled_globals_for_this_run**: ["stocks-risk: focus is stock orders/loss limits; this run touches no stock code (stocks/** is a danger zone)","market-fidelity: focus is the fake stock market; not exercised by hacknet/contracts"]
- **step1_note**: security global was already disabled before this run; left as-is. Both disabled globals must be re-enabled at run end.
- **step2_run_scoped_created**: ["hacknet-spend-guard (.tenet/runs/2026-11-26-hacknet-contracts/critics/hacknet-spend-guard.md): reserve/cap/payback/pause/hash ordering, spec §4.1-4.2, §7.1-7.4","contract-oracle (.tenet/runs/2026-11-26-hacknet-contracts/critics/contract-oracle.md): oracle independence, 30-type coverage, no-guess, fake fidelity, main.ts RAM boundary"]
- **applicable_jobs**: to be set after decomposition
