# in-game finding ns.write defaults to append and corrupts status/ledger

type: journal
source_job: 897a0271-ead7-4c27-bbe8-d5630ec7d43c
job_name: Orchestrator integration
created: 2026-11-22T13:26:14.846Z

## Findings

- **symptom**: /data/status.json grows without bound in-game.
- **root_cause**: v3.0.1 src/NetscriptFunctions.ts:1080 defaults ns.write mode to 'a' (append). writeStatus (loop.ts:143), persistLedger (ledger.ts:96) and the corrupt-ledger write (ledger.ts:135) pass no mode, so every tick appends a full JSON object.
- **impact**: status.json unbounded; ledger.json becomes concatenated JSON and fails to parse on the next start (quarantine -> run loses its ledger); this is a latent milestone-1 defect that the fake masked.
- **harness_gap**: testing/fileSystem.ts:59 defaults write mode to 'w' instead of the game's 'a', so no test could catch it.
- **fix_job**: S8b registered: explicit 'w' at every overwrite site, fake default 'a', regression tests (single object after repeated writes).
- **operator_workaround**: kill main.ts to stop growth; delete /data/status.json; a restart before the fix will quarantine the concatenated ledger.
