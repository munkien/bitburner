# BitNode Campaign Profiles

The campaign module transcribes the v3.0.1 `BitNodeMultipliers` for every
valid BitNode (`1-15`, `src/BitNode/Constants.ts:1`) so the suite can identify
the active BitNode from `getBitNodeMultipliers()` and select a strategy.

- **Source:** `bitburner-official/bitburner-src` tag `v3.0.1`.
- **Names:** `src/BitNode/BitNode.tsx:448-557`.
- **Multipliers:** `src/BitNode/BitNode.tsx:570-1121` (cases 2-15; BN1 uses the
  default table in `src/BitNode/BitNodeMultipliers.ts`).
- **BN12 Source-File levels:** `src/BitNode/BitNode.tsx:940-994` scales by
  `1.02^level` for levels 1-4 with the Daedalus requirement capped at 40.
- **Pinned regression fixture:** `tests/fixtures/campaign-profiles.json`
  records all fifteen profiles; BN1-12 entries are unchanged from the
  pre-BN13 baseline.
- **Default order:** the configured campaign sequence defaults to BN1-12, while
  the schema accepts any non-empty unique subset of BN1-15.

## Profile table

| BitNode | v3.0.1 name | Focus | Recommended suite modules |
| --- | --- | --- | --- |
| 1 | Source Genesis | `hacking` | `hacking`, `contracts`, `hacknet` |
| 2 | Rise of the Underworld | `gang` | `gang`, `hacking`, `contracts` |
| 3 | Corporatocracy | `corporation` | `corporation`, `hacking`, `contracts` |
| 4 | The Singularity | `progression` | `hacking`, `contracts`, `hacknet`, `stocks` |
| 5 | Artificial Intelligence | `progression` | `hacking`, `contracts`, `stocks` |
| 6 | Bladeburners | `bladeburner` | `bladeburner`, `hacking`, `contracts` |
| 7 | Bladeburners 2079 | `bladeburner` | `bladeburner`, `hacking`, `contracts` |
| 8 | Ghost of Wall Street | `stocks` | `stocks`, `hacking`, `contracts` |
| 9 | Hacktocracy | `hacknet` | `hacknet`, `hacking`, `contracts` |
| 10 | Digital Carbon | `sleeves` | `sleeves`, `hacking`, `contracts` |
| 11 | The Big Crash | `hacking` | `hacking`, `contracts`, `stocks` |
| 12 | The Recursion | `progression` | `hacking`, `contracts`, `hacknet`, `stocks`, `sleeves`, `gang`, `corporation`, `bladeburner` |
| 13 | They're lunatics | `stanek` | `hacking`, `contracts`, `hacknet` |
| 14 | IPvGO Subnet Takeover | `go` | `stocks`, `hacking`, `contracts` |
| 15 | The Secrets of the Dark Net | `darknet` | `hacking`, `contracts`, `hacknet` |

BN13-15 focuses name their v3.0.1 BitNode themes (Stanek's Gift, IPvGO and the
darknet). Those theme-specific mechanics do not have suite modules yet, so
`recommendedModules` lists only implemented modules and the existing default
campaign order is not changed. Per-BitNode module overrides and the related
automation remain tracked separately.

## BN13-15 multiplier notes

- **BN13 — They're lunatics** (`BitNode.tsx:996-1043`): heavy penalties to
  hacking experience (`HackExpGain` 0.1), faction/corporation/gang output and
  `CorporationValuation` 0.001, with `WorldDaemonDifficulty` 3.
- **BN14 — IPvGO Subnet Takeover** (`BitNode.tsx:1044-1087`): crime success
  rate 0.4, hacking level 0.4, `WorldDaemonDifficulty` 5; stock trading has no
  BitNode multiplier penalty.
- **BN15 — The Secrets of the Dark Net** (`BitNode.tsx:1089-1121`): easier
  Daedalus invite (`DaedalusAugsRequirement` 20), augmentations cost 3x, and
  `WorldDaemonDifficulty` 2.
