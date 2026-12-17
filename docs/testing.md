# Project Testing

> **Derivation note.** Greenfield repository (see `overview.md`). Commands below are the intended baseline, not verified runners. The first implementation job must make each command real and update this file with the actual invocation.

## Governing Principle

**Every gate in `product.md` must run headless in CI with no game open (K3).** This is not a preference for convenience; it is the constraint that makes the other fifty requirements verifiable at all. A gate that requires a human to launch Bitburner and watch is not a gate.

That forces two harnesses to exist before any feature work:

1. **mock-ns harness** — a fake `NS` object implementing the game APIs the suite calls, with controllable return values and recordable call log.
2. **fake Remote API server** — a stand-in game client that performs the handshake, answers poll requests, and accepts file pushes.

Feature modules are built *against* these, and the real game link is validated separately on the compatibility matrix (K1).

## Test Layers

| Layer | Proves | Runs | Representative gates |
|---|---|---|---|
| Unit | Pure logic: formulas, planners, solvers, strategy selection | mock-ns / fixtures | A5, A10, A11, A13 |
| Simulation | A module converges under a fake game loop | mock-ns sim | A6, A7, A8 |
| Integration | Bridge ↔ fake game, round trips, reconnect | fake Remote API | B1, B2, B4, B5 |
| Property | Invariants hold over many states | fuzzed fixtures | C2, A2, A4, A9 |
| Component | UI panes render from recorded save fixtures | DOM | U1–U4, U7 |
| E2E | A real action reaches the game and is observed | fake game, headless browser | U3, U8, U11, A14, A15 |
| Compatibility | Suite + bridge behave on both desktop builds | CI matrix | K1 |
| Audit | Nothing leaves the machine; no stray write paths | network/provenance inspection | U9, C5 |

## Fixtures

The test suite's credibility rests on fixtures being *real*. Rules:

- **Recorded saves.** UI and analysis tests run against recorded real saves, not hand-written objects. A hand-written fixture encodes the author's assumption about the save schema — exactly the assumption under test.
- **Save fixtures are read-only.** No test writes to a fixture save (C5). Snapshot rotation is tested on copies (K8).
- **BitNode multiplier profiles.** All twelve BN profiles are fixtures (A13). A strategy that only works on BN1 is not tested by one fixture plus ten `TODO`s.
- **Volatile market fixtures.** Stock limit enforcement (A9) requires fixtures with genuine volatility; a flat fixture proves nothing about loss limits.
- **Contract-type table.** A5's solver test iterates the *current* contract-type table. Adding a type to the game must fail the test until the solver handles it — the table is derived from the game, not hardcoded in the test.

## Quality Gates

Tie each gate to the requirement it proves. A requirement is not done because code exists and tests are green; it is done when **its** gate passes.

- A gate that passes trivially (asserts nothing, or asserts on a mock that was written to match the implementation) **does not pass**. This is the main failure mode to guard against here, because mock-ns tests can tautologically confirm the mock.
- Property tests (C2, A2, A4, A9) are the defense against ceiling violations. They must fuzz *game states*, not just config values.
- U9's network audit is a test, not a code review: assert that the process makes no non-localhost connections during a full UI session.

## Intentional Test Boundaries

Some requirements are deliberately **not** proven by automated test, and that is recorded rather than hidden:

- **U10 (visual review)** — theme and monitor-width usability. Human review against a checklist.
- **K2 (web-build checklist)** — best-effort support, aim tier. A README checklist, not CI.
- **K6 (README review)** — the feature matrix must match spec rows. Review step, though it can be partially automated by diffing the coverage table against `product.md`.
- **K5 (CPU profile)** — a 30-minute profiled sim run. Automated but slow; scheduled, not per-commit.

## Intended Commands [derived — confirm at implementation]

```sh
npm install          # install (K4: one command after clone + install)
npm test             # unit + property + integration, headless, no game
npm run test:sim     # mock-ns simulation suite (gang/corp/sleeve)
npm run test:e2e     # headless browser + fake game round trips
npm run test:compat  # K1 compatibility matrix
npm run coverage     # G3 API coverage table check
npm start            # K4: starts bridge + UI together
```

K4 requires that `npm start` after `git clone && npm install` brings up bridge *and* UI. That path deserves its own fresh-machine e2e, since it is the first thing any user (and the reader persona) hits.

## Verification Gaps

Known holes at the time of writing. Track these; do not let them silently close.

1. **No real-game validation yet.** Everything verifies against mocks. Until the suite runs on a real save through BN1, mock-green means "internally consistent", not "works."
2. **Remote API protocol unverified** — see `architecture.md` § Known Unknowns. B1 cannot be honestly tested until the wire protocol is read from the game's docs.
3. **Offline Elevated Scripts semantics unknown** (A16) — the offline gate compares against online math that has not been established.
4. **Overhead measurement baseline missing** (K5) — "under 2% of engine time" needs a defined mid-range box and a measurement method before it is checkable.
5. **A15 (manual play coexists)** is the hardest gate to test faithfully. A simulated "human takes over" is not a human. Expect this to need a real interactive session in addition to the automated e2e.
