# adapter switched to opencode deepseek-flash for F5 retry

type: journal
source_job: 8f5d398b-ea52-4d35-88b0-4dadfc438161
job_name: Run recording and extraction
created: 2026-11-21T19:46:26.760Z

## Findings

- **root_cause**: Held failed job F5c (and F5, F5b) because Claude Code adapter hit the account weekly limit (429 usage_limit_reached, resets Nov 26 2am Europe/Copenhagen). num_turns=1, zero tokens.
- **fix**: default_agent set to opencode in live SQLite config (the running MCP server reads default_agent per dispatch) and in .tenet/.state/config.json; config.json also carries default_agent_model=deepseek/deepseek-flash for future restarts. Because default_agent_model is only read at server startup (unset on the running instance), ~/.config/opencode/opencode.json now pins model=deepseek/deepseek-flash so nested `opencode run` uses it instead of tidepool-alpha-free. Verified with a direct `opencode run` smoke test.
- **verified**: opencode CLI 2.x accepts `run <prompt> --format json`; adapter appends --model after `run` only when the server resolved a model, so global config is the effective pin now.
- **next**: Retry F5 (BN1 completion chain) to complete + eval, then F5b, F5c, then dispatch F6 acceptance verification.
- **caution**: Do not pkill 'tenet serve' from a shell whose command line contains that string; the live DB config update avoids needing a restart.
