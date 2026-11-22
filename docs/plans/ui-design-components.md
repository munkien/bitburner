# Plan — UI design components (milestone 3 prerequisite)

Worktree branch: `tenet/2026-11-21-ui` (independent of the BN1-suite run).
Read first: `.tenet/project/design.md`, `.tenet/project/product.md` (U1–U11),
`.tenet/project/architecture.md` § bridge/data flow.

## Mission

Build the first real React UI artifacts: the ten design components `design.md`
requires before panels are built, in a standalone prototype app with realistic
mock data. **No bridge exists yet**, so there is no live data wiring and no
assumption of a final API shape.

## Placement and isolation (important)

Create a **standalone** app at `packages/ui/prototype/` with its own
`package.json`, its own lockfile and its own `node_modules`. Do **not** add it to
the root workspaces (`packages/*` only matches direct children, so
`packages/ui/prototype` is naturally excluded) and do **not** modify the root
`package.json`, `tsconfig.json`, `vitest.config.ts`, or any other root file.

Suggested stack: Vite + React + TypeScript, CSS variables for theme tokens (no
CSS-in-JS dependency required), Vitest + @testing-library/react + jsdom for tests.
Keep dependencies few and mainstream.

## Components (all required by design.md)

Each is a typed, reusable component with realistic BN1 mock data and explicit
states where relevant:

1. `PlayerStatBlock` (U1) — money, hacking level, exp/progress, multipliers; units and deltas.
2. `ServerListRow` (U2) — hostname, admin, RAM, ports, running scripts; searchable/filterable parent list is out of scope, the row must render all fields.
3. `ScriptRow` (U3) — script name, threads, RAM, ticks, status; a stop control that is visibly dangerous.
4. `SystemDashboardHeader` (U4) — system name, phase/status, key metric, threshold it is compared against.
5. `ChartCard` (U5) — title, current value, trend, time range; must include a readable tabular/textual equivalent for accessibility.
6. `LogLine` (U6) — timestamp, level, message, and the rule+threshold that justified the action (C3).
7. `AlertBanner` (U7) — severity, trigger threshold, dismiss action.
8. `ConfigField` (U8) — label, current value, unit, validation error state, hot-apply affordance.
9. `EmptyState` — explains what would appear and why it is empty.
10. `ConnectionDegradedState` (U7) — link lost, what is paused, reconnect status; must not show stale numbers as current.

## Design doctrine to honour

- Control-room tone, not marketing dashboard.
- Dark by default; theme tokens in one CSS file so themes are a swap.
- Density over whitespace; usable at one- and two-monitor widths, reflow not horizontal scroll.
- Colour encodes state but is never the sole carrier — always pair with text or an icon.
- Dangerous actions name the consequence and threshold.
- Local-only feel: no account, sign-in, imagery implying a hosted SaaS.
- Accessibility minimums: keyboard-navigable tables/logs, alerts announced (`role="alert"`), chart has a text/table equivalent, focus order follows visual order.

## Deliverables

- `packages/ui/prototype/` app:
  - `src/components/**` — the ten components above.
  - `src/mocks/**` — realistic BN1 data (server table, logs, alerts, chart series).
  - `src/theme.css` — tokens, dark theme, state colours.
  - `src/App.tsx` + `src/main.tsx` — a component gallery rendering every component and its variants (normal / degraded / error / empty).
  - Tests: one test file per component (render + the a11y-critical behaviour: alert role, keyboard-reachable rows/log, chart tabular equivalent, connection-degraded refuses stale values) and a gallery smoke test.
  - `README.md` — props contract for each component, mock-vs-bridge boundary, open questions for the real contract.
- Update `packages/ui/README.md` only to point at the prototype and state that it is mock-data only.

## Explicitly out of scope

- No bridge client, no WebSocket, no fetch, no persistence.
- No changes outside `packages/ui/**`.
- No router, no global app shell, no charts library requirement (a tiny inline SVG sparkline is fine).
- Do not guess the bridge API. In the README, list what each component will need and mark what the Remote API cannot supply (per doctrine finding F7: RAM, ports and running scripts come from suite telemetry, not `getAllServers`).

## Gates (report exit codes verbatim)

Run inside `packages/ui/prototype`:

1. `npm install` (own lockfile; never touch the root lock).
2. `npm run typecheck` → 0.
3. `npm test` → all component tests green.
4. `npm run build` → succeeds.

Then verify from the worktree root that `git status` shows only `packages/ui/**`
and `docs/plans/**` changes.

## Commit

Commit on `tenet/2026-11-21-ui` with
`tenet(ui): design component prototypes with mock data`.
Report the SHA, gates, and any deviation with its reason.
