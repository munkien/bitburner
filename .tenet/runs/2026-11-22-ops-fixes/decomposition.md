# Decomposition: Ops fixes

Run: `.tenet/runs/2026-11-22-ops-fixes/`
Delivery: `autonomous` · Model tier: `frontier` · Quick mode
Readiness: passed (`eval_parallel_safe: false` — bridge watcher timing/ports)

## DAG

```
O1 bridge mirror watcher ──┐
                           ├── O3 verification (report-only)
O2 stocks decision reason ─┘
```

Two independent dev jobs, one final report-only verification.

## Jobs

### O1 — `bridge-watch` (dev, depends_on: none)

Wire the existing `createMirror` (prepare → diff → push → restart request →
250 ms watcher) into the bridge CLI through a testable exported `runBridge`.
Honor `--server`; connect push also writes one restart request; failure writes
none; no `deleteFile`. Tests with the fake game client + temp mirror, 2 s bound,
a CLI smoke for `--mirror`.

**Acceptance.** Focused bridge tests green; restart payload exact; watcher
stoppable; server-only behaviour unchanged without `--mirror`.

### O2 — `stocks-reason` (dev, depends_on: none)

`StocksStatus.reason` populated from `StockDecision.reason`; loop-local
persistence across status ticks; one `stocks: decision access=… actions=…
reason=…` line per stock evaluation; thrown evaluation → synthesized failure
decision + line, tick survives.

**Acceptance.** Flat fixture → non-empty reason + one line; rally → entry reason;
throw → failure line; no per-1 s spam; no strategy/config changes.

### O3 — `ops-verify` (integration_test, depends_on: ["O1", "O2"], `report_only: true`)

Runs every gate, the focused bridge/stocks checks, a push dry-run, and the scope
checks; reports verbatim; files a blocking finding instead of editing.

## Interface Contracts

| Boundary | Contract |
|---|---|
| O1 → bridge | `runBridge({ mirrorDir, watchDir, prepare, server, log })`; connect and watch pushes each write exactly one `/data/restart.request.json`. |
| O2 → loop | `StockDecision.reason` is persisted in loop-local state and written to `Status.stocks.reason`; the decision line is emitted once per stock update. |
| O3 → all | The spec's success criteria and the two scenario sets are the oracle; O3 never edits. |

## Notes

- `phases/03-visuals.md` skipped: no UI surface.
- Quick mode skips Critic Tailoring; the existing global critics
  (`stocks-risk`, `market-fidelity`) and built-ins run on every eval.
