# Bitburner 4 — Suite

Automation suite that plays Bitburner v3.0.1 from a fresh save to BitNode-1
completion. Native `.ts` modules, no emit; the build produces type
information only.

- `packages/config-schema/` — validated config model shared with the suite
  and (future) UI; the single source of thresholds (C1).
- `packages/suite/src/` — orchestrator, economy, progression and completion
  modules.
- `packages/bridge/`, `packages/ui/` — placeholders (milestones 3 and 4).

Later jobs (F2+) add the modules under `packages/suite/src/`.
