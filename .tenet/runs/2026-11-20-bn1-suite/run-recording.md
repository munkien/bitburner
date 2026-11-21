# Run Recording and Extraction

Requirement from the operator, 2026-11-21: every real run must leave data behind that can be pulled out of the game, so improvements are based on observed behaviour rather than on the mock harness.

## Why this is a first-class requirement

- `.tenet/project/testing.md` says fixtures must be **recorded**, not invented. Today the only "real" data is the v3.0.1 server tables; there is no recorded run.
- C3 requires every automated action to log the rule and threshold that justified it. That is a log line; a run record is the dataset.
- The first in-game run is expected to diverge from the simulation. Without a record, every bug becomes a guessing game and the mock stays miscalibrated.

## What gets recorded (inside the game)

Written by the suite, on the game's home server, under `/data/runs/`:

**`/data/runs/current.ndjson`** — one JSON object per line, appended each tick and on every state change:

```json
{"t":0,"tick":0,"phase":"money","decision":"batch","target":"n00dles","rule":"score","threshold":{"minMoneyRatio":0.9},"action":"exec","outcome":"ok","money":1000,"hacking":1,"homeRam":8}
```

Required fields: `t` (game time ms from `Date.now()` inside the game), `tick`, `phase`, `decision`, `action`, `outcome`, and `money`/`hacking`/`homeRam` snapshots. Optional: `target`, `rule`, `threshold`, `error`.

**`/data/runs/<runId>.summary.json`** — written on phase change, on augmentation install, and at exit:

```json
{"runId":"...","startedAt":0,"endedAt":0,"bitnode":1,"phaseReached":"rep","augmentationsInstalled":["..."],"daedalusInvited":false,"peakIncomePerSec":0,"crashes":0,"ticks":0}
```

## Constraints that shape the design

- **C2 forbids deleting game files.** No ring-buffer deletion, no rotation by `ns.rm`. Retention is bounded *before* it is written: `logging.maxLines` (default 20000) caps `current.ndjson`; when the cap is hit the recorder stops appending and records a single `{"event":"record_cap_reached"}` line. The operator clears it by starting a new run, which writes to `<runId>.summary.json` and begins a fresh `current.ndjson` via a single write (an overwrite, not a delete).
- **No save writes, no network.** The record lives on home like any other text file.
- **Never block the loop.** A failed write is logged once and the suite continues; recording never gates a decision.

## Extraction paths

| Stage | How the data leaves the game |
|---|---|
| Now (milestone 1) | In-game file browser → download `/data/runs/current.ndjson` and `<runId>.summary.json`. Manual, but no bridge needed. |
| Milestone 2 | The bridge pulls `/data/runs/**` with `getFile` / `getAllFiles` on connect and after each install, writing to `runs/<runId>/` in the repo (read-only copy; C5 unaffected). |

`tools/ingest-run.mjs` (part of this work) takes an exported NDJSON path and produces:

- a human summary: ticks, phases reached, income curve, augs installed, crashes;
- a **divergence report** against a simulation run of the same fixture: first tick where money or phase differs, and the decision that preceded it.

That divergence report is the loop that makes the mock better: every real run either confirms the harness or gives a concrete case to encode as a fixture.

## What this is not

- Not the telemetry UI (U6) — that is a screen over the same data, milestone 3.
- Not `status.json` — that is a single-tick snapshot for live inspection; the run record is append-only history.
- Not a save-file archive — K8 snapshots are separate and, under milestone 2, pulled by the bridge.

## Follow-up

Registered as job **F5c** after F5: recorder in the orchestrator, summary writer, `tools/ingest-run.mjs`, and tests proving the cap stops rather than deletes, a failed write never blocks a tick, and ingest reproduces a divergence report from a synthetic run.
