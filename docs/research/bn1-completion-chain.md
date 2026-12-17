# Research: what "BN1 complete" actually requires

Confidence: `[scanned-not-verified]` — read from the v3.0.1 documentation and faction tables.

## Sources

- `src/Documentation/doc/en/advanced/bitnodes.md` @ v3.0.1
- `src/Documentation/doc/en/advanced/faction_list.md` @ v3.0.1
- `src/Documentation/doc/en/advanced/sourcefiles.md` (BN1 Source-File semantics)

## The chain

Destroying a BitNode requires **all** of the following, in order:

1. **Join Daedalus.** Requirements: 30 installed augmentations, $100b, and hacking level 2500 (or all combat stats 1500).
2. **Get The Red Pill.** Offered by Daedalus; costs no money but requires Daedalus faction reputation.
3. **Install The Red Pill.** Installing augmentations resets money, stats (except via Source-Files), scripts and TOR/port programs; home RAM upgrades, Source-Files and Intelligence persist (`Prestige.ts` keeps `maxRam`; only a BitNode reset restores the default home RAM). The Red Pill also links `w0r1d_d43m0n` into the network.
4. **Reach hacking level 3000** ("sometimes more") and **hack `w0r1d_d43m0n`** — a server that must be found and hacked manually in the UI in the normal game once The Red Pill has revealed it.
5. The BitNode is destroyed; the Source-File is granted and the run's ledger records it.

## Why this matters for milestone 1

The milestone was scoped as "hacking economy + augmentation routing". This research shows that is exactly right and *sufficient*, because:

- 30 augmentations is not an optimisation — it is a **gate** on Daedalus. Aug routing is therefore load-bearing.
- $100b is a money target, reachable by batched hacking.
- Faction reputation for the Red Pill requires sustained faction work, which needs a rep loop.
- Hacking level 3000 requires either a long grind or augmentation multipliers; the planner must model both.

## Consequences for the spec

- The suite needs a **faction/augmentation state machine**, not just a shopping list: invite detection → rep grind → purchase → install (with the reset) → re-climb.
- The install step invalidates almost all in-memory state. Combined with the module-cache finding (`F2` in the doctrine review), the suite must re-derive from the game after every install, and the ledger must be written **before** installing (it survives; RAM does not).
- `w0r1d_d43m0n` must be reachable via `scan` from a rooted server; the suite needs a path-to-target routine rather than a hardcoded hostname guess.
- The watchdog must tolerate the post-install dip: the suite's income collapses to near zero and its previous "stall" heuristics must not declare failure during the rebuild.

## Limitations

- The exact Daedalus reputation threshold for The Red Pill is not stated in the docs page; the implementation must read it from the game (`ns.singularity.getFactionRep` / augmentation price API) rather than hardcode a number.
- "Hacking level 3000, sometimes more" is version- and BitNode-dependent; treat 3000 as a floor.
