# concurrency incident: manual retry raced a server-registered remediation job (F1b)

type: journal
source_job: 5939c085-d3a4-4469-b9ac-5823040a306c
job_name: Mock-NS harness and fake Remote API
created: 2026-11-21T12:56:28.578Z

## Findings

- **incident**: After F1 eval failed, orchestrator called tenet_retry_job on 5939c085 while the server had also registered a remediation job F1b (d8c9481a, 'Harness eval fixes'). Two claude-code workers ran concurrently in the same working tree at 13:54/13:55.
- **impact**: Shared files were rewritten mid-flight (fileSystem.ts export changed, constants.ts / bn1-fixture.json / remote-api.json added). The retry worker detected the race and stopped without committing; tree was left with typecheck failing. F1b is now running on the dirty tree.
- **recovery**: Let F1b (d8c9481a) complete and own the fix; do not start a second worker on F1/F1b.
- **policy**: Before any tenet_retry_job, call tenet_continue() and check running_jobs plus any newly registered remediation jobs. If the server already dispatched a remediation job for the failure, wait on that instead of retrying manually.
- **fixture_number_correction**: Retry worker read bitburner-src v3.0.1 ServerData: n00dles maxMoney is 25x base money (70000 starting -> 1.75M max), foodnstuff 50M max, foodnstuff growth 5, sigma-cosmetics growth 10, CSEC hacking level randomized 51-60. The earlier code_critic finding (n00dles 70k max) used the starting-money field, not maxMoney.
- **getSaveFile_contract**: v3.0.1 binary save is a string of one char per byte (String.fromCharCode / charCodeAt), not base64.
- **outstanding**: F1b must apply the 5 remediation items (request validation, fixture values, getSaveFile shape, C1 rule relaxation, missing NS tests) and commit.
