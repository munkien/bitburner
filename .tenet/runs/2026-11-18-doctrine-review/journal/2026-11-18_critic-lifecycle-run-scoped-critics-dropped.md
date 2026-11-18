# critic lifecycle: run-scoped critics dropped

type: journal
source_job: b9b34f0d-f021-455a-8eaa-25a6a0fd4b27
job_name: Acceptance verification
created: 2026-11-18T21:05:29.067Z

## Findings

- **dropped**: ["evidence-citation","requirement-traceability"]
- **reason**: Both passed on every job they ran against and caught no real failure, so neither met the promote-to-global condition.
- **restored**: interaction_e2e re-enabled (disabled only for this Markdown-only run).
- **untouched**: security remains disabled with its prompt file still missing (pre-existing; noted earlier in this run).
- **drift_review**: No doctrine drift notes were written by any job; no proposals generated.
