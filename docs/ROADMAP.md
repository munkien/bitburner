# Roadmap

Current state and next priorities. The authoritative requirements remain in [`product.md`](./product.md).

## Done (headless, mock/fixture-tested)

- BN1 hacking economy, augmentation progression and completion chain.
- Hacknet and coding contracts.
- Stock market.
- Sleeves (including BN10 Covenant and manual coexistence).
- Gang (A6): recruitment, task selection by aggressiveness, territory warfare, ascension and guarded equipment purchases.
- Corporation core (A7): creation, division, Office/Warehouse APIs, office/employees, required materials, produced-material sales, investment rounds and profitable-division simulation gate.
- Bladeburner (A11): division auto-join, action ranking by estimated success chance, configured stamina/HP/chaos recovery rules, city policy with population/chaos/community thresholds, contracts, operations, black ops, team size, autolevel, skill upgrades, and fake model for HP/hospitalization, team casualties and random events.
- Progression depth: per-BitNode augmentation routing, install threshold and configurable donation/work faction reputation policy with re-evaluated state-dependent donation refusals; post-reset Homicide kill objective (default 30) with explicit stop after target, reset-callback relaunch and Bladeburner coordination (deferred only without The Blade's Simulacrum).
- BitNode campaign core (A13/K7): BN1-15 multiplier profiles, live multiplier reads with SF5 gating, per-BitNode strategy selection, campaign ledger progress and next-BitNode completion routing.
- Slim `main.ts` spawn router + `bootstrap/supervisor.ts` + `orchestrator/worker.ts` decision worker (3.85 GB derived router RAM), dedicated `stocks/worker.ts`, `hacknet/worker.ts` and `backdoor/worker.ts` workers (automated shortest-path backdoor installation on all eligible rooted servers), orchestrator, ledger, watchdog, recorder, bridge core/mirror/supervisor/restart handling.
- Config schema, presets and safety tests.
- Repository surface: root README, MIT license and the checked v3.0.1 NS/Remote API coverage matrix (`npm run coverage`).
- Fresh BN1 bootstrap (A1): 4 GB-compatible spawn router, economy-only `fresh/worker.ts`, locked world-daemon routing with honest manual boundary, and a real-upload 4 GB install e2e.

## Next

1. **Live BN1 validation and operations hardening** — record a real in-game run; close bridge restart-ack and command pickup; get the first SF4-enabled BN1 completion recorded.
2. **Corporation expansion** — products, research trees, exports, corporation upgrades/unlocks, IPO/shares and multi-division coordination.
3. **BitNode campaign depth** — per-BitNode module overrides, Stanek's Gift/IPvGO/darknet theme automation, full multi-node reset simulation and live campaign validation.
4. **Runtime control and coexistence** — command-channel pickup, module pause/resume, manual takeover beyond sleeves, offline elevated scripts.
5. **Bridge and UI** — polling/snapshots/local API, then the bridge-backed React UI (U1–U11).

## Known limits to keep visible

- Fresh BN1 lacks Source-File 4 and cannot complete singularity steps automatically.
- `docs/specs/roadmap-2026-11-20.md` is the original milestone plan and contains historical context only.
