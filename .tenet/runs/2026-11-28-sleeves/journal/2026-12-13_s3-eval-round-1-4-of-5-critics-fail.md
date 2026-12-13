# S3 eval round 1 — 4 of 5 critics fail

type: journal
source_job: 8018f678-eea5-4842-81ff-fe855d2cfe81
job_name: Worker runtime: observe, execute, state, status, run, worker, scenario driver (worker mode), property test
created: 2026-12-13T06:35:05.831Z

## Findings

- **job**: S3 Worker runtime, commit 6705f16, completed ~1555s
- **eval_mode**: parallel; 33/38 acceptance green (Scenario 2 x4, Scenario 6 await S5 viaMain)
- **critics**: {"code_critic":"FAIL - product_bug: gym writes never re-check pause/cap after live money re-read (Iron Law 6); product_bug: observe maps transient getPlayer/getResetInfo throw to unavailable and worker exits, spec 7.1 allows exit only on lost access; test_bug: spend-guard prop test guards cap check with if(spent>0) hiding gym-only over-cap; product_bug: run/worker exit on override-disable while launch only checks base enabled (launch fix belongs to S4)","test_critic":"FAIL - test_bug: setToFactionWork false -> rejectedWork has no runtime test (mutant survives)","sleeve_spend_guard_critic":"FAIL - test_bug: travel cost accumulation, spendStop short-circuit, shock==0 boundary unpinned (mutants M3/M5/M13/M14 survive)","sleeve_manual_coexistence_critic":"FAIL - product_bug: throwing gang namespaces become gangFaction null, dropping gang-faction exclusion; test_bug: write-only-when-desired guard and cross-sleeve faction pre-check untested","sleeve_fake_fidelity_critic":"PASS"}
- **action**: Consolidated all S3 findings into one tenet_retry_job enhanced prompt; cross-job override gap split: S3 keeps worker/run semantics, S4 fixes launch.
- **decision**: retry S3
