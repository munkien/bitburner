# Project Design

> **Derivation note.** Greenfield repository (see `overview.md`). This is the intended experience baseline derived from `product.md` § U, not a description of shipped UI. Confirm and refine with the visuals phase before building panels.

## The Experience In One Paragraph

A player opens a browser tab next to a running game and sees what their automation is doing, why it did it, and whether anything is wrong — at a glance, without reading logs. The tone is a control room, not a dashboard product. The UI is a window onto a machine that is already running, and the player should be able to trust it enough to leave it alone, and to intervene fast enough when they don't.

## Surfaces And Their Jobs

| Surface | Job | Anti-pattern |
|---|---|---|
| Player panel (U1) | "How am I doing?" — money, HP, exp rates, multipliers | Burying multipliers; they change strategy and deserve prominence |
| Server list (U2) | "What am I on?" — admin, RAM, ports, scripts | A flat dump; it must be searchable and filterable |
| Script manager (U3) | "What's running, and stop it" | Showing scripts without live threads/RAM/ticks |
| System dashboards (U4) | One per automated system, stats + controls | Merging systems into one mega-view |
| Charts (U5) | Trend over time, ≥7 days | Charts that lose history on restart |
| Log console (U6) | Why did it do that? | Logs without level filters and search |
| Alerts (U7) | Something needs you | Alerts that can't be dismissed or lack the triggering threshold |
| Config editor (U8) | Change a threshold, hot | Free-text fields that accept invalid values |
| File editor (U11) | Edit game files without leaving the browser | Editor that silently diverges from the game's copy |

## Interaction Doctrine

**Live, not polled-by-hand.** The UI never makes the player press refresh. State arrives because the bridge holds the connection (B1, B2). Staleness is *shown*, not silently tolerated: if the game link drops, the connection state becomes visibly degraded rather than the numbers quietly freezing (U7).

**Every control is hot.** Settings apply without restarting the suite (U8, A14). This is an experience rule as much as a technical one — a config editor that needs a restart teaches the player not to adjust anything.

**Explainability is visible, not buried.** C3 requires every automated action to log the rule and threshold that justified it. The design obligation is that this explanation is *reachable* from where the action is shown — a gang decision should surface its triggering rule without the player reconstructing it from raw log lines.

**The player can always take over (A15).** No screen may imply the automation owns the game. Control is reversible at any moment, and the UI must not corrupt or fight manual play. Anything that looks like a lock is a design bug.

**Dangerous actions are visibly dangerous.** Spending past a cap, stopping a module mid-cycle, overwriting a game file — these require explicit confirmation that names the consequence and the threshold involved. Everything else should not nag.

**Local only, and it must look like it (U9).** No account, no sign-in, no telemetry, no outbound requests. A local-first tool that *looks* like a hosted SaaS erodes the trust it just earned.

## Language And Feedback

- **Plain, specific, verifiable.** "Gang: 4 members climbing, 12.4% territory, target 30% — aggressiveness: balanced" beats "Gang is running great!"
- **Name the threshold.** Any status implies the number it is compared against (C3, C1).
- **Numbers carry units and direction.** RAM in GB, money in the game's notation, deltas with sign and timeframe.
- **Failures state the cause and the fix.** "Lost game connection at 14:02 — reconnecting. Suite paused; no actions will be taken until the link returns."
- **No false confidence.** If the bridge cannot see the game, the UI says so and refuses to display stale numbers as current.

## Visual System (U10, aim)

Cyberpunk, restrained. Aim tier — committed but deferrable.

- **Dark by default.** It sits beside a dark game.
- **Themeable.** Colors defined once as tokens so themes are a swap, not a rewrite.
- **One and two monitor widths** must both be usable. Layout reflows rather than horizontally scrolling.
- **Color encodes state, not decoration.** Healthy/degraded/failed are consistent everywhere and never the sole carrier of meaning — pair with a label or icon for accessibility.
- **Density over whitespace.** This is an operations surface; the player wants more information per screen than a marketing page would.

## Accessibility

Not specified in the spec beyond usability, but the non-negotiable minimums for an operations surface:

- Status colors always paired with text or icons.
- Log console and tables navigable by keyboard.
- Charts have a readable tabular or textual equivalent, since a chart alone is not screen-reader accessible.
- Focus order follows visual order; alerts are announced, not merely colored.

## Design Components

`design-components/` holds accepted component examples with realistic sample data, mapped to the real implementation once it exists.

**Status: intentionally empty at authoring time.** No UI code exists to extract patterns from, and inventing "accepted" components before any exist would encode guesses as doctrine. The visuals phase (`phases/03-visuals.md`) should produce the first prototypes, and the first accepted ones get recorded here with a pointer to the source that implements them.

Required before panels are built: player stat block, server list row, script row, system dashboard header, chart card, log line, alert banner, config field, empty state, connection-degraded state.
