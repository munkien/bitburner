# Project Overview

## Purpose

A local-first automation and control system for **Bitburner v3** (3.0.x). It plays the game automatically from a fresh save through every BitNode, and gives the player an external React control room to watch, steer and intervene.

The project exists because the game is deep enough that manual play across twelve BitNodes is a multi-hundred-hour grind with large stretches of low-information waiting. The system's job is to remove the grind without removing the decisions: the player sets thresholds and intent, the automation executes, and the UI keeps the player informed and in control at all times.

## Personas

**The operator (primary).** A Bitburner player who wants the game completed rather than played-by-hand. Comfortable editing a config file. Runs the game on desktop (Steam or Electron). Leaves the game running for long stretches, wants to check in from a browser tab, and wants to take manual control for a tricky moment without losing the automation's state.

**The reader (secondary).** A player or developer who finds the public repo (K6) and wants to know what it actually does before trusting it with a long save. Served by the honest API-coverage matrix, the install guide, and the MIT license.

## Product Surfaces

| Surface | Where it runs | Requirement section |
|---|---|---|
| Automation suite | Inside the game, as scripts on the home server | A |
| Bridge | Local Node service, WebSocket server | B |
| React UI | Browser, localhost only | U |
| Config | One declarative file, read by suite and UI | C |

## Success Metrics

The spec's gates are the metrics; these are how they roll up.

- **Coverage.** Every NS-API and Remote API entry is marked used or not-applicable (G3). This is the primary anti-overclaim metric.
- **Completion.** All twelve BitNodes marked complete in the campaign ledger (K7). Not "one node maxed."
- **Autonomy.** A fresh save installs and runs the suite with no manual step (A1), and the suite reaches BN1 completion headless (G1).
- **Invisibility.** Suite overhead under 2% of engine time on a mid-range box (K5, aim).
- **Trust.** No file deletion, no unapproved spending, no save writes, no traffic leaving the machine (C2, C5, U9).

## Current Status

See [`STATUS.md`](../STATUS.md) for the verified live snapshot and
[`docs/ROADMAP.md`](./ROADMAP.md) for next steps. The root [`README.md`](../README.md)
carries the repository map, quick start, gates and the generated API-coverage
feature matrix (`docs/API_COVERAGE.md`). In short: the headless Mock-NS modules
for the hacking economy, progression, BN1 completion chain, Hacknet, contracts,
stocks, sleeves, gang, corporation core and Bladeburner are implemented and
tested; the bridge transport/mirror/restart path and campaign core are built;
the official `README`/MIT license/API-coverage matrix are in place. Still open:
live BN1 validation, corporation expansion, campaign depth beyond the BN1-15
profiles and matching, runtime control, bridge polling/snapshots/local API and
the real React UI. The campaign profile table lives in
[`docs/campaign.md`](./campaign.md).

## Scope Boundary

In scope: the three surfaces above, the twelve BitNode campaign, and the endgame systems named in G5 (hacking, gang, crime, Bladeburner, sleeves, augmentations, corporation, stock market).

Out of scope, per `product.md` § Non-Goals: hosted services, accounts/login, save-file writes, game-file deletion, and spending past configured caps without explicit opt-in.
