# Run-end critic lifecycle sleeves

type: journal
source_job: c505cb1e-20c6-4569-945b-9f5ebffb4eca
job_name: Final integration: all gates + full acceptance
created: 2026-12-13T09:00:34.237Z

## Findings

- **dropped_run_scoped**: [{"id":"sleeve-spend-guard","reason":"passed on every applicable job; no failure caught"},{"id":"sleeve-manual-coexistence","reason":"passed on every applicable job; no failure caught"},{"id":"sleeve-fake-fidelity","reason":"caught a real failure (73.4 -> 73.2 GB) but its prompt is sleeve-specific; repo-wide lesson captured as a project/testing.md doctrine proposal instead of a global critic"}]
- **restored_globals**: ["stocks-risk","market-fidelity"]
- **left_disabled**: ["interaction_e2e (no browser surface in this project config)","security (globally disabled by project choice)"]
- **doctrine_proposals**: 1 proposal for project/testing.md (A8 gate layering + fake-fidelity rule) in .tenet/runs/2026-11-28-sleeves/doctrine-proposals.md
