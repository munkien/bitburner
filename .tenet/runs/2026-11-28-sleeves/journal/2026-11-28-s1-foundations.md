# S1 foundations — journal

## Delivered
- **Config** `sleeves` (spec § 5.1–5.2): schema.json (`definitions.sleeves*`, overrides via `patternProperties ^(1[0-5]|[1-9])$` + `additionalProperties:false`), types/defaults in both packages, presets (conservative $100m/5%, aggressive $1m/25%, balanced full), root `config.json`, `mergeConfig` per-level merge (`phases.order`, `bitnodeOverrides` wholesale; non-object blocks ignored). Cross-field checks in `validate.ts` for the base block **and** each override merged over the base.
- **Port** `NsPort.getResetInfo(): ResetInfoView` (`orchestrator/ns.ts`).
- **`sleeves/types.ts`**: ports, observation/state/decision/status/coordination types, `DeepPartial`, `SleevesConfigOverlay`, cited `GAME_CONSTANTS` (`@c1-allow-thresholds`; also added to the ESLint table exemption list in `eslint.config.mjs`).
- **Fake sleeve world** in `testing/sleeveWorld.ts`, wired into `fakeNs.ts` (`ns.sleeve`, `ns.bladeburner` ×2, `ns.gang` ×2, `getResetInfo`, `getPlayer().karma` + member factions). Fixture overlay `Bn1Fixture.sleeveWorld` + `withSleeveWorld()`.
  - Handle: `advanceSleeves(seconds)`; `mutate.setSleeveWorld / setSleeveTask / setSleeveState / setResetInfo / injectSleeveFault`; `counters.{sleeveCalls,sleeveWrites,sleevePurchases,factionWorkThrows}`; `inspect().sleeves` (TaskKeys, writes log).
  - `injectSleeveFault` exists so S3's SC6 test does not need to edit the fake.
  - Undeclared factions offer no work types (`setToFactionWork` → false); bladeburner `getActionCountRemaining` throws if the fixture declares no counts.
  - Not modelled: faction rep/exp, BB action progress + natural count growth, int exp, BN skill mults, player exp share, BN12 crime mults.
- **Pins**: C1 pragma list + tree scan include `src/sleeves/types.ts` (strategy.ts assertion left to S2), safety scan lists `sleeves/types.ts`, coverage test lists the spec § 3 surface. Placeholder `runSleevesScenario.ts` re-exports the moved types and still rejects.

## Verification
- typecheck, lint, format:check clean; `npm test` 84 files / 1111 tests pass; push dry-run exit 0.
- Acceptance: 3 existing files green; `sleeves.test.ts` 38 red — 37 "not implemented until S3/S5", A7 bundle missing `sleeves/launch.ts` (unchanged reasons).
- RAM figures: not measured in S1 (no worker yet).

### doctrine-drift: project/testing.md
- doctrine_file: project/testing.md
- current_claim: A8 is listed under "Simulation" layer gates.
- observed_reality: this run proves A8 with a unit phase-table test (spec § 9.1) plus a sim (§ 9.10).
- proposed_change: list A8's gate as "unit table test (decideSleeves) + simulation".

## Retry 1 — sleeve-fake-fidelity pins (tests only, no fake change)

Added to `tests/unit/sleeves-fake-ns.test.ts`; each was mutation-checked in a throwaway worktree (removed + pruned):
- synchro crosses 50 → still SYNCHRO, idles only at 100 — kills `s.sync >= 50`.
- BLADEBURNER:Contracts task idles at count < 1 (seeded 0 and driven to 0.5), stays at ≥ 1 — kills `contractCounts < 1` → `false`.
- crime money not shock-scaled: shock 50 Shoplift success pays exactly 7,500 (15e3 × BN10 0.5) — kills `× shockBonus(s)` on payout.
- upgradeMemory refusals: non-member and $1 short both `success:false`, money + memory unchanged — kills either guard removed.
- all 12 `GAME_CONSTANTS.crimes` entries pinned by hand-copied literals from `Crime/Crimes.ts:6-260` — kills Heist difficulty 18→17, Mug karma 0.25→0.3.
- gym exp/s = expMult (10) × shock bonus at shock 0 and 50 — kills dropping shockBonus or expMult.
No mismatch with v3.0.1 found; `testing/sleeveWorld.ts` unchanged.
