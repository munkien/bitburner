# UI prototype — design components (mock data only)

This is the first React artifact for the Bitburner automation UI: the ten
components `design.md` requires before panels are built, rendered in a
standalone Vite gallery with realistic BitNode 1 fixture data.

**It is not connected to the bridge.** There is no bridge client, WebSocket,
fetch, router, global app shell or persistence here. Every number comes from
`src/mocks/bn1.ts`. Nothing leaves the machine and there is no account or
sign-in surface.

The package is deliberately standalone: it has its own `package.json`, lockfile
and `node_modules`, and is not part of the root npm workspaces.

## Run

```sh
cd packages/ui/prototype
npm install
npm run typecheck
npm test
npm run build
npm run dev        # gallery at the printed localhost URL
```

Stack: Vite + React + TypeScript, CSS variables for theme tokens, Vitest +
@testing-library/react + jsdom. No charting dependency; the sparkline is inline
SVG and its accessible equivalent is a normal data table.

## Gallery

`src/App.tsx` renders every component with normal / degraded / error / empty
variants. `src/theme.css` holds all theme tokens (dark by default, plus a
high-contrast swap). `src/mocks/bn1.ts` is the only data source.

Representative BN1 fixtures cover the hacking economy, Hacknet, contracts, the
player panel and the connection states. BN1 deliberately has no gang,
corporation, sleeves or Bladeburner fixtures.

## Props contract

All components are presentational and typed. They never fetch, persist, or
issue network/bridge calls. Callbacks report **player intent**; a future
container is responsible for translating intent into bridge commands. Shared
data types live in `src/types.ts`.

### `PlayerStatBlock` — U1

```ts
{
  data: PlayerStatBlockData;
  className?: string;
}
```

`PlayerStatBlockData`:

```ts
{
  playerName: string;
  bitnodeLabel: string;
  hp: { current: number; max: number };
  playtime: string;
  karma?: number;
  money: PlayerStat;                 // label, pre-formatted value, optional unit
  hackingLevel: PlayerStat;
  experience: { current: number; nextLevelAt: number };
  multipliers: Array<{ id: string; label: string; value: number }>;
}
```

`PlayerStat.delta` is `{ value, direction: 'up' | 'down' | 'flat', timeframe,
sentiment? }`. The direction is rendered as an arrow **and** screen-reader
text, never colour alone.

### `ServerListRow` — U2

```ts
{
  server: ServerRowData;
  selected?: boolean;
  onSelect?: (hostname: string) => void;
}
```

`ServerRowData`: `hostname`, `hasAdminRights`, `purchasedByPlayer?`, `maxRam`,
`usedRam`, `openPorts`, `requiredPorts`, `runningScripts` (RAM in GB, counts as
numbers). Render inside a `<tbody>`; when `onSelect` is present the `<tr>` is
tabbable and Enter/Space select it. The searchable/filterable parent list is
out of scope.

### `ScriptRow` — U3

```ts
{
  script: ScriptRowData;
  onStop?: (pid: number) => void;
}
```

`ScriptRowData`: `pid`, `name`, `threads`, `ram` (total GB), `ticks`, `status:
'running' | 'paused' | 'error' | 'completed'`, `lastLog?`. The stop control is
visibly dangerous, is two-step, and names the consequence ("kills N threads and
frees X GB; the suite will not restart it automatically"). `onStop` fires only
after confirmation.

### `SystemDashboardHeader` — U4

```ts
{
  data: SystemDashboardData;
  onTogglePause?: () => void;
}
```

`SystemDashboardData`: `systemName`, `description?`, `phase`, `status:
'healthy' | 'degraded' | 'failed' | 'idle' | 'paused'`, `statusLabel` (plain
language, always rendered), `metric: { label, value, unit? }`,
`threshold: { label, value, relation: 'at least' | 'at most' }`, `paused?`.
The headline metric is always shown next to the threshold it is compared with.

### `ChartCard` — U5

```ts
{
  data: ChartCardData;
  formatValue?: (value: number) => string;
}
```

`ChartCardData`: `title`, `subtitle?`, `currentValue` (pre-formatted),
`trend: { direction, label }`, `timeRange`, `unit`, `points: Array<{ at, label,
value }>`. The SVG sparkline is `aria-hidden`; the same series is rendered in a
`<table>` inside an open `<details>` with a caption. Empty `points` renders an
explicit "no history yet" state.

### `LogLine` — U6

```ts
{
  line: LogLineData;
  selected?: boolean;
  onSelect?: (id: string) => void;
}
```

`LogLineData`: `id`, `timestamp` (ISO), `timeLabel?`, `level: 'debug' | 'info' |
'warn' | 'error' | 'audit'`, `source: 'suite' | 'game' | 'bridge'`, `message`,
`rule?: { id, description, observed, threshold }`. The rule and threshold are
printed inline (C3), not hidden. With `onSelect`, the `<li>` is tabbable and
Enter/Space selects it; selection sets `aria-current`.

### `AlertBanner` — U7

```ts
{
  alert: AlertData;
  onDismiss?: (id: string) => void;
  onAction?: (id: string) => void;
}
```

`AlertData`: `id`, `severity: 'critical' | 'warning' | 'info'`, `title`,
`message`, `threshold` (the triggering condition and the threshold it crossed),
`triggeredAt`, `triggeredAtLabel?`, `action?: { label }`. The banner is
`role="alert"`, severity is a word plus an icon, and dismiss is a named button.

### `ConfigField` — U8

```ts
{
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
  unit?: string;
  inputType?: 'text' | 'number';
  min?: number; max?: number; step?: number;
  validation?: { state: 'valid' | 'invalid' | 'pending'; message?: string };
  onApply?: (value: string) => void;
  applyPending?: boolean;
  appliedAt?: string;
}
```

Invalid state sets `aria-invalid`, links the error via `aria-describedby`, and
announces it with `role="alert"`; **apply is disabled while invalid**. Valid
state offers an explicit hot-apply control and confirms "Applied at … — no
restart required." The component is controlled (`value` + `onChange`).

### `EmptyState`

```ts
{
  title: string;
  description: string;       // what would appear here, and why it is empty
  hint?: string;
  action?: { label: string; onClick: () => void };
  className?: string;
}
```

### `ConnectionDegradedState` — U7

```ts
{
  data: ConnectionDegradedData;
  onRetryNow?: () => void;
}
```

`ConnectionDegradedData`: `status: 'degraded' | 'reconnecting' | 'disconnected'`,
`reason`, `lastUpdateAt`, `lastUpdateLabel?`, `paused: string[]`, `reconnect: {
attempt, maxAttempts, nextRetryInSeconds }`. **There are deliberately no value
props.** When the link is down there is nothing current to show, so the view
states that live values are hidden and refuses to render last-known numbers.

## Mock-vs-bridge boundary

| Layer | This prototype | Real integration |
|---|---|---|
| Data | `src/mocks/bn1.ts`, static | Bridge-derived view models, pushed or polled over localhost |
| Rendering | Components take props | Same components, wrapped by containers |
| Actions | Callbacks update local gallery state | Callback intent → bridge command → pushed command file (B4) |
| Persistence | None (not even `localStorage`) | Bridge history/config/snapshot stores |
| Network | None | Localhost only (U9); no external requests |
| Auth | None | None — local-only product |

The components do not encode a bridge wire format. The exact Remote API
protocol is a known unknown in `.tenet/project/architecture.md`; this prototype
does not guess it. Callback shapes are UI intent only and may change when the
bridge contract is written.

## What each component will need from the bridge

`getAllServers` returns only **hostname / hasAdminRights / purchasedByPlayer**.
It cannot supply RAM, ports, running scripts or script stats. Per doctrine
finding **F7**, those fields must come from suite telemetry (or a save parse),
not the Remote API.

| Component | Fields | Eventual source | Remote API cannot supply |
|---|---|---|---|
| PlayerStatBlock | money, hacking level, exp, HP, karma, playtime, multipliers | `getSaveFile` / derived save view | — |
| ServerListRow | hostname, admin, purchased | `getAllServers` | — |
| ServerListRow | RAM (max/used), open/required ports, running-script count | **suite telemetry** | **Yes — F7** |
| ScriptRow | name, pid, threads, RAM, ticks, status, last log | **suite telemetry** | **Yes — F7** |
| ScriptRow | stop command | command channel / pushed file (B4) | Start/stop is not a Remote API method |
| SystemDashboardHeader | phase, status, metric | suite module telemetry + config thresholds | Per-module state is not a Remote API surface |
| SystemDashboardHeader | threshold values | config schema (C1) | — |
| ChartCard | series, current, trend, range | bridge history store (≥7 days, durable) | History is bridge-owned `getSaveFile` returns one snapshot |
| LogLine | timestamp/level/source/message/rule/threshold | suite, game and bridge logs; C3 fields emitted by the suite | — |
| AlertBanner | severity/title/message/threshold/time | bridge connection state + suite alerts + config thresholds | — |
| ConfigField | value/unit/validation, hot apply | config schema (C1) + command channel (B4) | Config is not exposed by the Remote API |
| EmptyState | copy only | caller | — |
| ConnectionDegradedState | status/reason/paused/reconnect | bridge connection state (B5) | Connection state is bridge-owned |

## Open questions for the real contract

Recorded, not guessed:

1. **Telemetry schema for U2/U3** — field names, freshness markers and how a
   partial telemetry push is represented (F7). Do missing fields render as
   "unavailable" or does the row hide?
2. **Snapshot vs delta** — does the bridge push full view models or deltas, and
   how does the UI distinguish a stale field from a current one?
3. **Script stop semantics** — kill one pid, all threads of a script, or all
   scripts on a host? What acknowledgement does the command channel return,
   and how is a two-second push budget surfaced (B4)?
4. **Ticks** — is this the game's script tick counter, a suite loop counter, or
   a UI sample number? The label is intentionally generic until defined.
5. **Chart aggregation** — does the history store serve raw points,
   pre-aggregated ranges, or both? Timezone and money notation (compact vs the
   game's `$1.234m` style) need one decision.
6. **Log transport** — backfill/pagination limits, dedupe across suite/bridge,
   whether filtering/search is server-side, and whether `rule` is structured or
   pre-formatted text.
7. **Alert lifecycle** — is dismissal per browser session or persisted by the
   bridge? When does an alert re-fire after reconnect? Should a burst of alerts
   be coalesced before announcing?
8. **Config apply model** — draft vs applied value, server-side validation
   against the same schema, optimistic apply vs authoritative echo, and what the
   UI shows if a hot apply is rejected.
9. **Connection state names** — the bridge's real state machine (`degraded`,
   `reconnecting`, `disconnected`, …), the source of `paused`, and whether stale
   values may ever be shown with an explicit age.
10. **Identity and keys** — stable keys for servers, script instances, alerts
    and log lines; whether player name/BitNode label come from the save.
11. **Units** — the one formatting module for money, RAM, percentages, rates
    and durations, shared by every panel.
12. **Accessibility policy for live data** — how often `role="alert"` /
    `role="status"` may announce under rapid updates, and whether users can turn
    announcements down without hiding the visual state.

## Accessibility decisions in this prototype

- Alerts and connection loss use `role="alert"`; apply confirmations and
  selection echoes use `role="status"`.
- Status colours are always paired with a word and an icon.
- Server rows and log lines are keyboard-reachable; Enter/Space activate the
  selection callback.
- The chart's SVG is decorative and its table is open by default.
- Focus order follows DOM/visual order; a skip link jumps to the gallery.
- Invalid config inputs expose `aria-invalid` and a linked error message.
- Connection-degraded never renders last-known values as current.

## Out of scope

No bridge client, WebSocket, fetch, router, global app shell, charting library,
persistence, authentication, or changes outside `packages/ui/**`. The mock
files are fixtures, not a proposed wire format.
