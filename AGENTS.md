# AGENTS.md

You are working on the Bitburner automation suite in this repository. Reply to the user in Danish, concise and concrete. Code, commits, and technical documentation are written in English.

## Non-negotiable rules

1. **Always read `MISTAKES.md` at the start of every task.** When the user corrects you, or you discover a mistake during the work, log it in `MISTAKES.md` immediately in the established format — newest first. The format and examples are in the file.
2. **Always use the Paseo progress tools in detail — even for small tasks.**
   - Start every task with `progress_start` with a descriptive title, subtitle, and `itemLabel`.
   - Create one ticket per real step with `progress_ticket_add` (title, estimate in minutes, status, and optional `source`).
   - Update tickets with `progress_ticket_update` when a step starts, changes stage, finishes, or is blocked. Use `progress`/`detail`/`eta` for longer-running work.
   - Update `progress_ticker` at every new step so the panel always shows what you are doing right now.
   - Add `progress_deliverable_add` for every file, report, or link the user can review.
   - Only finish with `progress_finish` and one precise outcome line when the task is done, every ticket is `done` or `skipped`, and no questions are open.
   - The panel is the user's only insight into progress. Start the run in the worktree/session where the work actually happens.
3. **Read the source before changing it.** `docs/product.md` is the requirement ledger; `STATUS.md`, `docs/ROADMAP.md`, and the relevant specs/research notes describe the current state. Ask instead of guessing when a requirement or interface is unclear.
4. **Preserve the safety and architecture rules.** No secrets in the repository; never delete game files; no magic thresholds outside config (C1); follow the established patterns with pure strategy, guarded executors, separate workers, and fake NS.
5. **Verify before reporting done.** Run the relevant gates: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run test:acceptance`. When game logic changes, rebuild `game-upload/` with `node tools/push.mjs`. Report only what was actually run and passed.
6. **Update documentation with the change.** When behavior, configuration, or known limits change, update `STATUS.md` and the relevant docs in the same change.
7. **Commit in bounded chunks.** Do not commit local tool files such as `.codex/`, `.mcp.json`, `.vitest/`, and `opencode.json`. Push when the user asks, or automatically after the independent Test agent reports PASS under the user's standing auto-push permission.
8. **Build → Review → Test with separate agents.** Every issue or substantial change runs through three roles in order: a Build agent implements and commits, an independent Review agent reads the diff read-only, and a third Test agent verifies every acceptance criterion and runs the full gates. No agent approves its own work. Review must critically challenge the Build (implementation, scope, tests and handoff), and Test must critically challenge both the Review (findings, misses, assumptions) and the Build, not merely repeat their conclusions. Build fixes findings in new commits, and Review/Test are repeated until green. All three roles may and should file good ideas, gaps, and out-of-scope findings they discover as separate GitHub issues (in English, following the issue format) instead of mixing them into the current change. Roles, handoffs, and evidence requirements are in `docs/process.md`.
9. **All documentation and Markdown files must be in English.** This includes `AGENTS.md`, `MISTAKES.md`, `STATUS.md`, `docs/`, READMEs, `game-upload/RUN.md`, GitHub issue/PR descriptions and comments, and commit bodies. Use English section headings such as `Summary`, `Background / Motivation`, `Acceptance Criteria`, `Out of Scope`, and `References`; never use Chinese/Japanese headings or text, even if a local tool or skill template shows them. Only chat replies to the user are in Danish.

## Quick reference

- Product requirements: `docs/product.md`
- Architecture and testing rules: `docs/architecture.md`, `docs/testing.md`
- Development process: `docs/process.md`
- Next steps: `docs/ROADMAP.md`
- Current status: `STATUS.md`
- Build the in-game upload: `node tools/push.mjs`
- Full gates: `npm run typecheck && npm run lint && npm test && npm run test:acceptance`
