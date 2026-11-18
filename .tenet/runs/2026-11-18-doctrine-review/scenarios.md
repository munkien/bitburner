# Scenarios: Doctrine Review Run

## Scenarios (Success)

1. **Every finding lands with its receipts.** A reviewer opens `review.md`, picks F3 at random, follows its `file:` citation to `.tenet/project/product.md` § Open Questions, and finds the sentence the finding quotes. No hunting, no paraphrase gap.
2. **The severity ordering survives scrutiny.** The report's first section is `blocker`, the second `high`, and so on; within a severity, findings appear in corpus order (overview → architecture → product → testing → design). A reader cannot find an `low` finding above a `high` one.
3. **The backlog is dispatchable cold.** A maintainer who has never seen this run picks `R4` from `backlog.md` and can create a doctrine-maintenance job from the item alone: it names the file, the section, the exact change, its dependencies, size, effort range, and the findings it closes.
4. **All 51 requirements are accounted for.** The reference matrix lists G1–G5, A1–A16, B1–B6, U1–U11, C1–C5, K1–K8, each with a disposition. A reader diffing the matrix against `product.md` finds no missing id and no invented id.
5. **The serves graph is checked, not assumed.** The report shows each `serves:` edge (A1→G1, G2→G1, K6→G3, K7→G1, G3→G1, G4→G2, G5→G1, C5→G2) with its target resolution and confirms the graph is acyclic and ends at goals.
6. **The verdict is falsifiable in both directions.** If the report says a DAG can be derived, it names three concrete first job titles in dependency order. If it says it cannot, it names the single doctrine edit that unblocks it and which finding that edit closes.
7. **Research is used, not ornamented.** At least one finding cites `research/remote-api-protocol.md` (the `getAllServers` data gap) and one cites `research/offline-semantics.md` (the "Offline Elevated Scripts" term). The two researched unknowns in `architecture.md` § Known Unknowns are each marked researched with the finding id that carries the consequence.

## Anti-Scenarios (Failure)

1. **Uncited assertion.** The report says "the testing strategy is thin" with no `file` + section citation. Fail — harness Iron Law 1.
2. **Severity inflation.** Ten findings marked `blocker` while the report's own verdict names three buildable first jobs. Fail — harness Architecture Rules (severity inflation is a defect).
3. **Doctrine was edited.** `git status --porcelain .tenet/project` is non-empty, or a finding's evidence was produced by rewriting the corpus. Fail — harness Danger Zones.
4. **Backlog without teeth.** An item reads "improve product.md clarity" with no target section, no change, no size. Fail — harness Definition of Done.
5. **Padding to hit 12.** Findings 8–12 restate findings 1–3 in new words, or split one contradiction into three to reach the floor. Fail — spec § 8.4.
6. **Dangling reference shipped.** The report references a requirement id that does not exist in `product.md`, or the matrix silently drops A16 or K8 because they are `aim`/out-of-order. Fail — harness Iron Law 3.
7. **Implementation creep.** The report proposes a directory layout, a `package.json`, or "here is the first job's code". Fail — spec § 11.
8. **Unfalsifiable verdict.** The build-readiness section says "the doctrine is broadly ready" without naming job titles or the blocking edit. Fail — success criterion 5.
