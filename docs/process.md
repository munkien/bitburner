# Development process: Build → Review → Test

Every issue or non-trivial change moves through three independent roles, in
order. **No agent approves its own work.** A Build agent implements, a separate
Review agent reads the diff, and a separate Test agent verifies the acceptance
criteria and gates. Findings go back to Build in new commits; Review and Test
are repeated until clean.

## Roles

Each role is adversarial toward the previous role(s): Review challenges Build,
and Test challenges both Review and Build. Passing a role means surviving
scrutiny, not collecting a rubber stamp.

### 1. Build

The Build agent owns the implementation and commits.

1. Read `MISTAKES.md`, the issue body and all issue comments. Confirm
   `Status: Ready` and that the completion form is a code/test/doc change.
2. Implement against the issue's `## Acceptance Criteria` and `## Out of Scope` only.
   Keep unrelated fixes out; create an issue for unrelated findings.
3. Commit in bounded, meaningful commits. Never amend or rewrite history to hide
   review fixes.
4. Run the relevant local checks (`npm run typecheck`, `npm run lint`, targeted
   tests) before handing off. Rebuild `game-upload/` when game code changes.
5. Update the Progress panel with tickets, ticker, deliverables and a final
   `progress_finish` when the task is done.
6. Hand off to Review with:
   - issue number, base and head commit SHAs;
   - what changed and why (file list);
   - tests actually run and their results;
   - known limits or open questions.

Build does not close the issue.

### 2. Review

The Review agent is a fresh session/subagent that did not write the code. It is
read-only: it never edits code or commits. Its job is to challenge Build's work,
not to approve it politely.

1. Read the issue (body + comments), `AGENTS.md` and the diff from
   `base..head`. Inspect callers and tests as needed.
2. Critically challenge Build's implementation, scope decisions, architecture,
   tests and handoff claims: look for what is missing, wrong, over-broad,
   under-tested or misleading, not just what matches the summary.
3. Check correctness, scope discipline, architecture boundaries, C1 threshold
   rules, safety/spend guards, durable state and test quality. Verify that tests
   can fail and were not weakened.
3. Report findings as a list, each with severity, file:line and a concrete
   reason:
   - **critical** — must be fixed before Test/merge;
   - **warning** — should be fixed or explicitly justified;
   - **info** — observation, no action required.
4. If there are no findings, say so explicitly after genuinely trying to break
   the change. A review that only repeats the Build summary is not a review.

Build fixes critical findings in new commits and requests Review again. Build
decides on warnings and records reasons for any it defers.

### 3. Test

The Test agent is another separate session/subagent. It also does not edit code
or weaken tests. Its job is to challenge both Build's implementation and
Review's findings: a missed bug or an unsupported "looks good" is a Test finding
against Review.

1. Read the issue acceptance criteria, the Review report and confirm the head
   commit matches the reviewed commit.
2. Critique Review as well as Build: verify that Review's findings are accurate
   and actionable, look for issues Review missed, and call out any Review claim
   that is not supported by evidence. Record these as findings against Review
   and/or Build in the Test report.
3. Run the full gates from a clean state:
   - `npm run typecheck`
   - `npm run lint`
   - `npm test`
   - `npm run test:acceptance`
   - `node tools/push.mjs` (or `--dry-run` when no game files changed)
4. Walk each acceptance criterion and mark it `✓` (verified with evidence),
   `✗` (failed) or `?` (needs human judgement), naming the test/command/log that
   proves the result.
5. Run any issue-specific scenario or smoke check described in the acceptance
   criteria. Do not claim a check passed without showing the result.
6. Report failures back to Build with the exact failing output, and send Review
   findings where Review missed or misstated something. Build fixes in new
   commits, then Review and Test rerun as needed.
7. When every criterion is `✓` (or `?` has an explicit human sign-off), the
   Review challenges have been addressed or explicitly justified, and all gates
   pass, report the final verdict with commands, counts and any residual limits.
   Only then may the issue be closed/merged.

## Ideas and gap logging (all roles)

Build, Review, and Test agents can all create GitHub issues for good ideas,
missing capabilities, unrelated bugs, or test gaps they discover while working.
This is expected and does not require extra permission from the user.

- Keep the current change focused: never mix an unrelated idea or fix into the
  current issue/branch. File it as a new issue instead.
- Search existing open and closed issues first. If an idea already exists, add a
  comment with the new context instead of opening a duplicate.
- Write every issue in English with the repository format:
  `Status: Ready|Draft`, `## Summary`, `## Background / Motivation`,
  `## Acceptance Criteria`, `## Out of Scope`, and `## References`.
  Include a link to the issue/commit where the idea came from.
- Build files unrelated findings and follow-up ideas noticed while implementing.
- Review files broader ideas or issues that are not blocking the reviewed diff,
  in addition to reporting diff findings to Build.
- Test files flaky behavior, missing coverage, edge cases, and gaps discovered
  by running the gates or acceptance criteria.
- Issue authors do not close or approve their own issues; normal Review/Test
  roles apply when the idea is implemented.

## Handoff protocol

Use one issue/PR per branch and pass work forward explicitly:

```text
Issue: #<n> — <title>
Role: Build | Review | Test
Base: <sha>  Head: <sha>
Summary: <what changed or what was verified>
Evidence: <commands + results, or findings with file:line>
Next: <Review | Build | Test | Done>
```

Use the Progress panel in every role: Build shows tickets/deliverables, Review
posts its findings summary, and Test shows each gate and acceptance result.
Comments and findings stay on the issue so the next session has the full trail.

## Tooling

When the runtime offers these skills/sessions, use them instead of performing
all roles in one context:

- `issue-dispatch` / `issue-implement` — Build orchestration and worker.
- `cross-review` — independent Review agent over `base..head`.
- `acceptance-check` — independent Test agent over the issue acceptance list.

In OpenCode/Paseo, spawn separate subagent sessions for Review and Test with the
issue/diff context and read-only expectations. A subagent that helped build is
not independent and cannot review or sign off that build.
