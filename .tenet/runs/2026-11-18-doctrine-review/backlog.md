# Remediation Backlog

Proposed doctrine edits for a later `dev` doctrine-maintenance job with `allow_project_doctrine_edits: true`. This run applies none of them; `.tenet/project/**` stays read-only.

## Ordering Rationale

Items are ordered by dependency first, then by lower effort within an equal dependency level, per `spec.md` § 9. Only R10 has a dependency: it edits `architecture.md` § Technology Baseline [derived], the same section R9 edits, so F9's language must be corrected after R9 has stated the no-module-state rule — R9 therefore precedes R10. All other items are independent. Within the dependency-free set the S-sized single-section edits (15–30 min) come before the M-sized edits (30–45 min, then 45–60 min); R10 sits directly after R9 because its effort (15–30 min) is lower than the remaining 45–60 min items. Severity is deliberately not the sort key — `review.md` carries the severity ranking.

## Items

- R1 [size S] Redefine G1's gate to require the full BN1–12 campaign ledger, not BN1 completion — target: product.md § G · Goals: what the client asked for (G1) — depends on: none — effort: 15–30 min — resolves: F3
- R2 [size S] Add the full import-closure precondition to A1's fresh-save install gate — target: product.md § A · Automation suite (runs inside the game) (A1) — depends on: none — effort: 15–30 min — resolves: F5
- R3 [size S] Replace B1's "fake-game client handshake test" gate with a connection-open assertion — target: product.md § B · Bridge (the local service the game connects to) (B1) — depends on: none — effort: 15–30 min — resolves: F6
- R4 [size S] Replace A16's non-existent "Offline Elevated Scripts" mechanism with the documented offline production / bonus-time model — target: product.md § A · Automation suite (runs inside the game) (A16) — depends on: none — effort: 15–30 min — resolves: F10
- R5 [size S] Define the reference mid-box and a repeatable CPU-profile method for K5's 2% budget — target: product.md § K · Constraints (K5) — depends on: none — effort: 15–30 min — resolves: F11
- R6 [size S] Correct the Current Status claim that the repo has no git history — target: overview.md § Current Status — depends on: none — effort: 15–30 min — resolves: F13
- R7 [size S] Correct the aim-tier count from "two rows" to the six enumerated ids — target: product.md § Open Questions — depends on: none — effort: 15–30 min — resolves: F14
- R8 [size M] Add a binary save-decode rule to the snapshot store and K8's rotation gate — target: architecture.md § Persistence Model; product.md § K · Constraints (K8) — depends on: none — effort: 30–45 min — resolves: F1
- R9 [size M] State the no-module-level-mutable-state rule that A14/A15 restart semantics require — target: architecture.md § Technology Baseline [derived]; § Constraints That Shape The Architecture — depends on: none — effort: 30–45 min — resolves: F2
- R10 [size S] Correct the "compiled/transpiled" suite-language baseline to native `.ts`/`.tsx` with a build step as a stated choice — target: architecture.md § Technology Baseline [derived] — depends on: R9 — effort: 15–30 min — resolves: F9
- R11 [size M] Reconcile G3's "every capability" coverage gate with the C2/C5 forbidden capabilities — target: product.md § G · Goals: what the client asked for (G3); § C · Control, config and safety (C2, C5) — depends on: none — effort: 45–60 min — resolves: F4
- R12 [size M] Declare the telemetry / save-parsing split that supplies U2/U3 server and script data — target: product.md § U · External React UI (U2, U3); architecture.md § Data Flow — depends on: none — effort: 45–60 min — resolves: F7
- R13 [size M] Reconcile the headless-gate principle with the K6 and A15 human-review gates — target: testing.md § Governing Principle; § Intentional Test Boundaries; § Verification Gaps — depends on: none — effort: 45–60 min — resolves: F8
- R14 [size M] Extend the `serves:` ledger so every must-tier row links to a goal, and document the top-level edges — target: product.md § Traceability Notes and the affected requirement rows — depends on: none — effort: 45–60 min — resolves: F12

## Deferred

None. All eight `high` findings are resolved by an item (F1→R8, F2→R9, F3→R1, F4→R11, F5→R2, F6→R3, F7→R12, F8→R13), and the six `medium`/`low` findings are resolved too (F9→R10, F10→R4, F11→R5, F12→R14, F13→R6, F14→R7). No finding is aim-tier-deferred, out-of-scope-deferred, or awaiting a user decision, so no deferral line is required.
