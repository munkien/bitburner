# S5 eval round 2 — crash-test misattribution

type: journal
source_job: 95608fdd-b36f-4815-8bc8-eb4fd800c0a7
job_name: Final assembly: viaMain driver, 24 h sim, end-to-end integration, acceptance green
created: 2026-12-13T08:33:12.260Z

## Findings

- **job**: S5 Final assembly retry 1, commit debae0e
- **gates**: typecheck, lint, format, npm test 1447, props 15, sim 21, acceptance 67/67, push dry-run all pass
- **critics**: {"code_critic":"FAIL - test_bug: sleeves-scenario-viamain-crash.test.ts injects a throw into runSleevesOnce (worker eval) not main's tick, so the loop records a worker failure as a main crash and the test pins the wrong wording; no test crashes main's own runTick/shouldCrash.","test_critic":"PASS","sleeve_spend_guard_critic":"PASS","sleeve_manual_coexistence_critic":"PASS","sleeve_fake_fidelity_critic":"PASS"}
- **action**: retry S5 retry 2: inject failure in main's own runTick/shouldCrash, distinguish main crash from worker failure, correct wording assertions.
- **decision**: retry S5 (retry 2)
