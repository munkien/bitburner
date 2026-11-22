# R1 cancelled supervisor auto-spawn stays manual

type: journal
source_job: 81a4239e-2446-4bec-bcd4-3008d0f49a7f
job_name: Automatic supervisor bootstrap for bridge restarts
created: 2026-11-22T06:41:58.813Z

## Findings

- **decision**: User cancelled R1 after auditing that supervisor.ts already works. Manual `run supervisor.ts` stays; main.ts will not auto-spawn it.
- **audit**: Supervisor restart handshake implemented and tested. Managerial gaps were: no auto-start, and the bridge never reads /data/restart.ack.json.
- **docs_updated**: ["file-sync-watch.md (declined section)","roadmap.md B3.5","decomposition.md mid-run additions"]
- **remaining_gap**: Bridge-side ack verification (design acceptance criterion 6) still open for milestone 2.5.
- **code_changes**: none
