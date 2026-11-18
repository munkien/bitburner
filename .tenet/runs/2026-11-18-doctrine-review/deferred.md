# Deferred Work — Accepted With Known Gaps

Status: **deferred by explicit user decision**, 2026-11-18.
Not a pass, not a silent omission. Itemised so the build run inherits it as real work.

## What is deferred

The shell acceptance verifier `tests/acceptance/doctrine-review.sh` (9 checks, 14 mutation probes, green) is **not complete** against the run's own success criteria. The test critic raised these after the report artifacts were already correct:

| # | Deferred finding | Why it matters | Target |
|---|---|---|---|
| D1 | C9's "no orphan contradictory rows" allows a row that is not in the findings-derived implicated set to be marked `contradictory` if its note names a defining finding. Reproduced by flipping A1 to `contradictory` with note "see F4": suite stays green. | A recurrence of the C2/C5/K3 defect could pass in that shape. | `tests/acceptance/doctrine-review.sh` → replaced by the build run's Vitest suite |
| D2 | C1/C6 never verify that a finding's `section:` names a real heading in the cited file. A nonsense section string passes. | Spec § 8.3 / Scenario 1 require citations a reader can follow. | same |
| D3 | C6 verifies only the first quoted sentence per `evidence:` line; additional quotes are unchecked. | A fabricated secondary quote would pass. | same |
| D4 | No mutation probes for C1, C2, C4, C5, C7; probes exist only where earlier critics pointed. | Probe coverage is incident-driven, not property-driven. | same |

## Why defer rather than continue

Five eval rounds were spent on the verifier. Each round fixed the named gaps and the next round named new ones (7 findings → 5 → stall → 1 → 3 new + more probes). The verifier is authored by the same agent class that is evaluated by it, so probe coverage chases incidents instead of deriving from the spec's failure modes. There is no natural stopping point in that loop.

Crucially, **the deliverables themselves are not in question**:

- `review.md` — 14 findings with verbatim quotes, 51-row matrix (45 resolvable / 6 contradictory), 12 `serves:` edges acyclic to goals, 4 known unknowns dispositioned, falsifiable verdict with three ordered first jobs.
- `backlog.md` — 14 dependency-ordered items, every `high` finding closed, none deferred.
- Three critics (**code**, **evidence-citation**, **requirement-traceability**) passed both artifacts, repeatedly and independently, including a mechanical 51-id and 12-edge re-derivation.

## What "accepted" means here

The acceptance **verdict is not green**: the F3 eval round in which this was decided still reports `test_critic: passed: false`. That failure is recorded, not overridden. The run closes with:

- artifacts attested by three passed critics,
- a verifier that is green on everything it checks,
- and the four gaps above carried forward as build-run work, not closed.

## Follow-up contract for the build run

The build run (BN1 headless suite) creates a real runtime, so this becomes cheap to do properly:

1. Port the doctrine-review checks to Vitest as `packages/suite` or a `tools/acceptance` package — no shell verifier for artefacts of this size.
2. Derive every check from `spec.md` § 10 success criteria and `harness.md` § Iron Laws, with at least one failing fixture per check. No probe may be added only because a critic asked for it.
3. Close D1–D4 explicitly; a check without a failing fixture does not count as present.
4. Keep the principle that mutation/probe work runs on copies under a temp directory and never mutates the artefacts under test.
