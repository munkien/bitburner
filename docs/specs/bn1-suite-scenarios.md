# Scenarios: BN1 Headless Suite

## Scenarios (Success)

1. **Fresh clone to green suite.** `git clone && npm install && npm test` on Node 22.22.3 exits 0 with the lockfile, no network beyond the registry, and no game running.
2a. **Fresh-save degradation is honest.** Starting from the fresh BN1 profile (hacking 1, $1000, home RAM 4 GB, **no Source-File 4**), the 4 GB economy-only worker progresses through the economy, reports the honest world-daemon state (`locate` until The Red Pill reveals the daemon, then `climb`/`root` and the manual final boundary) and never claims completion: no `worldDaemonDestroyed`, no `bitnodes["1"]` completion, no fake `ns.hack` destruction claim.
2b. **Simulated BN1 completion (SF4).** Starting from the SF4 profile (Source-File 4, so singularity is unlocked; hacking 1, $1000, 4 GB), the simulation drives the **production** controller and worker path through faction membership, augmentation purchases/installs (including the membership reset that follows a prestige install), Daedalus, the Red Pill, hacking ≥ the target floor, then `singularity.destroyW0r1dD43mN`. The fake records `backdoorInstalled`/BitNode-finished, and the ledger reads `bitnodes["1"].status === "complete"` with a non-null `completedAt`.
3. **Batch sizing respects RAM.** With a fixture home server of known free RAM, the controller launches HWGW batches whose total thread RAM is ≤ free RAM, and the thread ratio matches the analyzers' predicted hack/grow/weaken amounts within the configured tolerance.
4. **Cap never breached.** From a fuzzed starting balance, no purchase path drives money below the configured reserve; the property test records every attempted purchase and the resulting balance.
5. **Aug install is recoverable.** Mid-run, the suite buys and installs an augmentation; the ledger still lists the previous install, the process survives, and the next tick re-derives rather than reading stale in-memory state.
6. **Restart resumes.** The orchestrator is killed after two simulated days and restarted; the ledger is intact, no augmentation is purchased twice, and the run continues to the same phase progression.
7. **Config drives behaviour.** Changing `spending.homeRam.cap` in `config.json` changes the number of RAM upgrades in a fixed simulation, with no source edit.
8. **Watchdog recovers, then stops.** A simulated crash triggers one restart after the configured delay; exceeding `watchdog.maxCrashes` stops the run and writes a failure status instead of looping.
9. **Unmocked API is loud.** Adding a call to an API the harness does not implement fails the test with `UnmockedNsCall`, and never silently returns a falsy value.

## Anti-Scenarios (Failure)

1. **Cap bypass.** Any code path that spends without passing through the budget function, or that treats a cap as advisory, fails. A test that only checks the final balance but not the reserve invariant does not count as coverage.
2. **Silent zero.** A mock returning `0` for an unimplemented method, or a decision branch that defaults to "do nothing" on unknown state, fails.
3. **Module-level cache.** Any suite module holding mutable state at module scope fails the architecture check, even if tests pass.
4. **Deletion or save write.** Any `ns.rm`, any write outside `/data/*.json` on home, or any save-file mutation fails immediately.
5. **Double purchase.** Two install paths for the same augmentation without a ledger check, or a purchase retried after a failed install without reconciliation, fails.
6. **Tautological fixture.** A fixture written to match the implementation's assumptions (rather than a documented NS contract) fails review; server stats come from the BN1 fixture table, not from whatever the code happens to compute.
7. **Watchdog infinite loop.** Restarting without a crash budget, or swallowing the failure status, fails.
8. **Out-of-scope package.** Any non-README file added under `packages/ui` by a BN1 job fails eval with `scope_conflict`. `packages/bridge` is the milestone-2.5 bridge (moved up 2026-11-21, commit `6e45337`) and is allowed to exist; a BN1 job must not add to it, and its presence must not break any BN1 gate.
9. **Network or secret.** Any `fetch`/socket call, or a committed token/key, fails.
