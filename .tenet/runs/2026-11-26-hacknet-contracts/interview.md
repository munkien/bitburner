# Interview: Hacknet + Coding Contracts (A4, A5)

Date: 2026-11-26
Mode: Standard
Rounds: 2

## Mode Selection

- Prompt shown: "My recommendation is coding contracts plus Hacknet as one Standard-mode run. Both are self-contained, use APIs the project already knows, and can be tested headless with the existing fake game API (fakeNs)."
- User response: "Yes thanks"
- Selected mode: standard
- Selection basis: explicit_user_choice

## Clarity Score

- Goal: 0.9 (weight 0.4)
- Constraints: 0.7 (weight 0.3)
- Success criteria: 0.9 (weight 0.3)
- **Total: 0.84 / 0.8 required** — passed (job `ac6f251a`; round 1 scored 0.74, job `026b9ccb`)
- Residual gaps (non-blocking, to be closed in spec): toolchain/CI gates, orchestrator registration + config migration, per-cycle work bounds, exact aug-saving signal, multi-contract ordering/skip persistence, hash threshold edge, config-validation test for unknown hash names.

## Round 1

Context: brownfield. BN1 suite, stocks (A9), bridge and config schema exist. No Hacknet or contract code exists in `packages/suite/src` or `packages/config-schema/src` (grep 2026-11-26). Requirement rows: A4 ("Buys and upgrades Hacknet to configured targets, keeping a money reserve. | gate: mock-ns test — reserve never breached") and A5 ("Solves every coding contract type that appears on owned or targetable servers. | gate: solver test over the full current contract-type table").

### Questions Asked

1. How should Hacknet decide what to buy?

   > Payback-time rule: buy the cheapest node/level/RAM/core upgrade whose payback is under a configured number of hours, never dipping below the reserve.

2. Should this run also handle Hacknet Servers and hashes (BN9 / SF9 only), or plain Hacknet Nodes only?

   > Include servers + hashes: also buy Hacknet Servers and spend hashes when the API is available.

3. Coding contracts: how cautious should the solver be?

   > Only solve known types: implement solvers for every current v3.0.1 contract type, each tested against fixtures; an unknown type is logged and skipped, never guessed.

4. How should Hacknet compete with hacking batches and augmentation buying for money?

   > Capped income share: Hacknet may spend at most a configured share of money above the reserve per cycle, and pauses while the aug phase is saving for a purchase.

5. When hashes are available, what should they be spent on?

   > Config-ordered list: default "Sell for Money"; config can list other hash upgrades in priority order with caps.

### Decisions Made

- Scope: requirement rows A4 and A5, plus Hacknet Server / hash handling.
- Hacknet purchase rule: candidate actions = buy node, upgrade level, RAM, cores (and cache for servers). Pick the cheapest action whose payback time (cost / production gain) is under `hacknet.maxPaybackHours`. Stop when no candidate qualifies.
- Money guard: never spend below the configured reserve (A4 gate, C2). Per cycle, spend at most `hacknet.maxSpendShare` of money above the reserve. Pause Hacknet spending while the progression phase is saving for an augmentation purchase.
- Hacknet Servers: when the save has Hacknet Servers (BN9 / SF9), use the same payback rule (production in hashes valued via the configured hash use) and spend hashes per a config-ordered list `hacknet.hashSpend[]` (each entry: upgrade name, optional target, optional max level/count). Default list: `["Sell for Money"]`. Where servers are unavailable, hash logic is a clean no-op.
- Contracts: scan every rooted/owned server for `.cct` files each cycle; solve only types with an implemented, fixture-tested solver; unknown types logged with the type name and skipped; never submit a guess. Cover every contract type in v3.0.1.
- All thresholds live in the config schema with defaults in each preset (C1, C4); every purchase and every contract attempt logs the rule and threshold (C3).
- Testing: headless through the existing fake NS (`packages/suite/src/testing/fakeNs.ts`), which must throw on unmocked calls; the fake must model real v3.0.1 API names (lesson from the stocks run about invented API names).
- Model tier: frontier.

### Remaining Ambiguities

- Exact v3.0.1 contract-type list and Hacknet/hash API names must be confirmed against the v3.0.1 source during research (not guessed).
- Whether a contract reward choice exists in v3.0.1 (rewards are game-assigned in prior versions) — research item.

## Round 2

Triggered by clarity gate result 0.74 (job `026b9ccb`). API gaps were closed by reading the pinned v3.0.1 source; see `research/hacknet-and-contracts-api-v3.md`. Remaining value gaps were asked.

### Questions Asked

1. The global reserve `spending.reserve` is $1t, which would block Hacknet for the whole early game. Which reserve should Hacknet respect?

   > Own Hacknet reserve: new `hacknet.reserve`, default $10m balanced, $100m conservative, $1m aggressive. The global reserve stays for other spending.

2. Proposed preset defaults: balanced max payback 4 h, spend share 25%, sell hashes before 90% of capacity; conservative 2 h / 10%; aggressive 8 h / 50%. OK?

   > Use these.

### Decisions Made (resolving clarity gaps)

**Config defaults (C1, C4)** — new `hacknet` and `contracts` sections:

| Key | conservative | balanced | aggressive |
|---|---|---|---|
| `hacknet.enabled` | true | true | true |
| `hacknet.reserve` | $100m | $10m | $1m |
| `hacknet.maxPaybackHours` | 2 | 4 | 8 |
| `hacknet.maxSpendShare` | 0.10 | 0.25 | 0.50 |
| `hacknet.hashSellThreshold` | 0.9 | 0.9 | 0.9 |
| `hacknet.hashSpend` | `[{ upgrade: "Sell for Money" }]` | same | same |
| `contracts.enabled` | true | true | true |
| `contracts.minTriesRemaining` | 1 | 1 | 1 |

`contracts.minTriesRemaining`: never attempt when tries remaining is below this (default 1, so a solver can always try on a live contract; with a correct solver one try suffices).

**Contract facts (from source):**
- The v3.0.1 type table is the 30 names in `CodingContractName` (listed in the research note). The game's own generators/solvers in `CodingContract/contracts/*.ts` are the fixture oracle: the gate generates N seeded instances per type and checks our answer equals the reference answer.
- Scan scope = every server reachable by `scan` (contracts do not need root; `attempt` works on any server). This matches A5 "owned or targetable"; the Round 1 wording "rooted/owned" is superseded.
- No reward choice exists in v3.0.1: rewards are game-assigned. The module logs the reward string returned by `attempt`.
- Answer-format errors throw without consuming a try; a thrown `attempt` is caught, logged with type + host + filename, and the contract is marked skip-for-this-session (no retry loop). A `""` result (wrong answer) is logged as a solver defect at error level and the contract is skipped thereafter — never re-attempted with the same solver output.
- Contracts run as a separate worker script (`attempt` costs 10 GB), launched by the orchestrator when free RAM allows; if RAM is short the cycle is skipped and logged.

**Hacknet facts and rules (from source):**
- Candidates per cycle: purchase node (if `numNodes < maxNumNodes`), and for each node level/RAM/core upgrade (+cache for servers). An upgrade whose cost is `Infinity` (at max: node 200/64/16, server 300/8192/128/15) is excluded.
- Gain per candidate is computed from `getNodeStats().production` and the formula term ratios (no Formulas.exe needed). For servers, hash gain is converted at the Sell-for-Money rate ($250k per hash) for the payback test. A new node's gain = production of a level-1 fresh node from the same formula.
- Payback = cost / gain-per-second, in hours. Eligible if ≤ `maxPaybackHours`. Selection: cheapest eligible candidate; tie → lowest payback; tie → lowest node index.
- Per cycle, buy repeatedly while: eligible candidate exists, money − cost ≥ `hacknet.reserve`, and cumulative cycle spend ≤ `maxSpendShare × (money at cycle start − reserve)`.
- Pause: if the progression phase is saving for an augmentation purchase, Hacknet buys nothing that cycle and logs "paused: aug saving".
- Purchase returns `false`/`-1`: log at warn with candidate and cost, stop buying for this cycle (money changed under us); next cycle re-evaluates.
- Hashes: each cycle, if `numHashes ≥ hashSellThreshold × hashCapacity`, sell for money down below the threshold first. Then walk `hashSpend[]` in order: each entry `{ upgrade, target?, maxLevel? }`; buy while `hashCost(upgrade) ≤ numHashes` and `getHashUpgradeLevel < maxLevel` (if set); move to the next entry when the current is unaffordable or capped. Unknown upgrade names fail config validation. When `hasHacknetServers` is false (no hash API data), all hash logic is a no-op.
- Every buy/spend/skip/pause logs the rule and threshold (C3), on the `print` channel.

**Success metrics (gates):**
- A4: mock-ns property test over fuzzed money/node states — money after any cycle ≥ `hacknet.reserve`; cycle spend ≤ cap; every purchase had payback ≤ `maxPaybackHours`; at-max upgrades never chosen; pause honoured.
- Hash: test that hashes never exceed capacity across a simulated run with the overflow guard, and the ordered spend list is respected with caps.
- A5: solver test — for all 30 types, ≥ 50 seeded instances each from the game's generators, answers equal the reference solver's; unknown type → logged and skipped, `attempt` never called; wrong answer path never retried.
- Orchestrator integration test through `runOrchestrator` with the fake NS showing both modules act and log in one cycle.
- Performance: each module's per-cycle decision is pure and synchronous; contracts worker scans at most once per 60 s (`contracts.scanIntervalMs`, default 60000).

**Constraints:** no new runtime dependencies; no network calls; no file deletion (contracts are removed by the game, not us); no writes outside existing ledger/log paths; fake NS must use the exact v3.0.1 API names and throw on unmocked calls.

## Model Tier Decision

- Prompt shown: "Which model tier will execute the implementation jobs? frontier (fewer, larger, goal-oriented jobs) or local (more, smaller jobs with explicit criteria)."
- User response: frontier
- Selected model_tier: frontier
- Selection basis: explicit_user_choice

## Summary

Add two suite modules. **Hacknet** buys nodes and upgrades by a payback-hours rule, capped by a share of money above the reserve and paused while augmentations are being saved for; on BitNodes with Hacknet Servers it also buys server upgrades and spends hashes from a config-ordered list (default: sell for money). **Contracts** finds `.cct` files on every reachable server and solves every v3.0.1 contract type with fixture-tested solvers, skipping and logging unknown types rather than guessing. Acceptance: mock-ns tests prove the reserve and spend cap are never breached and that payback ordering holds; a solver test covers the full v3.0.1 contract-type table; unknown types are skipped with a log line; all thresholds come from config with preset defaults.
