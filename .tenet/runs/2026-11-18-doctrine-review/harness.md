# Harness: Doctrine Review Run

Run-local quality contract for `.tenet/runs/2026-11-18-doctrine-review/`. Derived from `spec.md` § 8–§ 11 and `.tenet/project/testing.md` (gate-per-requirement doctrine). This run produces documents, so the "tests" are structural checks over the produced Markdown.

## Formatting & Linting

- Markdown only, UTF-8, LF line endings, ATX headings (`##`), no HTML.
- Every artifact starts with an H1 naming the artifact.
- Tables use `|` pipes with a header separator row. No trailing whitespace.
- No line-wrapping requirement; keep list items and table rows on one line each.
- Identifiers are stable: findings `F<n>`, backlog items `R<n>`, requirements keep their doctrine ids (`A1`, `K8`, …). Never renumber a doctrine id.
- Check: `grep -nE ' +$' <artifact>` returns nothing; `grep -c '^# ' <artifact>` is exactly 1.

## Testing

There is no test framework in this repo. The gate is a **manual structural check** performed by the producing job and re-checked by eval:

1. **Citation check** — every `F<n>` block contains a `file:` line naming one of the five doctrine files and a section heading. Zero exceptions.
2. **Classification check** — every `F<n>` has exactly one class from `spec.md` § 8.1 and one severity from § 8.2, and a consequence sentence.
3. **Matrix check** — the reference matrix has 51 requirement rows, one per id, each with exactly one disposition.
4. **Serves check** — every `serves:` edge in `product.md` is listed with target + resolved? + acyclic? verdicts.
5. **Backlog check** — every `R<n>` matches the § 9 shape (size, target, depends on, effort, resolves) and every `resolves:` id exists in the report.
6. **Read-only check** — `git status --porcelain .tenet/project` is empty.

A check that is not run does not pass. Do not claim a check passed without the command output or an explicit line-by-line reading stated in the job output.

## Architecture Rules

- The review is **evidence-first, prose-second**. A paragraph that asserts something about the corpus without a citation is a defect.
- Platform claims are delegated to the three research files. Do not introduce a new game-platform claim that no research file supports; if a new claim is needed, mark it `[unverified]` and downgrade the finding to `medium` or lower.
- Severity inflation is a failure mode: `blocker` means the first decomposition job cannot be dispatched. If the review can name a first job, the finding is at most `high`.
- The report must not exceed 12 findings *if* the corpus genuinely yields fewer — padding is a defect (spec § 8.4). Equally, stopping before 51 ids are dispositioned is a defect.

## Code Principles

- Write for the reader persona in `overview.md`: someone deciding whether to trust this repo. Prefer "the doctrine says X at `file` § Y; the evidence is Z; this blocks W" over hedged commentary.
- No recommendations inside the findings report beyond the one-line consequence. Remediation lives only in `backlog.md`.
- No emoji, no exclamation marks, no "great/news".

## Danger Zones (never modify)

- `.tenet/project/**` — read-only corpus for this run. Editing it fails the job.
- `.tenet/.state/**` — live SQLite state.
- `.tenet/runs/2026-11-18-doctrine-review/interview.md` — ratified record; append-only, and this run appends nothing.
- `research/*.md` — already produced; a job may not rewrite research to fit a conclusion. If a finding needs new evidence, create a new file instead.

## Iron Laws

1. **No finding without a citation.** No exception, including "obvious" gaps.
2. **No doctrine edit.** Remediation is proposed, never applied.
3. **No invented requirement ids or file names.** If a doctrine reference does not resolve, that is itself a finding.
4. **No verification claims.** Never state that a gate passes, that code works, or that the game behaves a certain way. This run verifies doctrine, not software.
5. **Every claim is falsifiable by a reader.** If a reader cannot check it against the cited file, it does not ship.

## Project Doctrine Boundary

Normal jobs must not edit `.tenet/project/**`. Proposed doctrine updates belong in this run's `backlog.md` and in `.tenet/runs/2026-11-18-doctrine-review/journal/` as drift notes. Application happens later through a `dev` doctrine-maintenance job with `allow_project_doctrine_edits: true`.

## Known Limitations (accepted, deferred to the build run)

The shell acceptance verifier is green but incomplete. Deferred by explicit user decision on 2026-11-18; full detail and rationale in `deferred.md`. Summary:

- D1 — C9 does not reject a contradictory row outside the findings-derived implicated set when its note names a defining finding.
- D2 — C1/C6 do not verify that a finding's `section:` names a real heading in the cited file.
- D3 — C6 verifies only the first quoted sentence per `evidence:` line.
- D4 — no mutation probes for C1, C2, C4, C5, C7.

The report artifacts are independently attested by the code, evidence-citation and requirement-traceability critics. The test critic's verdict on this run is **fail**, and remains fail; the run closes with the gap recorded rather than overridden.

## Definition of Done (per job)

- Artifacts written to the paths in `spec.md` § 2.
- All six checks in § Testing run, with the outcome stated.
- Backlog items reference only findings that exist in the report, and the report's finding ids are contiguous with no gaps.
- A reader can open any cited section and find the quoted claim.
