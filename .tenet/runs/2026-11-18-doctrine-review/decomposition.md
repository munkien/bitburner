# Decomposition: Bitburner v3 Automation — Doctrine Review

Run: `.tenet/runs/2026-11-18-doctrine-review/`
Delivery mode: `autonomous` · Model tier: `frontier` · Standard mode
Readiness: passed (`eval_parallel_safe: true`)

## DAG

```
F1 findings-report  ──┬──────────────────────► F2 remediation-backlog ──┐
   (review.md:        │                          (backlog.md: R<n>      │
    F<n>, matrix,     │                           items, dependency    │
    serves graph,     │                           order, S/M/L)        │
    unknowns, verdict)│                                                ▼
                      └──────────────────────────────────► F3 acceptance-verify
                                                       (report_only: run
                                                        tests/acceptance/
                                                        doctrine-review.sh)
```

Three jobs, one linear spine with a fan-in verification checkpoint. No parallelism is worth the coordination cost at this size.

## Jobs

### F1 — `findings-report` (type: `dev`, depends_on: none)

**Goal.** Read all five doctrine files end-to-end and produce `review.md`: the findings report, the 51-row reference matrix, the `serves:`-graph audit, the four Known-Unknown dispositions, and the build-readiness verdict.

**Inputs (all already present).**
- `.tenet/project/{overview,architecture,product,testing,design}.md` — read-only corpus, ~37 KB.
- `.tenet/runs/2026-11-18-doctrine-review/research/{remote-api-protocol,suite-script-module-format,offline-semantics}.md` — platform evidence; do not re-fetch, do not rewrite.
- `.tenet/runs/2026-11-18-doctrine-review/spec.md` § 8 (classes, severities, evidence rules, coverage floor) and § 9 (backlog shape, for reference only).

**Deliverable.** `review.md` with, in this order:
1. `## Method` — the class and severity tables copied from spec § 8.1/§ 8.2, plus the coverage-floor statement.
2. `## Findings` — one `### F<n> — <short title>` block per finding, containing `file:`, `section:`, `class:`, `severity:`, `claim:`, `evidence:`, `consequence:` lines. Ordered severity first, then corpus order. Findings use class/severity vocabulary exactly as spec defines.
3. `## Reference Matrix` — a table with one row per requirement id, 51 rows, columns `id | status (approved/aim) | disposition (resolvable/dangling/contradictory) | note`.
4. `## Serves Graph` — every `serves:` edge in `product.md` (A1→G1, G2→G1, G3→G1, G4→G2, G5→G1, K6→G3, K7→G1, C5→G2) with target-resolves and acyclic verdict; plus the acyclicity statement.
5. `## Known Unknowns` — all four from `architecture.md` § Known Unknowns, each dispositioned (researched + finding id, or risk + owner/timing).
6. `## Build-Readiness Verdict` — explicit can/cannot, naming three first job titles in dependency order if it can, or the single unblocking doctrine edit + finding id if it cannot.

**Verification.** Every finding carries a resolvable citation; 51 matrix rows; all known unknowns dispositioned; verdict falsifiable. State in the job output which of the harness's six structural checks you ran and their outcome.

**Known starting material (not a substitute for reading).** The four `research/*.md` files already contain two strong leads: the `getAllServers` data gap behind U2/U3, and the non-existent "Offline Elevated Scripts" term behind A16. Verify them against the corpus; do not copy them in blind.

### F2 — `remediation-backlog` (type: `dev`, depends_on: `["F1"]`)

**Goal.** Turn each `high`/`blocker` finding (and any `medium` that is cheap) into dispatchable remediation items in `backlog.md`.

**Inputs.** `review.md` (must exist and be complete), `harness.md` § Backlog (`spec.md` § 9 for the exact shape).

**Deliverable.** `backlog.md`:
1. `## Ordering Rationale` — one short paragraph: dependency order, ties toward lower effort.
2. `## Items` — `- R<n> [size S|M|L] <imperative change> — target: <file(s)> — depends on: <R-ids|none> — effort: <range> — resolves: <F-ids>`.
3. `## Deferred` — findings intentionally left unaddressed (aim-tier, out-of-scope, or needing user input), each with a one-line reason.

**Constraints.** Every `resolves:` id exists in `review.md`; no item edits doctrine itself (these are proposals for a later `allow_project_doctrine_edits` job); every item names a real section in a real file.

**Verification.** Grep-check each item against the § 9 shape; confirm the resolver set covers every `blocker` and `high` finding.

### F3 — `acceptance-verify` (type: `integration_test`, depends_on: `["F1","F2"]`, `report_only: true`)

**Goal.** Run `bash tests/acceptance/doctrine-review.sh` from the project root and report the result verbatim. Report only — do not edit `review.md`, `backlog.md`, or the corpus. If checks fail, report each failing check as a blocking finding rather than fixing it.

**Inputs.** `tests/acceptance/doctrine-review.sh`, the two artifacts, the corpus baseline.

**Deliverable.** In the job output: the script's full pass/fail lines, the `RESULT:` line, and the exit code. If the script is missing, report that as blocking.

**Verification.** Exit code is the verdict. Each failing check maps to a scenario in `scenarios.md`.

## Interface Contracts

| Boundary | Contract |
|---|---|
| F1 → F2 | Finding ids are `F<n>`, contiguous from F1, stable. Each carries a resolved `target:` doctrine file so F2 can group items without re-deriving which file is at fault. |
| F1 → F3 | `review.md` contains the literal strings `acyclic`, the 51 ids, and the four unknown names, because the acceptance script greps for them. |
| F2 → F3 | Each backlog item is one physical line starting `- R<n> `; the script's field checks are line-based and cannot span wrapped lines. |
| F3 → orchestrator | Report-only. A non-zero exit halts dependent work; F3 never repairs. |

## Notes

- No `integration_test` job may mutate artifacts; that is why F3 is registered `report_only: true`.
- `phases/03-visuals.md` is not run: the deliverable is Markdown and the spec records the skip with a reason.
- Acceptance tests are shell checks, not a JS test framework, because the repository has no runtime and this run adds none.
