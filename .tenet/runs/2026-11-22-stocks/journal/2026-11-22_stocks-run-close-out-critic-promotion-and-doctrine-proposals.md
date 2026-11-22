# stocks run close-out critic promotion and doctrine proposals

type: journal
source_job: d1fe4af7-ebad-479e-8d9c-b15ff3a34209
job_name: Acceptance verification
created: 2026-11-22T14:34:48.151Z

## Findings

- **s10**: {"verdict":"PASS","gates":"typecheck 0; 62 files/753 tests; props 11 (200 seeds); sim 15; acceptance 17 twice; lint 0; format 0; six fixtures exact"}
- **critic_lifecycle**: {"promoted":["stocks-risk -> .tenet/critics/stocks-risk.md","market-fidelity -> .tenet/critics/market-fidelity.md"],"reason":"both caught real failures that triggered dev retries this run (reserve bypass/cadence/cap bugs; enum/write-mode/namespace fidelity), and both risks are repo-wide","disabled_globals":"none disabled by tailoring; interaction_e2e/security remain as configured"}
- **doctrine_drift**: {"proposals_file":".tenet/runs/2026-11-22-stocks/doctrine-proposals.md","count":2,"items":["project/testing.md: fake must model the real API surface/defaults","project/architecture.md: NsPort is a source-verified contract"]}
- **known_gaps**: ["order-book fill/impact fidelity gaps carried to milestone 3","realizedPnl is mark-based by design","in-game preview still being validated by the operator"]
