---
delivery_mode: autonomous
---

# Spec: Bitburner v3 Automation — Doctrine Review

Run: `.tenet/runs/2026-11-18-doctrine-review/`
Mode: Standard · Model tier: frontier
Interview: `interview.md` (clarity 0.835, passed)

## 1. Purpose

Review the five existing project doctrine files (`.tenet/project/{overview,architecture,product,testing,design}.md`, ~37 KB) and produce two artifacts: a severity-ranked findings report with cited evidence, and a prioritized, executable remediation backlog. Resolve the two hard delivery blockers from `architecture.md` § Known Unknowns by reading the game's own v3.0.1 documentation, and issue an explicit build-readiness verdict on whether a job DAG can be derived from this doctrine as written.

This run does **not** build the product and does **not** edit `.tenet/project/**`.

## 2. Deliverables

| # | Artifact | Path | Shape |
|---|---|---|---|
| D1 | Findings report | `.tenet/runs/2026-11-18-doctrine-review/review.md` | One finding per subsection: id, class, severity, doctrine citation (file + section/line), claim, evidence, consequence |
| D2 | Remediation backlog | `.tenet/runs/2026-11-18-doctrine-review/backlog.md` | Ordered items: id, target file(s), exact change, dependency, size S/M/L, effort range |
| D3 | Research notes | `.tenet/runs/2026-11-18-doctrine-review/research/*.md` | Already written: `remote-api-protocol.md`, `suite-script-module-format.md`, `offline-semantics.md` |
| D4 | Build-readiness verdict | section inside `review.md` | Explicit "can / cannot derive a DAG", with first three job titles if can |
| D5 | Reference matrix | section inside `review.md` | All 51 requirement ids dispositioned: resolvable / dangling / contradictory |

## 3. Tech Stack

No software stack is introduced. Artifacts are Markdown. The review reads doctrine, the run's own research notes, and public v3.0.1 sources over HTTPS. No runtime, no dependencies, no build step.

## 4. API Endpoints

**Not applicable.** This run adds no service surface. (The reviewed doctrine's own API surface — requirement B1–B6 — is analysed, not implemented.)

## 5. Database Schema

**Not applicable.** No persistent store is created or migrated. Doctrine's own persistence model (`architecture.md` § Persistence Model) is reviewed as evidence.

## 6. Design Direction

**Not applicable to the deliverable.** The output is a text report; `.tenet/project/design.md` governs the future React UI (requirement U*), not this run. `design.md` is reviewed as corpus, and its usability/accessibility conventions are not applied to a Markdown report. No `visuals/` artifact is required or produced, and `phases/03-visuals.md` is skipped for this run — recorded here rather than silently omitted.

## 7. Auth Flow

**Not applicable.** No accounts, no network listener, no credentials are introduced. Read-only public HTTPS fetches only.

## 8. Review Method

### 8.1 Classes (each finding carries exactly one)

| Class | Definition |
|---|---|
| `contradiction` | Two statements in the corpus cannot both be true. |
| `gap` | A required behaviour or value is absent, leaving a job unable to proceed without inventing it. |
| `unscoped` | A term or requirement is used without boundaries; two workers could implement it differently and both claim compliance. |
| `ambiguous` | Text is present but admits two materially different readings. |
| `stale` | The statement was true once or was transcribed from another context and no longer matches the v3.0.1 evidence. |
| `unbuildable-as-scoped` | The requirement, as written, cannot be implemented and gated with the stated constraints. |

### 8.2 Severities (each finding carries exactly one, with a stated consequence)

| Severity | Consequence |
|---|---|
| `blocker` | The first decomposition job cannot be dispatched, or a must-tier gate cannot be written, without resolving it. |
| `high` | A specific must-tier requirement's gate is unverifiable as written. |
| `medium` | Buildable, but two workers would produce divergent implementations or the gate would be weak. |
| `low` | Costs clarity only; no gate is affected. |

### 8.3 Evidence rules

- Every finding cites `file` + section heading (line number optional, heading required).
- Claims about the game platform cite the research files or a v3.0.1 source URL.
- A finding with no citation is not a finding and must not be listed.
- Findings are ordered by severity, then by corpus order.

### 8.4 Coverage floor

- All five doctrine files read end-to-end.
- All **51** requirement ids in `product.md` (G1–G5, A1–A16, B1–B6, U1–U11, C1–C5, K1–K8) dispositioned in the reference matrix.
- Every `serves:` edge checked: each target resolves to a real id, the graph is acyclic, and every chain reaches G1–G5.
- At least **12** findings, or an explicit written statement that the corpus yields fewer with the reason. Padding to reach 12 is a failure; stopping at 8 with a stated reason is acceptable.
- Each of the four Known Unknowns in `architecture.md` dispositioned as researched / risk / moot.

## 9. Backlog Format

Each item:

```text
- R<n> [size S|M|L] <imperative change> — target: <file(s)> — depends on: <R-ids or "none"> — effort: <range> — resolves: <finding ids>
```

- Ordering is dependency order, not severity order. Ties break toward lower effort.
- `size` = S: single edit inside one section; M: one file or two linked sections; L: cross-file restructure or new section.
- `effort` = a range (e.g. "15–30 min"), not a point estimate.
- An item must be dispatchable to a doctrine-maintenance job with `allow_project_doctrine_edits: true` as written.

## 10. Success Criteria

1. Every finding cites a doctrine file and section, and carries a class and a severity with a stated consequence.
2. Every finding is severity-ranked and the report's ordering matches the declared order (§ 8.3).
3. Every backlog item is dependency-ordered, sized S/M/L with an effort range, names its target file(s), and is executable as written.
4. All four Known Unknowns are dispositioned: Remote API protocol and suite script format researched to a written finding; Offline Elevated Scripts term resolved against v3.0.1; Node/game distribution differences recorded as a risk with an owner and timing.
5. The build-readiness verdict is explicit and falsifiable — either "a DAG can be derived" naming the first three job titles in order, or "it cannot, because X" naming the specific doctrine edit required.
6. Cross-document consistency is checked, not assumed: all 51 requirement ids resolve, no dangling references, every `serves:` chain terminates at a goal, and the `serves:` graph is acyclic.
7. No file under `.tenet/project/**` is modified by this run.

## 11. Out of Scope

- Any implementation code, `package.json`, scaffolding, or CI config.
- Direct edits to `.tenet/project/**` (the backlog proposes them; a later doctrine-maintenance job applies them).
- The remaining two Known Unknowns beyond dispositioning them as risks: Node/game distribution differences (K1) and full offline-math derivation.
- Visual artefacts, mockups, or `phases/03-visuals.md` output.
- Verifying the research against a live game run (recorded as a limitation, not a gate).
- Implementing the two external-editor community tools evaluated in the research.

## 12. Known Risks

| Risk | Mitigation |
|---|---|
| Review finds only cosmetic issues and the verdict is "buildable" while real blockers hide in unscanned detail | Coverage floor (§ 8.4) forces all 51 ids + all `serves:` edges; each finding needs a citation |
| Research is read-only and could be wrong about the game | Confidence tag `[scanned-not-verified]` on every research file; findings derived from it name the source |
| Report drifts into recommending edits and makes them | Harness danger zone: `.tenet/project/**` is read-only; job fails if touched |
| Backlog items too vague to dispatch | Backlog format (§ 9) requires target file, exact change, size, effort, and resolved finding ids |

## 13. Evidence Base

| Source | Use |
|---|---|
| `.tenet/project/*.md` (5 files) | Review corpus |
| `.tenet/runs/2026-11-18-doctrine-review/research/*.md` (3 files) | Platform evidence for findings about B1–B5, A1, A16, K8, U2, U3 |
| `bitburner-official/bitburner-src` @ `v3.0.1` | Cited within research files; not re-fetched by the review job |
| `interview.md` | Ratified acceptance bar (6 criteria) and rubric/sizing decisions |
