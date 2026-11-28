# Interview: Sleeves (A8)

Date: 2026-11-28
Mode: Standard
Rounds: 3

## Mode Selection

- Prompt shown: "Planning mode for the sleeves milestone (A8)? I recommend Standard: one new module on the existing orchestrator, the same pattern Hacknet and stocks used, with an API pinned in the v3.0.1 source. That means 3–5 interview questions, then spec, then jobs."
- User response: "Standard (Recommended)"
- Selected mode: standard
- Selection basis: explicit_user_choice

## Run Context

- Planned while run 2026-11-26-hacknet-contracts is still executing (H3 + H4 in flight) in the same checkout. Branch `tenet/2026-11-28-sleeves` cannot be created yet without disturbing those workers; artifacts are written uncommitted and will be committed on that branch (cut from the finished hacknet-contracts branch) before this run's first dispatch. Execution waits for hacknet-contracts to finish (shared `orchestrator/act.ts`).
- Brownfield: no sleeve code in `packages/suite/src` (grep 2026-11-28). Requirement row A8: "Assigns sleeves to crime, gym or faction work per BN phase and config. | gate: mock-ns sleeve test — assignments follow phase table". U4 names a sleeves dashboard (UI, separate surface).
- v3.0.1 sleeve API (`src/NetscriptFunctions/Sleeve.ts`): getNumSleeves, setToIdle, setToShockRecovery, setToSynchronize, setToCommitCrime, setToUniversityCourse, travel, setToCompanyWork, setToFactionWork, setToGymWorkout, getTask, getSleeve, getSleeveAugmentations, getSleevePurchasableAugs, purchaseSleeveAug, getSleeveAugmentationPrice, getSleeveAugmentationRepReq, setToBladeburnerAction, purchaseSleeve, upgradeMemory, getSleeveCost, getMemoryUpgradeCost. setToFactionWork throws if not a member, if another sleeve already works that faction, or if it is the player's gang faction. Shock starts at 100 and scales exp/rep by (100 − shock)/100.

## Clarity Score

- Round 1: goal 0.8, constraints 0.75, success 0.8 → 0.785 (job `192fd7d2`, failed; gaps answered in Round 2).
- Goal: 0.85 (weight 0.4)
- Constraints: 0.85 (weight 0.3)
- Success criteria: 0.85 (weight 0.3)
- **Total: 0.85 / 0.8 required** — passed (job `964fa730`)
- Residual gaps (non-blocking, to be closed in spec): "contracts low" threshold; tie-break for contested faction/Bladeburner slots; RAM budget; exact status fields for manual/unavailable; distinguishing game-forced task changes from manual ones; gym stat targets and choice; sleeve count changing mid-run; karma-goal config key vs A6; malformed per-BitNode overrides.

## Round 1

### Questions Asked

1. What should sleeves mainly work toward? (Purpose / UX)
   > Phase table: a configurable table — recover shock to a threshold, then crime for money/karma, then faction work for the faction whose augmentation the suite is saving for. Gym only to meet crime/faction stat needs.

2. Which spending should this milestone include? (Scope / Data)
   > Tasks + sleeve augs + Covenant: also buy sleeve augmentations once shock is 0, and buy sleeves and memory through the Covenant when available (BN10).

3. If the player reassigns a sleeve by hand, what should the suite do? (UX / Edge cases, A15)
   > Respect for a while: when a sleeve's task differs from what the suite last set, leave that sleeve alone for a configurable time (e.g. 30 min) and show it as manual in status.

4. How should sleeves interact with the player's own faction work and Bladeburner? (Integration / Edge cases)
   > Include Bladeburner: sleeves avoid the faction the player is working for, one sleeve per faction, never the gang faction; plus sleeves run Bladeburner support tasks when the player is in Bladeburner.

5. Which checks prove the module is done? (Success criteria — multi-select)
   > All four: (a) phase-table test — given shock, stats, factions and the aug being saved for, each sleeve gets exactly the task the table says, covering every phase and every conflict rule (A8 gate); (b) spending guards — property test that sleeve aug / Covenant buys never breach the reserve or per-cycle cap, and nothing is bought while saving for an aug or while shock > 0; (c) manual-override test — a hand-changed sleeve is left alone for the configured time, shown as manual, then taken back; (d) no-sleeves no-op — without SF10/BN10 the module makes zero sleeve calls and reports "unavailable" with a reason.

### Decisions Made

- New always-on suite module `sleeves` following the established observe → pure strategy → guarded executor → status pattern (as hacknet/stocks), integrated into the orchestrator after the hacknet-contracts run lands.
- Task selection is driven by a configurable phase table in config (config-schema + presets + in-game mirror), not hard-coded logic. Phases: shock recovery (until shock ≤ configured threshold) → crime (money/karma) → faction work for the faction of the augmentation being saved for (reusing Decision.savingFor from hacknet-contracts H3); gym only when a crime/faction task needs stats it lacks.
- Faction work conflicts: never the faction the player is currently working for, at most one sleeve per faction (game rule), never the player's gang faction (game rule); conflicts resolved before calling setToFactionWork so the API never throws.
- Bladeburner: when the player is in Bladeburner, sleeves may be assigned Bladeburner support tasks (setToBladeburnerAction); exact task choice to be specified in spec from the v3.0.1 source. Full Bladeburner automation stays in A11.
- Spending: sleeve augmentations (only at shock 0), Covenant sleeve purchases and memory upgrades (when the API reports them available). All guarded like Hacknet: own reserve, per-cycle cap, pause while the suite is saving for an augmentation.
- Manual coexistence: if a sleeve's live task differs from the suite's last assignment, mark it manual and leave it alone for a configurable duration, shown in status; then reclaim.
- No sleeves (no SF10, not BN10): zero sleeve API calls beyond the access check, status reports unavailable with a reason; must never throw.
- Testing: headless against the fake NS, extended with a sleeve namespace faithful to pinned v3.0.1 source at /tmp/opencode/bitburner-src-3.0.1 (same approach as hacknet/contracts).
- Out of scope: the sleeves UI dashboard (U4, UI surface), full Bladeburner automation (A11), gang automation (A6), company work and university courses unless the spec finds a phase needs them.

### Remaining Ambiguities

- Exact default phase-table values (shock threshold, crime choice rule — money vs karma vs success chance, stat targets for gym) — to be set in spec from source formulas.
- Which Bladeburner sleeve actions to use and when (field analysis, infiltration, contracts, support) — to be researched in spec.
- How "BN phase" maps onto the table (e.g. per-BitNode overrides like stocks/hacknet presets) — spec.
- Sleeve aug selection order (cheapest first vs best value) and Covenant memory vs new sleeve priority — spec.
- Sync (setToSynchronize) role, if any, in the table — spec.

## Round 2

Follow-ups targeting clarity gaps from job `192fd7d2` (defaults, BN mapping, spending numbers, purchase order, Bladeburner ranking, sync, manual timer, fallback, failures, cadence, pre-merge behaviour, travel).

### Questions Asked

1. Phase-table defaults: recovery exit, crime choice, fallback?
   > Shock ≤ 0, best $/s, fallback crime: recover until shock reaches 0. Crime = highest expected money per second at the sleeve's success chance; homicide for karma only while gang karma is configured as a goal. No valid faction → crime. Synchronize only when sync < 100 and the table enables it (off by default).

2. BN phase and spending numbers?
   > Presets + own reserve: base table in config with optional per-BitNode overrides (like stocks/hacknet presets). Sleeve spending has its own reserve (default $10m, above hacknet.reserve), a per-cycle cap of 10% of spare money, and pauses while saving for an aug. Augs bought cheapest first; Covenant memory before a new sleeve.

3. Bladeburner, manual override and travel?
   > Recommended defaults: in Bladeburner, up to 2 sleeves do Field Analysis, or Infiltrate Synthoids when contracts are low; these rank above crime, below faction work for the saved-for aug. Manual override lasts 30 min and the timer restarts if the player changes that sleeve again. Sleeves may travel (cost counts against the sleeve per-cycle cap) for gym or crime city needs; no university.

4. Failure and timing?
   > Re-check every 60 s: sleeve decisions run at most once a minute (configurable). Only call set* when the task should change (at most one write per sleeve per evaluation). A throwing sleeve call logs, skips that sleeve, and retries next evaluation; no crash. If Decision.savingFor is missing, the faction phase falls back to crime. Execution starts only after hacknet-contracts has merged.

### Decisions Made

- Default table: shock recovery until shock = 0, then rank: faction work for the savingFor faction (one sleeve per faction, not the player's current faction, not the gang faction) > Bladeburner support (only if player is in Bladeburner, ≤ 2 sleeves) > crime. Crime chosen by expected $/s × success chance; karma crime only when config enables a gang-karma goal. Fallback for any sleeve without a valid task: crime. Synchronize disabled by default (table option when sync < 100). Gym only when a chosen task's stat requirement is unmet.
- Per-BitNode overrides: optional `sleeves.bitnodeOverrides` merged over the base table, same mechanism as existing presets.
- Money: `sleeves.reserve` default $10m (independent of, normally above, hacknet.reserve); per-cycle cap 10% × (money − sleeves.reserve); pause while saving for an augmentation; aug buys only at shock 0, cheapest first; Covenant: memory upgrade before new sleeve; travel cost counts against the cap.
- Manual override: 30 min default (configurable); restarts on each further manual change; shown as manual in status.
- Cadence: sleeve evaluation at most every 60 s (configurable `sleeves.evalIntervalSec`); ≤ 1 set* write per sleeve per evaluation; writes only on change.
- Failures: any throwing sleeve call → log, skip that sleeve this evaluation, retry next; never crash; never retry inside an evaluation.
- Dependency: needs Decision.savingFor (hacknet-contracts H3); missing → faction phase falls back to crime. Execution begins after hacknet-contracts is merged.
- Travel allowed for gym/crime city needs; university not used.

### Remaining Ambiguities

- Exact v3.0.1 crime and Bladeburner action names, stat requirements and formulas — to be pinned from source in spec research (not user decisions).
- "Contracts low" threshold for switching Field Analysis → Infiltrate Synthoids — spec, from source.

## Round 3 (post-research, 2026-11-28)

Spec research against v3.0.1 source and the suite code contradicted three Round 1–2 decisions; the user re-decided them.

### Questions Asked

1. Faction work: the suite only sets savingFor after the aug's rep requirement is met (`orchestrator/decide.ts`, `progression/augmentations.ts`), so faction work for the savingFor faction never helps. What should sleeves earn rep for?
   > Plan's rep faction: sleeves work for the faction the progression planner is currently building rep with (the next aug it can't yet unlock), one sleeve per faction, still avoiding the faction the suite has the player working for.

2. Karma and sync: sleeve crime karma is multiplied by sync/100 and sync starts at 1%; with sync off a karma goal barely moves. What should happen?
   > Always sync first: every sleeve syncs to 100% right after shock recovery, before any other phase.

3. Covenant (BN10): with memory-first and target 100, no new sleeve is bought until all memory is maxed. What order?
   > New sleeves first: buy all available sleeves first, then memory.

### Decisions Made

- Supersedes Round 2 "faction work for the savingFor faction": faction phase targets the planner's current rep faction;  (follow-up 4 allows 1 sleeve on the player's faction); no known rep faction → fall through to Bladeburner/crime. savingFor remains the spending-pause signal only.
- Supersedes Round 2 "Synchronize disabled by default": phase order is shock recovery (to 0) → synchronize (to configured target; default later set to 50 in follow-up 5) → faction(rep target) > Bladeburner support > crime.
- Supersedes Round 2 "Covenant: memory upgrade before new sleeve": new sleeves first, then memory upgrades (later refined in follow-up 6: memory floor first, then new sleeves, then memory).
- Accepted spec defaults for the other research-driven choices: sleeves run in a separate worker (sleeve functions cost 4 GB each — too heavy for main.ts) coordinated via status.json; Bladeburner infiltration hysteresis; idle is never treated as manual; first sight of an unexpected task opens a manual window; stale coordination pauses spending only; no augs bought for manual sleeves; travel only for gym (sleeve crimes have no city requirement); Covenant gated on BN10 + Covenant membership.

### Follow-ups (consequences found while revising the spec)

4. The planner's top rep faction is always the one the suite puts the player on, so "never the player's faction" stops sleeves from helping the main target. Allow one sleeve on it?
   > Allow 1 sleeve on it: one sleeve may work the player's faction (rep stacks); other factions still one sleeve each; never the gang faction.

5. Sync 1→100% takes ~27.5 h per sleeve (int 0) on top of ~18.5 h recovery, and resets to memory at each install. Keep 100%?
   > Lower target, e.g. 50%: default sync target 50%, configurable.

6. New sleeves first means memory is bought only after all 5 Covenant sleeves (~$1.1e17), so sync never sticks across installs. OK?
   > Sleeves first with a small memory floor: bring each owned sleeve to a small memory floor (e.g. 10) first, then new sleeves, then more memory.

- Supersedes Round 3 items above where they conflict: at most 1 sleeve (configurable) on the player's faction; sync target default 50; Covenant order = memory floor (default 10) → new sleeves → memory up to cap.

## Model Tier Decision

- Prompt shown: "Which tier of model will build the sleeves jobs? Tenet workers now run on claude-code. This only changes how finely the work is split into jobs." Options: Frontier (recommended) / Local.
- User response: "Frontier (Recommended)"
- Selected model_tier: frontier
- Selection basis: explicit_user_choice

## Summary

Add an always-on sleeves module (A8) that assigns every sleeve a task from a configurable phase table — shock recovery, then crime, then faction work toward the augmentation the suite is saving for, with gym to meet stat needs and Bladeburner support tasks when the player is in Bladeburner — while obeying the game's faction rules and avoiding the player's own faction. It also buys sleeve augmentations (shock 0 only) and Covenant sleeves/memory under a reserve, per-cycle cap and aug-saving pause. Hand-reassigned sleeves are left alone for a configurable time. Without sleeve access the module is a silent no-op that reports why. Done when the phase-table, spending-guard, manual-override and no-sleeves tests pass headless against a v3.0.1-faithful fake NS.
