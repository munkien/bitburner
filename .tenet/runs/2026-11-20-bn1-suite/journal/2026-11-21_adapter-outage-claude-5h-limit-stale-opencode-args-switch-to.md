# adapter outage: claude 5h limit + stale opencode args; switch to opencode adapter

type: journal
source_job: 5939c085-d3a4-4469-b9ac-5823040a306c
job_name: Mock-NS harness and fake Remote API
created: 2026-11-21T13:02:18.370Z

## Findings

- **root_cause_1**: claude-code adapter hit the account 5-hour usage limit (429 usage_limit_reached, resets 15:40 Europe/Copenhagen). Dev retries failed instantly with 'claude exited with code 1'.
- **root_cause_2**: opencode adapter initially failed instantly with 'Unrecognized flag: --model/--format in command opencode'. Direct test proved `opencode run <prompt> --format json [--model M]` works (v2.2.1), so the failure was stale in-memory adapter args in an older tenet serve instance.
- **fix**: Set default_agent=opencode + default_agent_model=deepseek/deepseek-flash via `tenet config`, killed the stale `tenet serve` processes so the MCP host respawned with fresh config. F1 retry (retry 4) now runs normally on opencode.
- **caution**: Do not use `pkill -f 'tenet serve'` from a shell whose own command line contains that string — it kills the shell too; use exact PIDs.
- **other_orchestrator**: A second Tenet server instance (013860fa/other session) created F1b/F1c and an extra eval round, and cancelled workers as 'cancelled by user'. That location has shut down; only one orchestrator remains.
- **config**: default_agent: opencode; default_agent_model: deepseek/deepseek-flash; no adviser configured.
