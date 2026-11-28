# Pinned Bitburner v3.0.1 source location

type: knowledge
source_job: 57f442ca-98ee-4776-bcd5-e559b3ac8093
job_name: Contract fixtures (from game source) + 30 solvers
confidence: implemented-and-tested
created: 2026-11-28T12:25:56.865Z

## Findings

- **permanent_path**: /home/munkien/.local/share/bitburner-src-3.0.1 — use this in specs and job prompts. /tmp/opencode/bitburner-src-3.0.1 is on tmpfs and is wiped on every reboot.
- **provenance**: Verified 2026-11-28: src/ is byte-identical to the official GitHub tag v3.0.1 (commit 3162fd2590e221eadd0c0fbd46151913f7c4c41c) of bitburner-official/bitburner-src. Tag tarball sha256 523e9d4beca38a23571d63e4ed56d7d1b77ce2c7d66b9d74d2423252e6ffb640.
- **re_download**: curl -sSL https://github.com/bitburner-official/bitburner-src/archive/refs/tags/v3.0.1.tar.gz | tar xz -C ~/.local/share   # creates ~/.local/share/bitburner-src-3.0.1; check sha256 of the tarball matches above
- **restore_tmp_path_for_old_prompts**: mkdir -p /tmp/opencode && ln -sfn ~/.local/share/bitburner-src-3.0.1 /tmp/opencode/bitburner-src-3.0.1   # hacknet-contracts run docs and prompts reference the /tmp path
- **fixture_generator**: tools/gen-contract-fixtures.mjs takes the source path as its first argument, so it works with either location.
