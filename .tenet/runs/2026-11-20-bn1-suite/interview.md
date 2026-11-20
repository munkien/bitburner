# Interview: Bitburner v3 — BN1 Headless Suite

Date: 2026-11-20
Mode: Full
Rounds: 2

## Mode Selection
- Prompt shown: "Recommended: Full. Rationale: this is greenfield implementation — a fresh repo skeleton, a mock-NS harness, a fake Remote API server, then the hacking economy — with 14 unresolved doctrine defects and a 51-requirement product ledger. Full mode spends the upfront work where it pays: the harness boundary that every later gate depends on. Which mode?" Options: Full / Standard.
- User response: Full.
- Selected mode: full
- Selection basis: explicit_user_choice

## Clarity Score
- Round 1: Goal 0.80, Constraints 0.70, Success 0.80 -> 0.77 (below gate). Gaps: unquantified acceptance, undefined failure modes, unpinned toolchain.
- Round 2 (final): Goal 0.80, Constraints 0.80, Success 0.80 -> **0.80 / 0.80 required. PASSED.**
- Residual non-blocking notes: acceptance is deliberately state-based with no time bound; spending caps have defaults but no fixed numbers (config-owned); K5 is measured not gated; a live-but-wedged loop is covered by the watchdog in spirit rather than by a named scenario.

## Round 1 — carried decisions from the doctrine-review run

These were decided during the 2026-11-18 review and are adopted as authoritative here (recorded in `.tenet/knowledge/2026-11-18_bn1-suite-build-decisions-pre-agreed.md`):

- **Milestone 1** is the headless suite only. No bridge, no React UI. Acceptance: fresh save → suite runs unattended → `w0r1d_d43m0n` destroyed → BN1 marked complete in the campaign ledger.
- **Suite build**: native TypeScript pushed to the game as `.ts`/`.tsx`; typecheck-only build, no emit; the full import closure must be pushed before first run.
- **Config**: `config.json` + JSON Schema, shared with the future UI; no magic numbers in suite code.
- **Repo layout**: npm workspaces — `packages/suite`, `packages/bridge`, `packages/ui`, `packages/config-schema`; bridge/UI stay empty.
- **Tests**: Vitest; `npm test` as the single command.
- **Known blocker carried forward**: the shell acceptance verifier from the review run is deferred (`.tenet/runs/2026-11-18-doctrine-review/deferred.md` D1–D4). Milestone 1 must replace it with a Vitest suite derived from the spec's failure modes, not from critic incidents.

## Round 2

### Questions Asked

1. Which systems must milestone 1 actually automate to reach `w0r1d_d43m0n` in BN1?
   > **Hacking economy + augmentation routing.** Root/nuke economy, weaken/grow/hack batching sized to free RAM, home RAM + cloud server purchasing, augmentation planning, faction reputation. Hacknet, coding contracts, gang, corporation, sleeves and stocks are deferred, not dropped.
2. Where does the campaign ledger live?
   > **In-game home file.** `ns.write` a JSON ledger to `/data/ledger.json` on home. Survives augmentation installs and script restarts, and the future bridge can read it with `getFile`.
3. May the suite spend money on its own?
   > **Auto-spend within configured caps.** Home RAM, cloud servers, augmentations. Caps are the only brake; every purchase logs the rule and threshold that justified it (C3). No prompt, no pause.
4. Which default preset ships enabled?
   > **Balanced** — keeps a reserve, buys gradually.
5. How should a headless run be observable?
   > **tprint lines + `/data/status.json`** written each cycle (state, current goal, thresholds), readable in-game now and consumable by the bridge later.
6. A15 — how should the suite behave when the player takes over manually mid-run?
   > **Re-derive and continue.** Every cycle re-reads game state; if the player changed something, the suite adapts on the next tick without pausing or claiming ownership.

### Decisions Made

- Milestone scope fixed: hacking economy + aug routing only. Everything else is deferred to later milestones.
- Ledger is a game-side JSON file at `/data/ledger.json`; it is the durable record K7's campaign check reads.
- Spending is autonomous within caps; auto-spend is not an "opt-in per purchase" flow.
- Default preset `balanced`; `conservative` and `aggressive` ship as alternates (C4, aim).
- Observability is dual: human-readable `tprint` decisions and machine-readable `/data/status.json`.
- Manual play never pauses the suite; it re-derives.
- Acceptance-suite replacement is in scope for this milestone, not deferred further.

### Remaining Ambiguities

- None blocking. Exact early-game target ordering and threshold values are agent judgment, expressed as config defaults and revisable without a code change.

## Round 3

### Questions Asked

1. How exactly is "BN1 complete" verified by the milestone gate?
   > **Ledger entry + destruction event, no time bound.** Pass = the ledger records BN1 complete and the run log contains the `w0r1d_d43m0n` destruction event, reported by the headless harness. A slow but correct run still passes.
2. What should the suite do if it crashes or money stalls to zero?
   > **Watchdog restart + alert.** The entrypoint is restarted if it stops, one alert line is logged, and the run continues. Repeated crashes within a window stop the run and write a failure status.
3. K5 (under 2% engine overhead) has no measurement method yet. What does milestone 1 do?
   > **Measure, don't gate.** Record wall-clock and simulated-tick overhead in the harness; keep the 2% target as an aim-tier check with a method defined later. Do not fail the build on it yet.
4. How should toolchain and dependency versions be pinned?
   > **Pin exact + lockfile.** Exact versions in `package.json`, committed lockfile, Node 22 LTS pinned in `.nvmrc` and `engines`.

### Decisions Made

- Acceptance proof is state-based, not time-based: ledger + destruction event.
- A watchdog owns liveness; crashes are recoverable, repeated crashes are a hard stop with a written failure status.
- K5 is measured and reported, not gated, in this milestone.
- Reproducible installs: exact pins, lockfile, Node 22.
- Security posture restated (from doctrine): no network calls from the suite, no save-file writes, no file deletion; the suite only uses `NS` APIs and the game's own filesystem.

### Remaining Ambiguities

- None. Failure thresholds for "repeated crashes within a window" are config values with defaults.

## Delivery Mode Decision
- Prompt shown: "Delivery mode for this run — autonomous (one end-to-end run after confirmation) or agile (sliced with checkpoints after each slice)?"
- User response: Autonomous.
- Selected delivery_mode: autonomous
- Selection basis: explicit_user_choice

## Model Tier Decision
- Prompt shown: "Which tier of model executes the jobs — frontier or local?"
- User response: frontier.
- Selected model_tier: frontier
- Selection basis: explicit_user_choice

## Summary

Build the BN1 headless automation suite for Bitburner v3.0.1 in a new npm-workspaces repo: a mock-`NS` harness and a fake Remote API server (even though the bridge is deferred, K3 requires both to exist before feature work), then the hacking economy, augmentation planning and faction-rep modules that carry a fresh save to destroying `w0r1d_d43m0n` in BN1 unattended. Native TypeScript, config-as-JSON-Schema, Vitest, autonomous spending within caps, and a game-side campaign ledger plus `status.json`. No bridge, no UI, no Hacknet/gang/corp/stocks in this milestone. Acceptance is a headless run that reaches BN1 completion and records it in the ledger.
