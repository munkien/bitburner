# Mistakes

Mistakes I have been corrected on. Read at the start of every task. Newest first.

Format per entry: date · what went wrong · correct behavior · where it applies.

## 2026-12-17 — Deferred Bladeburner even with The Blade's Simulacrum installed

- **Mistake:** Made the Homicide crime defer all Bladeburner actions unconditionally.
- **Correct:** The Blade's Simulacrum allows Bladeburner actions and regular work (including committing crimes) simultaneously; only defer Bladeburner when the player does not own it.
- **Applies to:** Player crime and Bladeburner coordination.

## 2026-12-17 — Progress ticker left on the first step while work continued

- **Mistake:** Started the Paseo Progress run and T01, then kept reading and designing without moving T01 to done, starting T02 or updating the ticker. The user had to ask about progress again.
- **Correct:** Update `progress_ticket_update` and `progress_ticker` at every step transition, before continuing the work, so the panel always reflects the current step.
- **Applies to:** All tasks in this repository.

## 2026-12-17 — Worked in the shared checkout before creating a worktree

- **Mistake:** Started investigating in `/home/munkien/Documents/bitburner4` on `master` while another session had uncommitted changes in the same tree. The user had to remind me to use a worktree.
- **Correct:** Create and move into a dedicated git worktree before investigating or editing, verify the top-level path and commit, and leave the shared checkout untouched.
- **Applies to:** All bug fixes and tasks in this repository.

## 2026-12-17 — Used the OpenCode worktree tool from the wrong repository checkout

- **Mistake:** `worktree_create` produced a detached worktree from `/home/munkien/Documents/Bitburner2` (the other Bitburner checkout) whose `AGENTS.md` pointed at the pullboard workspace, not this repository.
- **Correct:** Verify `git rev-parse --show-toplevel` and `git log` immediately after creating a worktree; if it belongs to another checkout, remove it without touching it and create the worktree explicitly with `git -C /home/munkien/Documents/bitburner4 worktree add` from the right repository.
- **Applies to:** All worktree/session setup for this repository.

## 2026-12-16 — Standing auto-push permission not recorded in AGENTS.md

- **Mistake:** Treated the user's "when the Test agent is happy, you may push automatically" as a chat-only instruction and did not persist it in `AGENTS.md`.
- **Correct:** Record general workflow rules and standing permissions in `AGENTS.md` in the same task so later sessions follow them.
- **Applies to:** Repository workflow rules and standing user permissions.

<!-- Example:
## 2026-01-01 — Guessed the hourly rate
- **Mistake:** Wrote an invoice draft with an assumed hourly rate instead of asking.
- **Correct:** Stop and ask at most 3 short questions when the hourly rate is missing from the customer file.
- **Applies to:** All invoicing and quote tasks.
-->

## 2026-12-16 — Chinese/Japanese headings in documentation and GitHub issues

- **Mistake:** Used Japanese-language section headings from the issue-creation skill template in GitHub issues and referenced them in `docs/process.md`. The user perceives this as Chinese and requires all documentation and `.md` files to be in English.
- **Correct:** Write all documentation, `.md` files, issue/PR descriptions, comments, and commit bodies in English. Use English headings such as `Summary`, `Background / Motivation`, `Acceptance Criteria`, `Out of Scope`, and `References`. A local skill template does not override the repository language rule. Only chat replies to the user stay in Danish.
- **Applies to:** All documentation, Markdown files, GitHub issues/PRs/comments, and commit messages.

## 2026-12-15 — Progress was only reported after the user asked

- **Mistake:** Worked through several steps without starting a run in the Paseo Progress panel, leaving it empty until the user asked for an ETA and reminded me to use the progress tools.
- **Correct:** Always start `progress_start` at the beginning of the task, create tickets for each step, update `progress_ticker` at every new step, add deliverables, and finish with `progress_finish`. This applies to small tasks too.
- **Applies to:** All tasks in the repository. Now in `AGENTS.md` rule 2.

## 2026-12-15 — Started moving module workers off home before confirming scope

- **Mistake:** Interpreted "move things out of main.ts" as also moving all long-running module workers away from `home`, and changed the launchers before the user clarified that workers may stay on `home` — only the hack batcher should use all servers.
- **Correct:** Confirm scope and what is actually being moved before starting larger refactors; revert immediately when the clarification arrives.
- **Applies to:** Architecture and refactoring tasks, especially when several modules are touched.
