# F1 fixture values pinned to bitburner-src v3.0.1

type: journal
job_name: Mock-NS harness and fake Remote API
created: 2026-11-21

## Source

`packages/suite/src/testing/data/bn1.json` now records provenance in `source`:
`bitburner-official/bitburner-src` tag `v3.0.1`, files `src/Server/data/servers.ts`,
`src/Server/data/SpecialServers.ts`, `src/Server/Server.ts`,
`src/Server/ServerHelpers.ts`, and `src/Hacking.ts`.

Derivations used: `maxMoney = 25 * moneyAvailable`; `minSecurity = max(1, round(hackDifficulty/3))`;
`maxRam = 2^maxRamExponent`; `growth = serverGrowth`; `hackTime` = `calculateHackingTime`
in ms at hacking level 1 with security at its minimum.

## Unresolved (randomized per save / source-zero)

1. **CSEC required hacking level.** `servers.ts` declares `requiredHackingSkill { min: 51, max: 60 }`
   and `initForeignServers` samples one value per save. The fixture pins the representative
   sample **54**.
2. **Network topology.** `initForeignServers` builds a randomized layered network. The fixture
   pins one symmetric early-game sample: home linked to six layer-1 servers, plus
   `sigma-cosmetics <-> nectar-net` and `joesguns <-> CSEC`.
3. **CSEC money/growth.** `servers.ts` declares CSEC `moneyAvailable: 0` and `serverGrowth: 0`.
   `Server.ts` therefore computes `moneyMax = 25 * 0 = 0`, and `initForeignServers` skips the
   falsy 0 growth so the constructor default `serverGrowth = 1` applies. The fixture's
   `money: 0`, `maxMoney: 0`, `growth: 1` are source values, not placeholders.

## Values corrected

n00dles maxMoney 1,750,000 (was 1,100,000), money 70,000; foodnstuff 50,000,000 (was 2,000,000);
sigma-cosmetics 57,500,000 and growth 10 (was growth 3000); CSEC minSecurity 1 / growth 1;
hackTimes recomputed from the v3 formula.
