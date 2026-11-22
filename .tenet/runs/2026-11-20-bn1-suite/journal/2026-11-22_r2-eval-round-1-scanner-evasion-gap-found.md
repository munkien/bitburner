# r2 eval round 1 scanner evasion gap found

type: journal
source_job: 244446e8-2d31-4436-880d-6d6c8d3f3ec5
job_name: Strengthen restart/install/resource-safety acceptance tests
created: 2026-11-22T08:31:05.759Z

## Findings

- **worker**: {"commit":"3ea961d","duration_ms":722027,"gates":"typecheck 0; 44 files/365 tests; props 9; sim 5; acceptance 11 (32.41s); lint 0; format 0"}
- **eval**: {"code_critic":"FAIL - test_bug: static safety scanner blind to optional chaining (ns?.write), computed string member (ns['write']), aliases and destructuring; network detection misses navigator.sendBeacon / new globalThis.WebSocket","test_critic":"FAIL - test_bug x2: same evasion (proved with a scratch file); scenario 6 install assertion compares calls to events, so duplicating the action + emitting two events passes; scenario 5 zero-tick resume not asserted","suite_invariants":"PASS - gates + 4 mutation checks green; accepted the /data/runs allow-list deviation"}
- **resolution**: retry R2 with a scanner that resolves QuestionDotToken, string-literal element access, aliases and destructuring; add red synthetic cases; strengthen scenario 6 to distinct install payloads and scenario 5 to assert next.ticks === 2
- **tree**: clean at 3ea961d except generated status files and orchestrator journal
