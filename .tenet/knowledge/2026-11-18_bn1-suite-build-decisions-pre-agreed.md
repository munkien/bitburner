# BN1 suite build decisions (pre-agreed)

type: knowledge
source_job: 3e78a311-6740-44af-9d34-68e95cb2daf6
job_name: Findings report
confidence: decision-only
created: 2026-11-18T15:42:38.627Z

## Findings

- **milestone_1**: Headless suite only, no bridge, no UI. Acceptance: fresh save -> suite runs unattended -> w0r1d_d43m0n destroyed -> BN1 marked complete in campaign ledger.
- **suite_build**: Native TypeScript pushed to the game as .ts/.tsx; typecheck-only build (no emit). Full import closure must be pushed before first run.
- **config**: config.json + JSON Schema shared by suite and future UI; presets as JSON documents; no magic numbers in suite code.
- **repo_layout**: npm workspaces monorepo: packages/suite, packages/bridge, packages/ui, packages/config-schema. Bridge/UI directories exist but remain empty until their milestones.
- **bn1_completion**: Destroying w0r1d_d43m0n and recording BN1 complete in the campaign ledger is the only accepted proof.
- **test_runner**: Vitest for unit/property/simulation layers; `npm test` as the single command doctrine promises.
- **still_open_for_build_interview**: Spending autonomy defaults (auto-buy home RAM / cloud servers / hacknet within caps) and preset aggressiveness (conservative|balanced|aggressive). Agent may propose defaults; user confirms at build interview.
