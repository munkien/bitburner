# S5 round-3 eval attribution recurrence

type: journal
source_job: 95608fdd-b36f-4815-8bc8-eb4fd800c0a7
job_name: Final assembly: viaMain driver, 24 h sim, end-to-end integration, acceptance green
created: 2026-12-13T08:42:14.793Z

## Findings

- **round**: 3
- **commit**: 22d4532
- **verdicts**: {"code_critic":"FAIL (product_bug: post-tick driver/fake throws outside the worker try/catch still rejected as 'main crashed'; reproduced via playerActions sleeve:7)","test_critic":"PASS (nit: redundant workerFailure guard)","sleeve_spend_guard_critic":"PASS","sleeve_manual_coexistence_critic":"PASS","sleeve_fake_fidelity_critic":"PASS"}
- **action**: Retry 3 dispatched with a changed approach: phase-tagged ViaMainPhaseError instead of per-site try/catch, classification in onEvent driven by tag, plus the exact reproduction test asserting the message does not contain 'main crashed'.
- **pattern_note**: Same attribution function failed three rounds with progressively finer cases; per safety rules the approach was rotated rather than repeating the same patch. If round 4 still fails on this function, escalate to the adviser before another retry.
- **note**: F1 remains held.
