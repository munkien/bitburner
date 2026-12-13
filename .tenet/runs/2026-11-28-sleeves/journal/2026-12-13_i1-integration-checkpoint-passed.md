# I1 integration checkpoint passed

type: journal
source_job: 4e2d3fde-f4a0-4bde-93f6-43bd6b5a19ca
job_name: Integration checkpoint: sleeves worker + main
created: 2026-12-13T07:22:17.704Z

## Findings

- **job**: I1 integration checkpoint at HEAD fbd6778
- **gates**: typecheck, npm test 99 files/1427, test:props, lint, format:check, push --dry-run (7 bundles, sleeves/worker.ts 98,364B) all pass
- **acceptance**: filtered sleeves 33 pass; existing acceptance 29/29; full acceptance 62 pass, 5 fail - all Scenario 2 (x4) and Scenario 6 blocked on S5 viaMain
- **eval**: code_critic PASS, test_critic PASS; 3 run-scoped critics skipped inapplicable
- **non_blocking**: ajv strict-mode warnings on sleeves schema (phases/augs/covenant); test:sim out of I1 scope
- **decision**: proceed to S5
