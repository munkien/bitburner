# operator reserve changed to 10b

type: journal
source_job: 897a0271-ead7-4c27-bbe8-d5630ec7d43c
job_name: Orchestrator integration
created: 2026-11-22T13:22:27.125Z

## Findings

- **directive**: From now on the shared reserve is 10B.
- **change**: config.json and the preview copy game-upload/data/config.json: spending.reserve = 1e10 and augmentations.keepReserve = 1e10, so effectiveReserve = 10B.
- **note**: augmentations.keepReserve was previously 500B and dominated effectiveReserve; lowering only spending.reserve would NOT have changed the effective value.
- **validation**: config-schema tests 3 files / 85 tests pass
- **preview_math**: with 229B: 30.2B access leaves ~198.8B, allocatable ~188.8B
