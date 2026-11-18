# Interview: Bitburner v3 Automation — Doctrine Review

Date: 2026-11-18
Mode: Standard
Rounds: 1

## Mode Selection
- Prompt shown: "Recommended: **Quick**. Rationale: the task is a bounded read-only review of five existing doctrine files — low ambiguity, no implementation, single coherent deliverable. Which mode?" Options: Quick / Standard / Full.
- User response: Override to Standard.
- Selected mode: standard
- Selection basis: explicit_user_choice

## Task Frame (established before interview)
- Prompt shown: "The workspace has rich project doctrine (.tenet/project: overview, architecture, product, testing, design) but no implementation code yet. What do you want this Tenet run to do?" Options: Build from doctrine / One specific feature / Fix-finish existing work / Review the doctrine first.
- User response: **Review the doctrine first** — do not build yet; analyze the existing `.tenet/project/*.md` for gaps, contradictions, or unscoped areas and report before committing to a run.
- Git decision (separate prompt): "This directory has no git repo. How should I handle it?" Options: Leave as-is / git init here / Ask again later.
- User response: **git init here**.
- Action taken: `git init` performed in `/home/munkien/Documents/bitburner4`. Repo initialized empty (all paths untracked at init).

## Clarity Score
- Round 1: Goal 0.80, Constraints 0.70, Success 0.85 -> total 0.785 (below 0.8 gate)
- Gaps returned: success criteria unratified; classification rubric never asked; backlog sizing/timing unspecified; model tier defaulted; `.tenet/` git policy left open; no security/performance constraints stated.
- Round 2 (below) closes all six; re-validation recorded after Round 2.
- **Round 2 (final): Goal 0.85, Constraints 0.80, Success criteria 0.85 -> total 0.835 / 0.8 required. PASSED.**
- Residual non-blocking notes from the validator (carried into spec, not re-interviewed): no numeric coverage floor; rubric class definitions should be written down in the report's method section; backlog effort estimates should be ranges; research sources/method should be named in the research files; review timing declared N/A by user.

## Round 1

### Questions Asked
1. What should the review produce: report only, report + prioritized remediation backlog, or report + backlog + direct fixes?
   > **Report + backlog.** Findings report plus an ordered, sized remediation backlog naming which doctrine file each fix touches. No direct edits to `.tenet/project/**` in this run.
2. How should the review treat the four `architecture.md` § Known Unknowns and the `testing.md` § Verification Gaps?
   > **Research them too.** Web-research the Remote API wire protocol and the v3.0.x script/module format during this run; write findings to `.tenet/runs/2026-11-18-doctrine-review/research/`. Remaining unknowns recorded as risk items.
3. Should the review also assess build-readiness / decomposability, or only internal coherence?
   > **Yes — include it.** Judge whether phase 04 could derive a viable job DAG today, including first-job ordering (repo skeleton -> mock-ns harness -> fake Remote API server -> features) and whether any requirement is unbuildable as scoped.
4. Review standard — what bar defines a "gap" or "contradiction"?
   > _(not asked as a separate prompt; folded into Q1-Q3. Acceptance criteria fixed instead — see Success Criteria below.)_

### Decisions Made
- **Deliverable:** findings report + prioritized remediation backlog. Path: `.tenet/runs/2026-11-18-doctrine-review/review.md`.
- **Scope is doctrine only.** No implementation. `.tenet/project/**` is read-only for this run; remediation is proposed, not applied.
- **Research is in scope** for the two hard blockers: Remote API wire protocol and v3.0.x suite script/module format. Findings under `research/`.
- **Build-readiness is in scope:** DAG viability, first-job ordering, and any requirement unbuildable as written.
- **Git:** repo initialized in this directory per user decision. `.tenet/` is gitignored by Tenet's own scaffold; evaluate whether that is correct for this project (doctrine is arguably the most valuable committed artifact).
- **Five doctrine files are the review corpus:** `overview.md`, `architecture.md`, `product.md`, `testing.md`, `design.md` (~37 KB).

### Remaining Ambiguities
- None blocking. The review's own findings will surface any further doctrine ambiguity.

## Success Criteria

The review is not done because it was written; it is done when these hold. Measurable, per "user can X / system does Y":

1. **Every finding is evidenced.** Each finding cites a doctrine file and line/section, states the claim, and names the class: contradiction, gap, unscoped, ambiguous, stale, or unbuildable-as-scoped. A finding with no citation does not pass.
2. **Every finding is severity-ranked** with a stated consequence: does it block the first job, block a specific requirement's gate, or only cost clarity?
3. **The backlog is executable.** Each item names the target file(s), the change, and its dependency order. A remediation item that cannot be handed to a job as written does not pass.
4. **All four Known Unknowns are dispositioned** — two researched to a written finding, two recorded as risk with an owner/timing.
5. **The build-readiness verdict is explicit and falsifiable:** either "phase 04 can derive a viable DAG from this doctrine as-is" (with the first three job titles named), or "it cannot, because X" (with the specific doctrine edit required).
6. **Cross-document consistency is checked, not assumed.** Every requirement id referenced across files resolves to a real row; no dangling `A16`/`B6`/`K8`-style references; the `serves:` graph is acyclic and reaches a goal.

## Model Tier Decision
- Prompt shown: "Which tier of model executes the jobs — frontier (default, fewer larger goal-oriented jobs) or local (finer-grained jobs with explicit per-job acceptance criteria)?"
- User response: frontier (explicitly confirmed in Round 2, Q4).
- Selected model_tier: frontier
- Selection basis: explicit_user_choice

## Round 2

### Questions Asked
1. Do you ratify the six Success Criteria as the acceptance bar?
   > **Ratify as written.** All six stand, including the `serves:` graph / dangling-reference check.
2. What classification rubric should findings use?
   > **Standard rubric.** Class ∈ {contradiction, gap, unscoped, ambiguous, stale, unbuildable-as-scoped}; severity ∈ {blocker, high, medium, low}, each with a stated consequence.
3. How should the remediation backlog be sized and scheduled?
   > **S/M/L + effort estimate, no deadline.** Size each item by doctrine-edit scope with a rough effort note; the run is best-effort in a single session.
4. Confirm the model tier.
   > **frontier** — explicitly chosen.
5. Should `.tenet/` stay fully gitignored, or should doctrine be committed?
   > **Commit doctrine + run artifacts.** Unignore `.tenet/project/**`, `.tenet/runs/**`, `.tenet/knowledge/**`, `.tenet/critics/**`; keep `.tenet/.state/**` ignored.

### Decisions Made
- Success Criteria ratified unchanged; they are the grading bar.
- Finding rubric fixed: class + severity, every finding carries a stated consequence (blocks first job / blocks a requirement's gate / costs clarity only).
- Backlog items carry `size: S|M|L` and an effort note; no delivery deadline.
- model_tier = frontier, explicit user choice.
- Git policy: doctrine and run artifacts are committed; live state is not. `.gitignore` change is part of run setup, applied by the orchestrator, not by a doctrine job.

### Remaining Ambiguities
- None blocking. Security/performance constraints are moot for a read-only, local review; recorded as N/A rather than a gap.

## Summary

A read-only doctrine review of the Bitburner v3 automation project's five `.tenet/project/**` files. Produces a severity-ranked findings report with cited evidence plus a prioritized, executable remediation backlog. Includes targeted web research to resolve the two hard Known Unknowns (Remote API protocol, v3.0.x module format) and an explicit build-readiness verdict on whether the doctrine can be decomposed into a job DAG. Acceptance is graded on six measurable criteria above. No implementation, no doctrine edits.
