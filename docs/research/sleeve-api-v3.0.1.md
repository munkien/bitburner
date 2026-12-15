# Research: Sleeve API and mechanics, Bitburner v3.0.1

Confidence: `[scanned-not-verified]`. Read from the pinned source at `/home/munkien/.local/share/bitburner-src-3.0.1` (`package.json` `"version": "3.0.1"`). Paths below are relative to that tree's `src/`. Nothing here was run in a live game.

## 1. Access and availability

| Check | Rule | Source |
|---|---|---|
| Sleeve API (every `ns.sleeve.*` except the two Covenant buys) | Throws unless `canAccessBitNodeFeature(10)`, i.e. `bitNodeN === 10 \|\| activeSourceFileLvl(10) > 0` | `NetscriptFunctions/Sleeve.ts:51-58`, `BitNode/BitNodeUtils.ts:17-19` |
| Active SF level | A BitNode option `sourceFileOverrides` beats the owned level | `PersonObjects/Player/PlayerObjectGeneralMethods.ts:615-620` |
| `purchaseSleeve`, `upgradeMemory` | **Throw** unless `Player.bitNodeN === 10` (`checkBitNodeRequirement`), even with SF10 | `NetscriptFunctions/Sleeve.ts:24-28, 304-322` |
| Sleeve index | Throws `Invalid sleeve number` for `n < 0 \|\| n >= sleeves.length` | `NetscriptFunctions/Sleeve.ts:60-66` |
| Number of sleeves | `min(3, sourceFileLvl(10) + (bitNodeN === 10 ? 1 : 0)) + sleevesFromCovenant`. Uses the *owned* level, not the active one. Max 3 + 5 = 8 | `PersonObjects/Sleeve/SleeveCovenantPurchases.tsx:58-73, 13` |
| Reading access without a sleeve call | `ns.getResetInfo()` gives `currentNode` and `ownedSF: Map<number, number>`. The map holds the **active** levels (overrides applied) and leaves out level 0. 1 GB | `ScriptEditor/NetscriptDefinitions.d.ts:86-107`, `Netscript/RamCostGenerator.ts:653` |

So the access predicate the suite uses is `resetInfo.currentNode === 10 || (resetInfo.ownedSF.get(10) ?? 0) > 0`. This is exactly `canAccessBitNodeFeature(10)`. Edge case: an override can set SF10 to 0 while you still own sleeves (the count uses the owned level). The API then refuses, so the suite reports `unavailable` and makes no calls. That matches the game.

## 2. RAM costs (all from `Netscript/RamCostGenerator.ts`)

| Call | GB | Line |
|---|---|---|
| every `ns.sleeve.*` function (22 of them) | **4** (`SleeveBase`) | `:51, :396-419` |
| `ns.getResetInfo` | 1 | `:653` |
| `ns.getPlayer` | 0.5 (`SingularityFn1 / 4`) | `:55, :650` |
| `ns.bladeburner.inBladeburner` | 0 | `:335` |
| `ns.bladeburner.getActionCountRemaining` | 4 | `:61, :352` |
| `ns.gang.inGang` | 0 | `:273` |
| `ns.gang.getGangInformation` | 2 | `:59, :276` |
| `ns.getBitNodeMultipliers` (not used; needs SF5/BN5) | 4 | `:607` |
| `ns.singularity.getCurrentWork` (not used) | 0.5 × SF4 multiplier (×16 at SF4.1) | `:220` |

The game counts RAM once per function name. A script that uses the 16 sleeve functions in spec § 3 pays 64 GB for sleeve calls alone. **That rules out placing them in `main.ts`.** See the codebase note § 7 and spec § 4.4.

## 3. Function surface (signatures from `ScriptEditor/NetscriptDefinitions.d.ts:5723-6015`)

| Function | Returns | Behaviour notes | Impl line |
|---|---|---|---|
| `getNumSleeves()` | number | access check only | `Sleeve.ts:69-72` |
| `getSleeve(i)` | `SleevePerson` = Person + `shock, sync, memory, storedCycles` (+ `hp, skills, exp, mults, city`) | structured clones | `Sleeve.ts:193-213`, d.ts `:73-82` |
| `getTask(i)` | `SleeveTask \| null` | `null` when idle; otherwise `currentWork.APICopy()` | `Sleeve.ts:184-192` |
| `setToIdle(i)` | void | `stopWork()` | `Sleeve.ts:73-78` |
| `setToShockRecovery(i)` | boolean (always true) | | `Sleeve.ts:79-84`, `PersonObjects/Sleeve/Sleeve.ts:277-280` |
| `setToSynchronize(i)` | boolean (always true) | | `Sleeve.ts:85-90`, `Sleeve.ts(person):282-285` |
| `setToCommitCrime(i, crimeType)` | boolean | throws on a non-enum crime name (`nsGetMember`). No city or stat check | `Sleeve.ts:91-99`, `Sleeve.ts(person):192-195` |
| `setToFactionWork(i, faction, workType)` | boolean | **throws** if not a member, if another sleeve already works that faction, or if it is the player's gang faction. Returns **false** if the faction does not offer that work type | `Sleeve.ts:141-174`, `Sleeve.ts(person):418-442` |
| `setToGymWorkout(i, gymName, stat)` | boolean | false if the sleeve is not in the gym's city or the name is not a gym. `stat` is a `GymType` value: `"str"\|"def"\|"dex"\|"agi"` | `Sleeve.ts:175-183`, `Sleeve.ts(person):445-485`, `Work/Enums.ts:17-22` |
| `travel(i, city)` | boolean | costs `TravelCost` $200k from the player. **Stops the sleeve's current work** (the sleeve goes idle). False if the player cannot afford it | `Sleeve.ts:108-118`, `Sleeve.ts(person):542-548`, `PersonObjects/Person.ts:243-252`, `Constants.ts:28` |
| `setToCompanyWork`, `setToUniversityCourse` | boolean | not used (spec § 11) | `Sleeve.ts:100-140` |
| `setToBladeburnerAction(i, action, contract?)` | boolean | false if the player is not in Bladeburner. "Take on contracts" throws if another sleeve already runs that contract, and is false if the contract is unavailable | `Sleeve.ts:271-303`, `Sleeve.ts(person):487-540` |
| `getSleevePurchasableAugs(i)` | `AugmentPair[] = {name, cost}` with `cost = aug.baseCost` | **does not check shock** | `Sleeve.ts:225-241`, d.ts `:433-438` |
| `purchaseSleeveAug(i, aug)` | boolean | false (logged) if shock > 0, unaffordable, already owned, not purchasable, or the BN option `disableSleeveExpAndAugmentation` is set. Throws on an invalid aug name | `Sleeve.ts:242-258`, `Sleeve.ts(person):348-400` |
| `getSleeveCost()` | number | `10^n × 10e12` for `n = sleevesFromCovenant`; Infinity at `n ≥ 5` | `Sleeve.ts:323-326`, `SleeveCovenantPurchases.tsx:13-27` |
| `purchaseSleeve()` | `Result` `{success, message?}` | BN10 only (else throws). Fails if not a Covenant member, at max, or unaffordable | `Sleeve.ts:304-311`, `SleeveCovenantPurchases.tsx:29-56, 75-84` |
| `getMemoryUpgradeCost(i, n)` | number | `1e12 × Σ_{k=0}^{n-1} 1.02^(memory-1+k)`; Infinity if `memory + n > 100` | `Sleeve.ts:327-333`, `Sleeve.ts(person):198-213` |
| `upgradeMemory(i, n)` | `Result` | BN10 only (else throws). Requires Covenant membership. `memory + n ≤ 100` | `Sleeve.ts:312-322`, `SleeveCovenantPurchases.tsx:86-123` |
| `getSleeveAugmentations`, `getSleeveAugmentationPrice`, `getSleeveAugmentationRepReq` | | not used | `Sleeve.ts:214-224, 259-270` |

Enum string values the suite must send verbatim:
- Crimes: `"Shoplift","Rob Store","Mug","Larceny","Deal Drugs","Bond Forgery","Traffick Arms","Homicide","Grand Theft Auto","Kidnap","Assassination","Heist"` (`Crime/Enums.ts:1-14`)
- Faction work: `"hacking" | "field" | "security"` (already used as `WorkType` in `packages/suite/src/orchestrator/types.ts:22`)
- Gyms: `"Crush Fitness Gym"`, `"Snap Fitness Gym"` (Aevum), `"Iron Gym"`, `"Powerhouse Gym"` (Sector-12), `"Millenium Fitness Gym"` (Volhaven) (`Locations/Enums.ts:6,13,32,36,54`)
- Cities: `"Aevum","Chongqing","Sector-12","New Tokyo","Ishima","Volhaven"` (`Locations/Enums.ts:70-77`)
- Bladeburner sleeve actions: `"Training","Field Analysis","Recruitment","Diplomacy","Hyperbolic Regeneration Chamber","Infiltrate Synthoids","Support main sleeve","Take on contracts"`. "Incite Violence" is excluded (`Bladeburner/Enums.ts:8-21`, d.ts `:3426-3428`)
- Bladeburner contracts: `"Tracking","Bounty Hunter","Retirement"`; action type `"Contracts"` (`Bladeburner/Enums.ts:1-6, 23-27`)

## 4. Tasks and how `getTask` reports them

`SleeveWorkType` values: `COMPANY, FACTION, CRIME, CLASS, RECOVERY, SYNCHRO, BLADEBURNER, INFILTRATE, SUPPORT` (`PersonObjects/Sleeve/Work/Work.ts:41-51`). `getTask` shapes (d.ts `:1103-1174`, impl `APICopy` in each Work file):

| type | identifying fields | APICopy line |
|---|---|---|
| `RECOVERY` | — | `SleeveRecoveryWork.ts:20-25` |
| `SYNCHRO` | — | `SleeveSynchroWork.ts:21-26` |
| `CRIME` | `crimeType` (+ `cyclesWorked, cyclesNeeded, tasksCompleted`) | `SleeveCrimeWork.ts:56-65` |
| `FACTION` | `factionName, factionWorkType` | `SleeveFactionWork.ts:54-61` |
| `CLASS` | `classType` (a GymType or UniversityClassType value), `location` | `SleeveClassWork.ts:44-51` |
| `COMPANY` | `companyName` | `SleeveCompanyWork.ts:50-56` |
| `BLADEBURNER` | `actionType` (`"General"`/`"Contracts"`), `actionName` | `SleeveBladeburnerWork.ts:63-73` |
| `INFILTRATE` | — | `SleeveInfiltrateWork.ts:30-37` |
| `SUPPORT` | — | `SleeveSupportWork.ts:22-27` |

Progress fields (`cyclesWorked`, `tasksCompleted`, `nextCompletion`) change every second. **Task identity must ignore them.**

### 4.1 Game-forced task changes (needed for manual detection)

Every change the game makes on its own during play ends in **idle (`getTask` → `null`)**:

| Trigger | Effect | Source |
|---|---|---|
| Recovery reaches shock 0 | `stopWork()` → null | `SleeveRecoveryWork.ts:13-17` |
| Synchronize reaches sync 100 | `stopWork()` → null | `SleeveSynchroWork.ts:14-18` |
| Bladeburner contract count < 1 | `stopWork()` → null | `SleeveBladeburnerWork.ts:44-53` |
| Player leaves Bladeburner (BB or Infiltrate work) | `stopWork()` → null | `SleeveBladeburnerWork.ts:42`, `SleeveInfiltrateWork.ts:21` |
| Faction becomes the player's gang faction | `stopWork()` → null | `SleeveFactionWork.ts:46` |
| Company job lost | `stopWork()` → null | `SleeveCompanyWork.ts:42-43` |
| `travel` succeeds | `stopWork()` → null | `Sleeve.ts(person):542-548` |

There are three exceptions, and none of them is manual play:
- **Augmentation install / BitNode prestige:** `prestige()` resets augs, exp, city (Sector-12), shock = 100 and sync = max(memory, 1), and sets the task to **RECOVERY** (`Sleeve.ts(person):228-256`). Detect this through `getResetInfo().lastAugReset` / `lastNodeReset` changing.
- **New sleeve** (Covenant purchase or SF10 change): the constructor sets **RECOVERY** (`Sleeve.ts(person):80-83`) at a new index (`SleeveCovenantPurchases.tsx:72`).
- **Save load of a corrupt task**: invalid crime → Shoplift (`SleeveCrimeWork.ts:75-77`); invalid class → Computer Science (`SleeveClassWork.ts:60-66`). This is negligible, and is documented as a residual risk.

A player who sets a sleeve to idle by hand cannot be told apart from a game-forced stop.

## 5. Shock, sync, memory

- Shock starts at 100 (`Sleeve.ts(person):68`). It falls by `0.0001 × intBonus(int, 0.75)` per cycle while **any** task runs (`Sleeve.ts(person):263-275`). Recovery adds a further `0.0002 × intBonus` per cycle (`SleeveRecoveryWork.ts:13-16`). `intBonus(i, w) = 1 + w·i^0.8/600` (`PersonObjects/formulas/intelligence.ts:1-3`). 5 cycles per second (`Constants.ts:19`, `MilliPerCycle: 200`). At int 0, recovery from 100 to 0 takes 100 / (0.0003 × 5) ≈ 66,667 s ≈ **18.5 h**. Doing other work instead takes ≈ 55.6 h.
- Shock scales sleeve **exp and reputation** by `(100 − shock)/100` (`Sleeve.ts(person):173-175`; `SleeveFactionWork.ts:31-37`; `SleeveClassWork.ts:31-33`). It does **not** scale crime money: `scaleWorkStats(..., shockBonus, false)` leaves money unscaled (`SleeveCrimeWork.ts:29-31`, `Work/WorkStats.ts:49-50`).
- Sync starts at 1 (`Sleeve.ts(person):78`) and after prestige at `max(memory, 1)` (`:253`). Synchronize raises it by `intBonus(playerInt, 0.5) × 0.0002` per cycle up to 100 (`SleeveSynchroWork.ts:13-19`). Sync scales the exp shared to the player and other sleeves (`Work/Work.ts:17-25`) and **the karma from sleeve crimes** (`Player.karma -= crime.karma * sleeve.syncBonus()`, `SleeveCrimeWork.ts:46`). It does not scale money.
- Memory (1–100) sets the starting sync after a reset. It can only be raised through the Covenant (`SleeveCovenantPurchases.tsx:86-123`).

## 6. Crimes (`Crime/Crimes.ts`, constructor `(workName, tooltip, type, time ms, money, difficulty, karma, params)`)

| Crime | lines | time (s) | money | difficulty | karma | kills | success weights |
|---|---|---|---|---|---|---|---|
| Shoplift | 6-21 | 2 | 15e3 | 1/20 | 0.1 | 0 | dex 1, agi 1 |
| Rob Store | 23-42 | 60 | 400e3 | 1/5 | 0.5 | 0 | hack 0.5, dex 2, agi 1 |
| Mug | 44-63 | 4 | 36e3 | 1/5 | 0.25 | 0 | str 1.5, def 0.5, dex 1.5, agi 0.5 |
| Larceny | 65-84 | 90 | 800e3 | 1/3 | 1.5 | 0 | hack 0.5, dex 1, agi 1 |
| Deal Drugs | 86-94 | 10 | 120e3 | 1 | 0.5 | 0 | cha 3, dex 2, agi 1 |
| Bond Forgery | 96-114 | 300 | 4.5e6 | 1/2 | 0.1 | 0 | hack 0.05, dex 1.25 |
| Traffick Arms | 116-137 | 40 | 600e3 | 2 | 1 | 0 | cha 1, str 1, def 1, dex 1, agi 1 |
| Homicide | 139-160 | 3 | 45e3 | 1 | 3 | 1 | str 2, def 2, dex 0.5, agi 0.5 |
| Grand Theft Auto | 162-185 | 80 | 1.6e6 | 8 | 5 | 0 | hack 1, str 1, dex 4, agi 2, cha 2 |
| Kidnap | 187-209 | 120 | 3.6e6 | 5 | 6 | 0 | cha 1, str 1, dex 1, agi 1 |
| Assassination | 211-233 | 300 | 12e6 | 8 | 10 | 1 | str 1, dex 2, agi 1 |
| Heist | 235-260 | 600 | 120e6 | 18 | 15 | 0 | hack, str, def, dex, agi, cha all 1 |

**Success** (`Crime.ts:120-136`):
`chance = (Σ w_k·skill_k + 0.025·int) / 975 / difficulty × mults.crime_success × BN.CrimeSuccessRate × (1 + int^0.8/600)`, capped at 1. The constants are `IntelligenceCrimeWeight 0.025` and `MaxSkillLevel 975` (`Constants.ts:16, 50`).

**Money per success** = `crime.money × mults.crime_money × BN.CrimeMoney` (`Work/Formulas.ts:58-79`, `multWorkStats(..., person.mults.crime_money * currentNodeMults.CrimeMoney)`). It is not shock-scaled. A failure pays 0 money and 25% of the exp (`SleeveCrimeWork.ts:44-49`).

**Time:** `cyclesNeeded = time / 200` (`SleeveCrimeWork.ts:33-35`), which at the normal 5 cycles/s is `time` in ms.

**Karma per success** = `crime.karma × sync/100` (`SleeveCrimeWork.ts:46`).

BitNode multipliers: `CrimeSuccessRate` defaults to 1 (`BitNode/BitNodeMultipliers.ts:58`). It is overridden only in BN14 (0.4, `BitNode/BitNode.tsx:1056`). `CrimeMoney` is 0 in BN8 (`BitNode.tsx:775`) and positive everywhere else (`:585-1055`). Valid BitNodes are 1–15 (`BitNode/Constants.ts:1`). Because `CrimeMoney` multiplies every crime equally, money ranking does not depend on it, except in BN8, where every crime pays $0.

Worked example. A fresh sleeve (all stats 1, int 0) has these success chances: Shoplift 0.041 ($307/s expected), Mug 0.020 ($185/s), Rob Store 0.018 ($120/s), Homicide 0.0051 ($77/s), Heist 0.00034 ($68/s). The best $/s is **Shoplift**. Getting Shoplift to 0.5 needs `dex + agi ≥ 24.4`.

Gang karma requirement: `GangKarmaRequirement: -54000` (`Gang/data/Constants.ts:27`; checked at `PersonObjects/Player/PlayerObjectGangMethods.ts:22`).

## 7. Faction work rules

- Membership required (throws), one sleeve per faction (throws), never the gang faction (throws). See `NetscriptFunctions/Sleeve.ts:148-171`.
- Offered work types are checked through `faction.getInfo().offer{Field,Hacking,Security}Work`, and the call returns **false** when the type is not offered (`Sleeve.ts(person):418-432`). The Sleeve API has no call that lists offered types. `ns.singularity.getFactionWorkTypes` (d.ts `:2415`) needs SF4.
- **The game has no rule that stops a sleeve working the same faction as the player.** The player-faction exclusion is a user preference (interview), not a game rule. `isSleeveFactionWork` is referenced only in Sleeve NS, sleeve UI, infiltration and gang code (grep 2026-11-28).
- Rep per cycle (`PersonObjects/formulas/reputation.ts:16-52`). Each formula is multiplied by `mults.faction_rep × favorMult × intBonus(int, 1)` and then by `shockBonus` (`SleeveFactionWork.ts:35-37`):
  - hacking: `(hack + int/3) / 975` (× share bonus)
  - security: `0.9 × (str+def+dex+agi + (hack+int)×share) / 975 / 4.5`
  - field: `0.9 × (str+def+dex+agi+cha + (hack+int)×share) / 975 / 5.5`
  - The darknet charisma bonus applies only with SF15 ≥ 3, so it is ignored here.
- The faction-work process stops the work if the faction becomes the gang faction (`SleeveFactionWork.ts:46`).

## 8. Gym and travel

- Gym training (`Work/ClassWork.tsx:53-71`) earns 1 exp/s of the trained stat at expMult 1 and costs $120/s at costMult 1. Per cycle the formula is `calculateClassEarnings`, `exp × expMult / 5` and `money = −120 × costMult × discount / 5` (`Work/Formulas.ts:100-121`). The discount is 0.9 if the gym's server is backdoored. The exp is shock-scaled for sleeves (`SleeveClassWork.ts:31-33`).
- Gyms (`Locations/data/LocationsMetadata.ts`): Crush Fitness (Aevum) cost 3 / exp 2 (`:36-41`); Snap Fitness (Aevum) 10 / 5 (`:105-108`); Iron Gym (Sector-12) 1 / 1 (`:294-297`); **Powerhouse Gym (Sector-12) 20 / 10** (`:324-327`), which costs $2,400/s for 10 exp/s; Millenium Fitness (Volhaven) 7 / 4 (`:376-379`).
- Sleeves start, and return after every prestige, in **Sector-12** (`Sleeve.ts(person):248`). The Powerhouse Gym therefore never needs travel by default.
- Sleeve crimes and faction work have **no city requirement** (`Sleeve.ts(person):192-195, 418-442`). Travel only matters for gyms and universities.

## 9. Bladeburner sleeve actions

- Sleeves need only `Player.bladeburner` to be set (`NetscriptFunctions/Sleeve.ts:276-279`). They do not need Bladeburner API access.
- Joining Bladeburner needs BN6 or BN7 or SF6/SF7 (`PersonObjects/Player/PlayerObjectBladeburnerMethods.ts:6-8`). The same predicate grants API access (`NetscriptFunctions/Bladeburner.ts:34-42`). So a player in Bladeburner can read `getActionCountRemaining("Contracts", name)` in practice; the one exception is a later SF override. `inBladeburner()` is 0 GB and makes no access check (`Bladeburner.ts:74`).
- **Field Analysis:** a General action that runs through `completeAction(sleeve, …)` (`SleeveBladeburnerWork.ts:41-61`). It is the default sleeve BB action (`:28-31`).
- **Infiltrate Synthoids:** one completion per 60 s (`SleeveInfiltrateWork.ts:7, 20-28`). Each completion adds `n^-0.5 / 2` to the count of **every** contract and operation, where `n` = number of infiltrating sleeves (`Bladeburner/Bladeburner.ts:1253-1265`). Total for `n` sleeves is `√n / 2` per minute, so returns diminish: 1 sleeve adds 0.5/min and 2 sleeves add 0.707/min.
- Natural count growth is `seconds × growth / 480` with growth uniform in 0.5–7.5 (`Bladeburner.ts:1386-1393`, `Bladeburner/data/Constants.ts:39`, `Bladeburner/data/Contracts.ts:40,74,107`). That averages ≈ 0.5 per minute per contract.
- **Support main sleeve** raises the player's team size while active (`SleeveSupportWork.ts:10-20`, `Bladeburner.ts:747-753`). Take on contracts: one sleeve per contract (throws otherwise). These belong to A11.

## 10. Sleeve augmentations

- `findPurchasableAugs` (`Sleeve.ts(person):90-171`) offers non-special augs that touch a sleeve-valid multiplier (hack/combat/cha stats and exp, company/faction rep, crime money/success, work money). The offering factions must be ones the player belongs to (not Bladeburners or Netburners) with **player rep > aug rep cost**. With a gang, every gang-faction aug is included. ZOE is included if the player is in Church of the Machine God.
- Purchase preconditions (`:348-400`): BN option not disabled, **shock == 0**, `canAfford(baseCost)`, not owned, purchasable. Cost is `baseCost`, with no price multiplier (`:397`).
- **Buying an aug resets the sleeve's exp to 0** and recomputes skills (`installAugmentation`, `:215-225`). A bought aug can therefore lower a sleeve's crime success until it retrains.

## 11. Covenant

- `MaxSleevesFromCovenant = 5`, `BaseCostPerSleeve = 10e12`, cost `10^n × 10e12` (`SleeveCovenantPurchases.tsx:13-27`).
- Requires BN10 and membership of `"The Covenant"` (`:29-56, :86-104`; `Faction/Enums.ts:4`).
- Memory: +n costs `1e12 × Σ 1.02^(m−1+k)` (`Sleeve.ts(person):198-213`). A single +1 step costs at most `1e12 × 1.02^98 ≈ 6.96e12`, which is always below the first new sleeve ($10e12). A strict rule of memory before new sleeve therefore buys every sleeve to the memory target first.
- A new sleeve gets index `sleeves.length` and starts in RECOVERY with shock 100 (`:72`, `Sleeve.ts(person):80-83`).

## 12. Gang

- `ns.gang.inGang()` is 0 GB and makes no access check (`NetscriptFunctions/Gang.ts:53-55`). `getGangInformation().faction` is 2 GB and throws only when there is no gang (`:20-23, :86-89`).

## 13. What this means for the spec

1. Run sleeves in a separate worker. `main.ts` cannot absorb 64+ GB.
2. Detect access with `getResetInfo` (1 GB) inside `main.ts` before launching the worker. Without access, `main.ts` makes zero sleeve calls.
3. Gate the Covenant on `currentNode === 10` and Covenant membership. Otherwise the calls **throw**.
4. Gate aug purchases on shock 0 yourself; the list call does not filter by shock.
5. Treat a null task as never manual. Use the reset markers to absorb the prestige switch to RECOVERY.
6. Resolve faction conflicts from observed live tasks before calling `setToFactionWork`. Learn rejected work types (false return) per faction. There is no API to list offered types without SF4.
7. Use travel only for gyms. Travel idles the sleeve, so the gym assignment follows on the next evaluation.
8. Crime ranking needs only per-sleeve stats and mults (from `getSleeve`) plus a per-BN success multiplier table (1, except BN14 0.4) and a BN8 zero-money flag.
