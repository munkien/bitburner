# H5 — contracts runtime

- Added `contracts/{scan,state,run,launch,worker}.ts`. Also added `state.ts` (not listed in spec § 4.3) so that `/data/contracts.json` parsing, corrupt-file recovery and the write live in one place that tests can reach. `run.ts` stays a pure cycle over the port.
- `config/load.ts` gains `loadConfigFile(io)`, which the worker uses. `main.ts` keeps its inline read, so its tprint messages are unchanged.
- `act.ts` calls `ensureContractsWorker` once per tick after Hacknet. It skips the call on ticks with `installAugmentations` / `hackWorldDaemon`, because the game reset kills every script, and an existing call-order test pins that tick's calls exactly.
- Log levels are line prefixes: `WARN contracts: …` and `ERROR contracts: …`. Success and summary lines start with `contracts:`.
- The `failed` count covers wrong answers, format rejections and solver errors. `skippedUnknown` counts unknown types only. A file below `minTriesRemaining` is logged but not persisted, so lowering the floor re-enables it.
- RAM boundary: `tests/unit/contracts-ram-boundary.test.ts` bundles `main.ts` with the push options and finds no coding-contract reference. The only contracts module in main's graph is `contracts/launch.ts`.
- Harness RAM for the worker (24.1 GB, from the v3.0.1 per-function costs) is in `testing/data/numbers.json`. It has not been measured in-game.
