# test:acceptance red by design (F5/F6)

type: journal
source_job: 059f82bb-b8a4-4ab3-9238-932eaf606a3e
job_name: unknown
created: 2026-11-21T10:19:35.900Z

## Findings

- **result**: exit 1: pins packages/suite/src/simulation/runBn1Simulation and packages/suite/src/testing/fixtures, not built until F5/F6
- **note**: expected by design; F6 owns test:acceptance
