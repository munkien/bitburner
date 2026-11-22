# s8 accepted and preview build produced

type: journal
source_job: 897a0271-ead7-4c27-bbe8-d5630ec7d43c
job_name: Orchestrator integration
created: 2026-11-22T13:14:22.494Z

## Findings

- **worker**: {"commit":"598210d","duration_ms":436565,"gates":"typecheck 0; 59 files/724 tests; props 9; sim 5; lint 0; format 0; BN1 11/11"}
- **eval**: 4/4 PASS
- **deviations**: ["cadence gates decision/action; observation still runs for status","normalizer fills tuning only; portfolio/openOrders derived at use sites"]
- **preview**: {"command":"node tools/push.mjs","output":"game-upload: main.ts 173625B, supervisor.ts 2223B, 3 workers, data/config.json 1691B (identical to repo config)"}
- **note**: preview is the S8 build before S9 acceptance; docs/install.md RUN.md is stale about bundling
