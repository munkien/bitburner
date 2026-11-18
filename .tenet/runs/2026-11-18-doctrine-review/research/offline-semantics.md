# Research: "Offline Elevated Scripts" in v3.0.1

Confidence: `[scanned-not-verified]` — terminology check against the shipped docs only.

## Why this was researched

`architecture.md` § Known Unknowns item 3 lists "Offline Elevated Scripts semantics (A16, aim)".
The interview scoped only two unknowns for research, but A16's wording had to be checked because
the term does not appear anywhere else in the doctrine corpus.

## Source

- `src/Documentation/doc/en/programming/offlineandbonustime.md` @ v3.0.1
- `src/Documentation/doc/en/changelog.md` @ v3.0.1
- `src/Documentation/doc/en/index.md` @ v3.0.1 (full doc index)

## Findings

1. **No feature named "Offline Elevated Scripts" exists in the v3.0.1 documentation.** The doc
   index lists one page on the subject: "How Scripts Work Offline / Offline scripts and bonus
   time". The terms used are **offline production** and **bonus time**.
2. The documented model is: scripts do **not** run while offline; they resume from the top of the
   script when the game reloads. Money and hacking exp accrue from the *average online production
   since the last augmentation*; `grow`/`weaken` effects are replayed at a reduced rate based on
   observed call rates.
3. There is no player-facing toggle called "offline elevated scripts". The closest real setting is
   the bonus-time rate, which is mechanic-specific and not global.

## Consequence for the doctrine

A16 ("Works with Offline Elevated Scripts without double-spending or missed cycles") names a
mechanism that, on the evidence available, does not exist under that name in v3.0.1. Either:

- A16 is a **stale requirement** carried from a different game version or a mis-transcription, and
  should be rewritten against "offline production + bonus time"; or
- it refers to a setting this research could not find, in which case the requirement needs a
  citation before it can be built.

This is recorded as a review finding of class *stale* (or *unbuildable-as-scoped* if it must stay
as written), not as a research success. The remaining offline math (average-production replay,
restart-from-top) is real and does gate any suite that assumes in-flight state survives a reload —
that part of A16 stands.

## Recommended approach

- Do not design the offline gate against a non-existent toggle. Re-scope A16 to "the suite does not
  double-count offline production and re-derives state on reload", with the doc's own formula as
  the reference.
- Treat "scripts restart from the top on reload" as a harness Iron Law: no suite invariant may
  depend on surviving a reload in memory.
