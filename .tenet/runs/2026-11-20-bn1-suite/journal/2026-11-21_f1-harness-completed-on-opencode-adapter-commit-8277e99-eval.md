# F1 harness completed on opencode adapter — commit 8277e99, eval round 2 dispatched

type: journal
source_job: 5939c085-d3a4-4469-b9ac-5823040a306c
job_name: Mock-NS harness and fake Remote API
created: 2026-11-21T13:07:11.199Z

## Findings

- **commit**: 8277e9978cc8556d8e9d54f477ad04d03709f3fa (tenet(f1-harness): address eval findings)
- **direct_gates**: typecheck 0; npm test 9 files 88/88 in 376ms; lint 0; format:check 0
- **deliverables**: fakeRemoteApi defensive validation with 6 malformed-body tests; source-pinned v3.0.1 fixture table (maxMoney = 25x startingMoney; n00dles 1.75M growth 3000; CSEC source-zero money/growth, level sample 54); getSaveFile char-per-byte binary contract; quantity-aware C1 rule (allows 0/1/100); harness-fake-ns-coverage tests for all named NS methods and negative paths
- **verified_against_source**: checked bitburner-src v3.0.1 src/Server/data/servers.ts: n00dles serverGrowth 3000, CyberSecServer moneyAvailable 0/growth 0/maxRamExponent 3, CSEC requiredHackingSkill 51-60 — fixture matches
- **eval**: round 2 dispatched: code_critic 053c1e4c, test_critic 395888f3, suite_invariants aa7fa242
- **adapter**: opencode default with deepseek/deepseek-flash; claude-code unavailable until 15:40 (5h limit)
