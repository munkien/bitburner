# Planned GitHub issues

These issue bodies were prepared but could not be created on GitHub because the configured CLI token lacks `issues:write` (HTTP 403). Create them with `gh issue create --title ... --body-file ...` after refreshing the token.

---

## Campaign: add BitNode 13-15 profiles and multiplier matching

Status: Ready

## 概要

Extend the campaign module with BitNode 13-15 multiplier profiles, strategy focuses and exact matching so the campaign catalog covers all valid v3.0.1 BitNodes.

## 背景 / モチベーション

The current campaign core supports BN1-12 only. `getBitNodeMultipliers()` is valid for BitNodes 1-15, and BitNode 13-15 currently fall back to a generic profile.

## 受け入れ条件

- [ ] `campaign/profiles.ts` includes cited v3.0.1 multipliers for BitNodes 13, 14 and 15, including all fields in `BitNodeMultiplierValues`.
- [ ] `matchBitNodeProfile()` and `selectBitNodeStrategy()` identify BN13-15 from their multiplier tables and choose distinct documented focuses.
- [ ] Unit tests cover BN1-15 profile matching, including the BN12 Source-File levels, and assert existing BN1-12 results are unchanged.
- [ ] The config schema still accepts sequence entries 1-15 and rejects invalid or duplicate nodes.
- [ ] `npm run typecheck && npm run lint && npm test` passes and the campaign docs table is updated.

## スコープ外

- Automatic module toggles per BitNode (tracked separately).
- Live game validation outside the fake NS.

## 参考

- `packages/suite/src/campaign/`
- `docs/product.md` A13
- `packages/suite/src/testing/data/bn1.json`

---

## Campaign: apply per-BitNode strategy overrides to module configuration

Status: Ready

## 概要

Make the selected BitNode strategy affect runtime module configuration instead of only being exposed in observation/status, with validated per-BitNode overrides.

## 背景 / モチベーション

`selectBitNodeStrategy()` currently selects focus and recommended modules for BN1-12, but launchers still read only the base config. A BN2 run should be able to disable non-gang modules, and a BN8 run should be able to tune stocks/crime behaviour without editing the whole config by hand.

## 受け入れ条件

- [ ] Config schema, types, defaults, presets, root config and config loader support validated `campaign.bitnodeOverrides` keyed by BitNode 1-15 with an explicit overridable key set.
- [ ] The resolved config for the active BitNode applies override fields to the module launchers/strategies for at least gang, corporation, bladeburner, stocks, hacknet, sleeves and contracts.
- [ ] Invalid overrides are rejected by validation or dropped with an explicit warning, matching the existing sleeves override pattern.
- [ ] Unit tests prove representative per-node overrides change launcher/decision behaviour and that no override leaves existing defaults unchanged.
- [ ] `npm run typecheck && npm run lint && npm test` passes and config documentation is updated.

## スコープ外

- Adding new modules beyond the existing suite modules.
- Editing the live game's config file directly.

## 参考

- `packages/suite/src/campaign/strategy.ts`
- `packages/suite/src/config/`
- `packages/config-schema/schema.json`

---

## Campaign: model multi-BitNode reset simulation and acceptance

Status: Ready

## 概要

Extend the fake NS and simulation drivers so destroying one BitNode performs a real reset into the next campaign node, then add an acceptance path that proves sequential progression and durable ledger updates.

## 背景 / モチベーション

The campaign ledger and next-node routing are unit-tested, but `fakeNs.destroyW0r1dD43m0n()` currently only flips `bitNodeFinished`; it does not enter the next BitNode or reset the world. A full campaign cannot yet be simulated headlessly.

## 受け入れ条件

- [ ] The fake `destroyW0r1dD43m0n(nextBN)` models entering the next BitNode: current node, node-reset timestamp, servers, faction state, player progress and home RAM follow v3.0.1 reset rules.
- [ ] The orchestrator records the completed node and opens the next node in the durable ledger across the reset without replaying purchases or installs.
- [ ] An acceptance test drives at least BN1 -> BN2 and asserts the next-BitNode argument, reset state, ledger statuses and new strategy selection.
- [ ] A deterministic campaign check marks all twelve nodes complete and rejects a ledger missing any node.
- [ ] `npm run typecheck && npm run lint && npm test && npm run test:acceptance` passes.

## スコープ外

- BN13-15 campaign profiles (tracked separately).
- Real-time balance or live game validation.

## 参考

- `packages/suite/src/testing/fakeNs.ts`
- `packages/suite/src/simulation/runBn1Simulation.ts`
- `packages/suite/src/campaign/ledger.ts`
- `tests/unit/campaign-ledger.test.ts`

---

## Reduce main.ts static RAM by moving singularity, stocks and hacknet work out of the entrypoint

Status: Ready

## 概要

Slim the production `main.ts` bundle so the orchestrator does not pay the static RAM costs of singularity, stock and hacknet APIs when the selected BitNode strategy does not need them in the entrypoint.

## 背景 / モチベーション

`main.ts` still imports direct singularity, stock and hacknet calls. In BitNode 1 without Source-File 4 the singularity functions are charged at the SF4 multiplier and can push the entrypoint toward the 1024 GB static RAM cap. A slim entrypoint is also a prerequisite for a true fresh-save install.

## 受け入れ条件

- [ ] The bundled `main.ts` contains no `ns.singularity.*`, `ns.stock.*` or `ns.hacknet.*` member references for paths that are not needed by the entrypoint.
- [ ] Moved work runs in separate workers with guarded execution, durable state/status handling and existing behavior preserved.
- [ ] RAM boundary tests prove `main.ts` omits the moved namespaces while worker bundles contain them, and report the derived static RAM of each entrypoint.
- [ ] Existing unit, integration, simulation and acceptance tests pass, and `node tools/push.mjs` rebuilds the upload.
- [ ] `STATUS.md`/docs describe the new launch requirements.

## スコープ外

- Moving long-running module workers off home; only the hack batcher uses all rooted hosts.
- Changing game rules or spending thresholds.

## 参考

- `packages/suite/src/main.ts`
- `packages/suite/src/orchestrator/`
- `tests/unit/sleeves-ram-boundary.test.ts`
- `tools/push.mjs`

---

## Operations: record a live BN1 validation run and harden bridge restart/command pickup

Status: Ready

## 概要

Record the first real in-game BN1 validation run and close the bridge operations gaps needed to operate the suite hands-off.

## 背景 / モチベーション

Completion proof so far is the SF4 headless simulation; there is no recorded live run. Bridge polling, snapshot, restart acknowledgement and command handling are still partly manual or unimplemented.

## 受け入れ条件

- [ ] A live BN1 run is recorded with the suite version, config, observed phases, any crash/restart events and unresolved divergences filed as follow-up issues.
- [ ] Bridge restart request/ack is observed end-to-end: supervisor writes the ack and bridge reports the restart result without requiring manual checking.
- [ ] A pushed command file pauses/resumes at least one module mid-run and the suite applies it within the configured 2 second budget.
- [ ] Integration tests against the fake Remote API cover restart ack and command pickup.
- [ ] `docs/install.md`, `STATUS.md` and the run-recording docs reflect the verified operation procedure.

## スコープ外

- Building the full React UI (tracked separately).
- Automating manual game actions such as the first world-daemon destruction without Source-File 4.

## 参考

- `STATUS.md`
- `docs/bridge.md`
- `docs/install.md`
- `packages/bridge/`

---

## Corporation expansion: products, research, exports, upgrades and IPO

Status: Ready

## 概要

Expand the corporation module from the current profitable-division core to the remaining v3.0.1 corporation systems.

## 背景 / モチベーション

The suite can create a corporation, manage offices/materials, sell produced materials and accept investment rounds, but products, research trees, exports, corporation upgrades/unlocks and IPO/shares are not modelled.

## 受け入れ条件

- [ ] Pure strategy and guarded executor cover product development/pricing, research purchases, exports and corporation upgrades/unlocks with configurable caps and reserves.
- [ ] IPO/share issuance and dividend actions are gated by explicit config and preserve the single-spend/reserve invariants.
- [ ] Fake corporation world models the new v3.0.1 formulas and rejection paths, with unit and simulation tests for a profitable product division.
- [ ] A config-driven test proves no spend can exceed configured caps or the player/corporation reserve.
- [ ] `npm run typecheck && npm run lint && npm test && npm run test:acceptance` passes and `STATUS.md`/docs are updated.

## スコープ外

- Live corporation validation in a real save.
- Changing existing core division/office behavior.

## 参考

- `packages/suite/src/corporation/`
- `docs/research/`
- `docs/product.md` A7

---

## Bladeburner depth: city/chaos/population strategy and HP/team event modelling

Status: Ready

## 概要

Deepen Bladeburner automation with city/chaos/population strategy, HP/hospitalization handling, team casualties and random-event modeling.

## 背景 / モチベーション

The current Bladeburner module ranks actions by success chance and handles stamina hysteresis, but it does not optimize city/chaos/population or account for HP loss, hospitalization, team casualties or random events.

## 受け入れ条件

- [ ] Strategy selects city/chaos/population actions per configured rules and switches targets when thresholds are met.
- [ ] HP loss, hospitalization and recovery are observed/executed with configured safety gates; the module never starts a lethal action when the guard forbids it.
- [ ] Team casualties and random events are modelled in the fake Bladeburner world and handled without throwing or stalling the worker.
- [ ] Acceptance test covers a stamina/HP/city sequence and proves ranking still follows the success-chance formula when events occur.
- [ ] `npm run typecheck && npm run lint && npm test && npm run test:acceptance` passes and docs are updated.

## スコープ外

- New Bladeburner APIs not present in v3.0.1.
- Sleeve-specific Bladeburner task changes beyond existing sleeves support.

## 参考

- `packages/suite/src/bladeburner/`
- `packages/suite/src/testing/bladeburnerWorld.ts`
- `docs/product.md` A11

---

## Runtime control and coexistence: module pause/resume, manual takeover and offline elevated scripts

Status: Ready

## 概要

Complete A14, A15 and A16 so modules can be controlled at runtime, coexist with manual play and behave correctly under Offline Elevated Scripts.

## 背景 / モチベーション

Current modules read config on evaluation, but there is no suite command channel for pause/resume, manual takeover beyond sleeves is incomplete, and offline elevated script semantics are not verified for double-spend/missed-cycle safety.

## 受け入れ条件

- [ ] Command files can start, stop and pause/resume every module without restarting `main.ts`; a fake-game e2e pauses and resumes a module mid-run.
- [ ] Manual play takeover is detected from game state, leaves durable state consistent, and allows a clean suite restart without overwriting player progress.
- [ ] Offline elevated script fixtures run through the suite without double-spending or missing scheduled cycles, or the implementation explicitly parks with a documented reason where the API cannot support it.
- [ ] Tests cover A14/A15/A16 gates and the full test suite passes.
- [ ] Docs describe command files, takeover detection and offline behavior.

## スコープ外

- Building the UI controls that send command files (tracked separately).
- Changing existing module decision strategies except where needed for pause/coexistence.

## 参考

- `docs/product.md` A14, A15, A16, B4
- `packages/bridge/`
- `packages/suite/src/orchestrator/`

---

## Progression depth: per-BitNode augmentation routing and donation-based faction reputation

Status: Ready

## 概要

Complete A10/A12 progression depth with per-BitNode augmentation routing and configurable donation-versus-work faction reputation.

## 背景 / モチベーション

Augmentation priority and faction work are config-driven, but only the sleeves module has per-BitNode overrides, and there is no donation-based reputation strategy.

## 受け入れ条件

- [ ] Config/schema supports per-BitNode augmentation routing and faction reputation policy (work vs donation) with validated overrides and preset/root-config updates.
- [ ] Planner tests cover BN1 and BN6 multiplier profiles and switch between work and donation at the configured reputation bar/cost ratio.
- [ ] Donation spending respects the single budget/reserve function and is refused when the game reports donation unavailable.
- [ ] Existing BN1 completion chain acceptance passes unchanged.
- [ ] `npm run typecheck && npm run lint && npm test && npm run test:acceptance` passes and docs are updated.

## スコープ外

- BitNode campaign routing (tracked separately).
- Sleeve augmentation logic beyond existing per-sleeve behavior.

## 参考

- `packages/suite/src/progression/`
- `packages/suite/src/config/`
- `docs/product.md` A10, A12

---

## Bridge-backed React UI (U1-U11)

Status: Draft

## 概要

Build the real external React UI backed by the bridge and replace the current mock-data prototype.

## 背景 / モチベーション

The repository has only `packages/ui/prototype` with mock data. Product requirements U1-U11 cover live player/server/script panels, per-system dashboards, history charts, logs, alerts, config editing, theming and a file/code editor, all driven by the bridge over localhost.

## 受け入れ条件

- [ ] The UI reads all live state through the bridge API and never writes save data outside the game.
- [ ] Player, server list, script manager, module dashboards (hacknet, gang, corp, Bladeburner, sleeves, stocks, contracts), history charts, log console, alerts, config editor and file editor are implemented with component/e2e tests.
- [ ] The UI runs locally with no account and no external network traffic; themeable styling works at one- and two-monitor widths.
- [ ] A documented one-command local start path exists after `git clone` and `npm install`.
- [ ] All U1-U11 gates pass against the fake Remote API and the build is documented in `STATUS.md`.

## Ready にするための未決事項

- [ ] Which UI framework/version and charting/library stack should be chosen for the existing prototype?
- [ ] Which U1-U11 items are in the first UI milestone versus deferred?
- [ ] What is the exact local start command and default port contract with the bridge?
- [ ] Which browser/e2e test tool should be the gate for the UI?

## スコープ外

- Hosted or cloud deployment; all UI traffic stays on localhost.
- Writing save files or restoring snapshots automatically.

## 参考

- `docs/product.md` U1-U11, B1-B6, K1-K4
- `packages/ui/prototype`
- `packages/bridge/`

