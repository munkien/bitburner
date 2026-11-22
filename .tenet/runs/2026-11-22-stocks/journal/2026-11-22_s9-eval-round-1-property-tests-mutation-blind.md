# s9 eval round 1 property tests mutation-blind

type: journal
source_job: eccab4c0-93bc-4959-9b62-053ecfc50847
job_name: Simulation and A9 fixtures
created: 2026-11-22T13:29:44.389Z

## Findings

- **worker**: {"commit":"1b743d4","duration_ms":445881,"gates":"typecheck 0; 61 files/736 tests; props 5/11; sim 3/15; acceptance 2 files/17 twice; lint 0","fixtures":"rally-one 9,890,099,900; rally-five 1,978,011,988 each; crash -3b halt; flat 0; thin 100; short-refusing 1 probe"}
- **eval**: {"code_critic":"FAIL - test_bug x2: property cap check derives capFraction from the action itself (capFraction=1 passes 200 seeds); assertHalt only proves halt=>justified, not breach=>halt (disabling halt passes 200 seeds)","test_critic":"PASS (noted post-S9 repo drift: config.json formatting; fixed in 28f8f9a)","stocks_risk":"PASS","market_fidelity":"PASS"}
- **action**: run S8b (write modes) first because it changes fake write semantics, then retry S9 with independent cap/halt property assertions
