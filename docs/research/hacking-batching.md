# Research: hacking batching and the BN1 economy

Confidence: `[scanned-not-verified]` — read from the v3.0.1 docs; the numbers are the game's documented behaviour, not measured here.

## Source

- `src/Documentation/doc/en/programming/hackingalgorithms.md` @ v3.0.1
- `src/Documentation/doc/en/basic/hacking.md` @ v3.0.1
- `src/Documentation/doc/en/advanced/bitnodes.md` @ v3.0.1

## Findings

1. **Four algorithms are documented**: early hacking template (EHT), proto-batcher, shotgun batcher, JIT batcher. HWGW (hack-weaken-grow-weaken) is the batch shape that does **not** need the `formulas` API.
2. **`formulas.exe` is not available in BN1** until the relevant Source-File / BitNode. The cheap analyzers are: `hackAnalyze`, `hackAnalyzeSecurity`, `getHackTime`, `growthAnalyze`, `growthAnalyzeSecurity`, `getServerSecurityLevel`, `getServerMoneyAvailable`, `getServerMaxMoney`.
3. **Timing precision** comes from the `additionalMsec` option on hack/grow/weaken, not `sleep`. `sleep`/`asleep` are RAM-free but not millisecond precise, so batches can finish out of order.
4. **Thread ratios** are derivable from the analyzers above; the docs state that hack/grow effects depend on security and money at *completion* time, so a batch must be ordered and timed so each effect lands in the right state.
5. **RAM cost is the binding constraint.** A controller keeps the analysis functions on one script and uses tiny workers (`await ns.hack(target)`), because RAM is charged per script and multiplied by threads.
6. **Recommended strategy for a from-scratch suite**: proto-batcher first (simple, sequential, correct), then shotgun once the controller is trusted. JIT is a later optimisation, not milestone-1 work.
7. **Target scoring**: maxMoney / minSecurity is the documented heuristic; a target whose hacking-level requirement is under half the player's level is usually worth attacking.

## Consequences for the spec

- Milestone 1 must implement the analyzers-based HWGW sizing, because `formulas` is unavailable in BN1.
- Workers must be separate tiny scripts (RAM), so the import closure and `exec`/`scp` path matter from the first job.
- `additionalMsec` support is required in the worker API from day one; retrofitting it changes every call site.

## Limitations

- No measured throughput numbers; the headless simulation is the only source of truth we will have until a real game run.
- The `hackAnalyze` / `growthAnalyze` return semantics (fractions vs percentages) are not restated here; the implementation must read the in-game definitions via `getDefinitionFile` or the type stubs rather than trusting this note.
