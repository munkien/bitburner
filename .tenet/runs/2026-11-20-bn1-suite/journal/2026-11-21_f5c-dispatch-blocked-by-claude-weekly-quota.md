# F5c dispatch blocked by claude weekly quota

type: journal
source_job: 8f5d398b-ea52-4d35-88b0-4dadfc438161
job_name: Run recording and extraction
created: 2026-11-21T17:31:47.889Z

## Findings

- **job**: F5c Run recording and extraction
- **outcome**: dispatch failed, no deliverable, eval not started
- **root_cause**: Claude Code adapter returned API 429 usage_limit_reached: weekly limit, resets Nov 26 2am Europe/Copenhagen. num_turns=1, zero tokens, terminal_reason=api_error.
- **config_state**: .tenet/.state/config.json = {"default_agent":"claude-code"} (modified 2026-11-21 16:44); no default_agent_model, no adviser configured.
- **precedent**: Same outage earlier in run resolved by default_agent=opencode + default_agent_model=deepseek/deepseek-flash plus serve restart; F1 then ran normally.
- **remaining**: F5c is the last dev job; F6 acceptance verification (report_only integration_test) follows it.
- **decision**: Escalated to user: no adviser configured. Options are re-point adapter to opencode/deepseek-flash, wait for quota reset, or another approach.
- **retry_state**: Job left failed; no retry dispatched yet.
