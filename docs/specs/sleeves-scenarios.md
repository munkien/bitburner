# Scenarios: Sleeves (A8)

Conventions:
- All money is in game dollars.
- The balanced preset applies unless stated otherwise.
- Evaluations are 60 s apart on the fake clock.
- TaskKeys follow spec § 6.3.
- Phase order (user decisions, 2026-11-28): recovery (shock > 0) → sync (to `sync.target`, default 50) → faction (rep target) > Bladeburner > crime.
- Sleeves listed "ready" have shock 0 and sync ≥ 50.

## Scenarios (Success)

1. **Fresh BN10: sleeves recover, then sync.** BN10, SF10 = 0, one sleeve at shock 100 and sync 1 in RECOVERY (the game default), home RAM enough for main plus the worker.
   - Tick 1: `main.ts` writes `status.sleeves.state = "launched"` and execs `sleeves/worker.ts` once.
   - First worker evaluation: the sleeve is first sight and `live = RECOVERY = desired`, so it is adopted with zero writes. Status shows `phase: "recovery"` and reason `shock 100 > 0`.
   - When the fake's shock reaches 0, the game idles the sleeve. The next evaluation reclaims it (not manual) and writes exactly one task: `SYNCHRO` (reason `sync 1 < 50`). No gym, crime or faction write happens before sync reaches 50.
   - The game does not stop SYNCHRO at 50 (it idles only at 100). The first evaluation with sync ≥ 50 writes `CLASS:Powerhouse Gym:dex`, and that write is what ends SYNCHRO: at stats 1, Shoplift success is 0.041 < 0.5, and dex has weight 1 and level 1 < 100.
   - Once dex + agi ≥ 25 (so Shoplift success ≥ 0.5), it writes `CRIME:Shoplift`.
2. **Rep-target faction.**
   - Setup: the planner is in its rep phase for `NiteSec`, so the decision's `workForFaction` is NiteSec and `playerFaction = "NiteSec"`. Config priority also leaves `CyberSec` (a member) below its next aug's rep requirement, and `Sector-12` (member) has met all goals. There are 3 ready sleeves.
   - `status.coordination.repFactions` = `[NiteSec, CyberSec]` (planner order).
   - Defaults (`maxSleeves 1`, `maxSleevesOnPlayerFaction 1`): the sleeve with the highest faction score joins the player with `FACTION:NiteSec:<best offered type>`. CyberSec gets no sleeve (no slot left), and the other two sleeves do crime by best $/s.
   - With `maxSleeves: 2`: one sleeve on NiteSec and one on CyberSec, never two on NiteSec.
   - With `maxSleevesOnPlayerFaction: 0`: NiteSec is skipped, and the sleeve goes to `FACTION:CyberSec:<best offered type>`.
   - When NiteSec reaches its goal and the plan moves to `afford X at P` (`savingFor` set, no `workForFaction`, `playerFaction = null`), `repFactions = [CyberSec]`, and the faction sleeve moves to CyberSec (the NiteSec write is replaced by the CyberSec one). Purchases pause (`sleeves: hold: paused: saving for X at P`), but the faction assignment stays.
   - When CyberSec reaches its goal, `repFactions` loses it. The faction sleeve falls through to Bladeburner or crime at the next evaluation.
3. **Covenant: memory floor, then sleeves, then memory (one Covenant buy per evaluation).**
   - 3a. BN10, Covenant member, 0 Covenant sleeves bought, 2 ready sleeves at memory 10 (= floor), money $1.2e14, `savingFor = null`, reserve $10m, share 10% → cap ≈ $1.2e13. Purchasable augs: sleeve 0 `{A:$5e8}, {B:$2e9}`; sleeve 1 `{A:$5e8}`.
     - One evaluation buys A (s0), A (s1) and B (s0): cheapest first, ties to the lower sleeve index.
     - It then buys **one new sleeve** ($1e13; spent ≈ $1.0003e13 ≤ cap).
     - It buys **no memory**: the Covenant buy for this evaluation is used, and above-floor memory waits while sleeves are purchasable.
     - The new sleeve appears at index 2 in RECOVERY at memory 1 and is adopted next evaluation.
   - 3b. Next evaluation (same money, new sleeve owned at memory 1 < floor 10): the Covenant buy is memory +1 for sleeve 2 ($1e12), **not** the next sleeve ($1e14). This repeats each evaluation until sleeve 2 reaches memory 10.
   - 3c. 5 Covenant sleeves bought (`getSleeveCost()` = Infinity), sleeves at memory 10 and 30, money $1.5e13 (cap ≈ $1.5e12). It buys memory +1 for the memory-10 sleeve (≈ $1.195e12), and nothing more this evaluation (one Covenant buy).
   - 3d. Strict: a sleeve at memory 3 and money $5e12 (cap ≈ $5e11). The floor step (≈ $1.04e12) does not fit, so **no** Covenant buy happens this evaluation.
   - In both cases every buy logs `spent=…/cap=… reserve=1e7`, and money never drops below $10m.
4. **Player takes a sleeve.** At t=0 the suite set ready sleeve 2 to `CRIME:Shoplift`.
   - At t=5 min the player sets it to `CRIME:Mug`. The next evaluation logs `sleeve=2 manual until t+35min`, and the status shows `phase:"manual"`, `manualRemainingSec ≈ 1800`.
   - At t=15 min the player switches it to `FACTION:Sector-12:hacking`, and the window restarts (until t+45min).
   - From t=15 to t=45 min, sleeve 2 gets zero writes and zero aug buys, and its faction counts as occupied for the other sleeves.
   - At t=45 min the suite writes the table task and logs `reclaimed`.
5. **Bladeburner support.** The player is in Bladeburner. There are 4 ready sleeves, `repFactions = []`, and contract counts `{Tracking: 30, Bounty Hunter: 4, Retirement: 50}`.
   - Two sleeves are chosen: the lowest best-crime $/s, ties by index. One gets `INFILTRATE` (min count 4 < 10) and one gets `BLADEBURNER:General:Field Analysis`. The other two do crime.
   - At counts min 15: unchanged (hysteresis). At min 25: the infiltrator switches to Field Analysis.
   - A fifth sleeve at sync 30 gets `SYNCHRO`, not Bladeburner.
6. **No sleeves.** BN1, SF10 = 0. Over 20 ticks the fake records zero `sleeve.*` calls and no worker exec. `status.sleeves = {state:"unavailable", reason:"no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)"}`, and one `sleeves: unavailable` line is printed.
7. **Aug install mid-run.** Sleeves are in crime or faction work when `lastAugReset` changes. Every sleeve goes to RECOVERY at shock 100, with sync reset to `max(memory, 1)`.
   - Next evaluation: no manual windows, all records cleared, and every sleeve adopted in RECOVERY with zero writes.
   - After recovery, each sleeve synchronizes again before any ranked phase.
8. **Per-BitNode override.**
   - Config: `bitnodeOverrides: {"8": {"phases": {"crime": {"karmaGoal": -54000}}, "maxSpendShare": 2}}`, in BN8 with karma 0, with ready sleeves.
   - Crime runs under the karma objective (Homicide for strong sleeves). Sleeve karma counts at sync% (≥ 50% here).
   - `maxSpendShare` stays 0.10, with warning `sleeves.bitnodeOverrides.8.maxSpendShare: 2 out of bounds 0–1; base value kept` shown once in `status.configWarnings`.
   - Nothing throws.


## Anti-Scenarios (Failure)

1. **Reserve or cap breach.** Any sequence of aug, memory, sleeve and travel spends, plus gym reservations, in one evaluation that leaves money below `sleeves.reserve` or exceeds the cap. This includes the case where hacknet in `main.ts` spends between the worker's observe and its buy (live re-check required).
2. **Buying while saving.** Any sleeve purchase, travel or gym while `savingFor !== null` or coordination is stale or missing. That starves the augmentation the plan is saving for.
3. **Aug at shock > 0 or Covenant outside BN10.** Calling `purchaseSleeveAug` for a shocked sleeve (trusting the unfiltered list), or `purchaseSleeve`/`upgradeMemory` outside BN10. Both are refusals or throws in the game.
4. **Fighting the player.** Rewriting a hand-set sleeve inside its window. Not restarting the window when the player changes it again. Flagging a game-forced idle (recovery done, synchro done, contract exhausted, travel) or the prestige switch to RECOVERY as manual.
5. **Throwing faction conflict.** Calling `setToFactionWork` for a faction another sleeve (including a manual one) works, for the gang faction, or for a non-member faction. Taking a faction before the sleeve leaving it has been rewritten in the same evaluation.
6. **Write churn.** More than one task write per sleeve per evaluation. Rewriting an unchanged task. Gym/crime or infiltrate/field flapping every evaluation (no hysteresis).
7. **Main RAM bloat.** `main.ts` importing any module that references `ns.sleeve`, `ns.bladeburner` or `ns.gang`. That adds 64+ GB and breaks fresh-save install (A1).
8. **Silent no-access calls.** Any `ns.sleeve.*` call without SF10/BN10, including "just checking" with `getNumSleeves` in a try/catch inside `main.ts`.
9. **Permissive fake.** A fake that never throws on faction conflicts or BN10-only calls, never idles on travel, or filters the aug list by shock, which would hide the real failure paths.
10. **Tautological ranking test.** Expected crimes produced by calling the module's own `crime.ts`, or expected `repFactions` produced by calling `buildCoordination`'s own helpers.
11. **Skipping sync.** Any faction, Bladeburner, gym or crime write to a sleeve whose sync is below `sync.target` while `sync.enabled` is true.
12. **Wrong Covenant order.** Any of:
    - more than one Covenant buy per evaluation;
    - a `purchaseSleeve` while an owned sleeve is below `memoryFloor` and its upgrade is affordable;
    - an `upgradeMemory` for a sleeve at or above the floor while `getSleeveCost()` is finite and `buySleeves` is true;
    - a memory upgrade at or above `memoryCap`;
    - substituting another Covenant buy after the chosen one did not fit.
14. **Refusing a free buy.** A $0 aug, memory step or sleeve that passes the non-money gates is skipped because money is below `sleeves.reserve`, a pause is active, or a guard requires `cost > 0`. The reverse failure is a negative, NaN or Infinity cost reaching the game.
13. **Faction over-assignment.** Any of:
    - more than `maxSleevesOnPlayerFaction` sleeves on `playerFaction` (any sleeve when it is 0);
    - a second sleeve on any other faction;
    - any sleeve on the gang faction;
    - more than `maxSleeves` faction sleeves in total;
    - using `savingFor`'s seller instead of the rep queue.

## Acceptance test shapes (`tests/acceptance/sleeves.test.ts`, red until the final job)

The stubs are written: `tests/acceptance/sleeves.test.ts` (38 tests, red) and the placeholder `packages/suite/src/simulation/runSleevesScenario.ts`, both added on 2026-11-28 at `6e88a68`.

The driver types in that placeholder are now the authoritative contract: `SleevesScenarioOptions` and `SleevesScenarioResult`, plus the interim `TaskKey`, `SleevesStatus` and `SleevesConfigOverlay`, which S1 moves into `sleeves/types.ts`. Additions over the first draft below:
- **Options:** `worldChanges[]`, keyed by evaluation index (changes contract counts, `repFactions`, `savingFor` or `playerFaction` mid-run); `mainTicks` (`viaMain`, main ticks without the worker).
- **Result:** `statusByEvaluation[]`; an `evaluation` index on every write and purchase; `what` on purchases.

Timing convention: evaluation `i` runs at t = i × 60 s. A player action or reset at `atSec` is applied before the first evaluation with t ≥ atSec.

First draft of the driver contract (superseded by the placeholder file):
Driver contract, built in the worker-runtime/integration jobs:

```ts
interface SleevesScenarioOptions {
  bitNode: number;                         // 1..15
  sourceFile10?: number;                   // default 0
  covenantMember?: boolean;
  money: number;
  sleeves: {
    shock: number; sync?: number; memory?: number; city?: string;
    skills?: Partial<Record<"hacking"|"strength"|"defense"|"dexterity"|"agility"|"charisma"|"intelligence", number>>;
    mults?: Partial<Record<"crime_success"|"crime_money"|"faction_rep", number>>;
    task?: string;                         // initial TaskKey on the fake
    purchasableAugs?: { name: string; cost: number }[];
  }[];
  factions?: { name: string; member: boolean; offers: ("hacking"|"field"|"security")[] }[];
  savingFor?: { name: string; price: number } | null;   // spending pause; via the real planner when `viaMain`, injected into status.json otherwise
  repFactions?: { faction: string; targetRep: number; currentRep: number; augmentation: string | null }[]; // same: real planner path when `viaMain`, injected otherwise
  covenantSleevesBought?: number;          // 0..5 (drives getSleeveCost)
  playerFaction?: string | null;
  inBladeburner?: boolean;
  contractCounts?: Record<"Tracking"|"Bounty Hunter"|"Retirement", number>;
  gangFaction?: string | null;
  karma?: number;
  config?: DeepPartial<Config["sleeves"]>;
  evaluations: number;                     // worker evaluations (60 s apart on the fake clock)
  playerActions?: { atSec: number; sleeve: number; task: string }[]; // mutate.setSleeveTask at that time
  resetAtSec?: number;                     // mutate.setResetInfo with prestige
  processModel?: boolean;                  // fake advances shock/crime/gym per simulated second
  homeFreeRam?: number;                    // with viaMain
  viaMain?: boolean;                       // also drive runOrchestrator ticks (launch + coordination)
}
interface SleevesScenarioResult {
  writes: { atSec: number; sleeve: number; call: string; args: unknown[]; result: unknown }[];
  purchases: { atSec: number; kind: "aug"|"memory"|"sleeve"|"travel"; sleeve: number | null; cost: number; balanceAfter: number }[];
  moneyTrace: number[];                    // after every write/purchase and at each evaluation end
  sleeveCalls: number;                     // all ns.sleeve.* calls on the fake
  factionWorkThrows: number;
  execCalls: { script: string; host: string; threads: number }[];
  printLogs: string[];                     // print channel only
  sleevesFile: { state: unknown; status: SleevesStatus } | undefined; // parsed /data/sleeves.json after the last evaluation
  statusFile: { sleeves?: { state: string; reason: string }; coordination?: unknown } | undefined; // parsed /data/status.json
  tasksByEvaluation: string[][];           // live TaskKey per sleeve after each evaluation
}
```

Tests (as written in the stub file). Each scenario has its own `describe` block. Scenario 2 has four `it`s (defaults; `maxSleeves 2`; `maxSleevesOnPlayerFaction 0`; saving then fall-through), Scenario 3 has four (3a–3d), A1 is `it.each` over 20 fixed seeds, and the rest have one each. The original bullet list follows; where it disagrees, the stub file wins (for example, A7 additionally asserts `main.ts` bundles `sleeves/launch.ts`):

- **S1:** Scenario 1 with `processModel`, starting shock 1 and sync 40. Asserts `tasksByEvaluation` passes through RECOVERY → SYNCHRO → `CLASS:Powerhouse Gym:dex` → `CRIME:Shoplift`, no ranked task while sync < 50, zero manual phases, and at most 1 write per sleeve per evaluation.
- **S2:** Scenario 2 with `viaMain`. Asserts:
  - `status.coordination.repFactions` order matches the order derived in the test from fixture priority and catalogue;
  - with defaults, `FACTION:NiteSec:*` for exactly one sleeve and none on CyberSec;
  - with `maxSleeves: 2`, one sleeve each on NiteSec and CyberSec;
  - with `maxSleevesOnPlayerFaction: 0`, only CyberSec;
  - the pause line while `savingFor` is set, with the faction kept;
  - fall-through after CyberSec's goal is met.
- **S3:** Scenarios 3a and 3b. Asserts the exact purchase order and kinds:
  - 3a: aug, aug, aug, sleeve, and zero memory;
  - 3b: one memory step (sleeve 2), no sleeve;
  - 3c: one memory step;
  - 3d: zero Covenant calls.

  Also asserts `min(moneyTrace) ≥ 1e7` and total spend ≤ cap.
- **S4:** Scenario 4. Asserts manual windows, the restart, zero writes to sleeve 2 inside the window, `status.sleeves[2].manualUntil`, and the reclaim write at t=45 min.
- **S5:** Scenario 5. Asserts the BB assignment, hysteresis at 15, and the switch at 25.
- **S6:** Scenario 6 with `viaMain`. Asserts `sleeveCalls === 0`, `execCalls` contains no sleeves worker, and the status state and reason.
- **S7:** Scenario 7. Asserts zero manual phases after the reset and zero writes in that evaluation.
- **S8:** Scenario 8. Asserts the karma objective and the warning text, and that nothing throws.
- **A1:** a fuzz pass over anti-scenarios 1–3 and 12 (fixed seeds) asserts `min(moneyTrace) ≥ reserve`, zero forbidden purchases, one Covenant buy at most, and the floor → sleeve → memory order.
- **A14:** a ready sleeve with a purchasable $0 aug, money below `sleeves.reserve` and `savingFor` set: the aug is bought, and a positive-cost aug in the same evaluation is not.
- **A11:** for a shock-0 sleeve at sync 30 with a rep faction, Bladeburner and a good crime all available, the only write is `SYNCHRO`.
- **A5:** a vacate-and-take in one evaluation asserts `factionWorkThrows === 0` and the write order.
- **A7:** the bundled `main.js` contains no sleeve, bladeburner or gang namespace reference.
