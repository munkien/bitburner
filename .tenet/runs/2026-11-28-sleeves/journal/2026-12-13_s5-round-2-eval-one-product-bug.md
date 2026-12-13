# S5 round-2 eval one product bug

type: journal
source_job: 95608fdd-b36f-4815-8bc8-eb4fd800c0a7
job_name: Final assembly: viaMain driver, 24 h sim, end-to-end integration, acceptance green
created: 2026-12-13T08:33:20.494Z

## Findings

- **round**: 2
- **commit**: debae0e
- **verdicts**: {"code_critic":"FAIL (product_bug: worker failures surface as orchestrator exceptions inside runOrchestrator's try and are mislabeled 'main crashed'; worker crash test pins the wrong label; no real main-tick crash test)","test_critic":"PASS (3 non-blocking: ns-call regex only matches ns.<fn>; crash test does not prove no worker evaluation ran; tight-wallet sim does not isolate the strategy gym-cost layer)","sleeve_spend_guard_critic":"PASS","sleeve_manual_coexistence_critic":"PASS","sleeve_fake_fidelity_critic":"PASS (73.2 GB derivation accepted)"}
- **action**: Retry 2 dispatched with focused fix: distinguish 'worker evaluation failed' from 'main crashed', add a real main-tick crash test, keep all retry-1 fixes.
- **note**: F1 remains held pending until S5 eval is fully green.
