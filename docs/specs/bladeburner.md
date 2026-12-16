# Bladeburner depth (A11 follow-up)

This note records the city/chaos/population, HP/hospitalization, team-casualty
and random-event policy added for issue #8.

## Config

All fields live under `bladeburner` in `config.json` and the schema defaults;
the balanced preset lists the same values and the other presets inherit them.

| Key | Default | Meaning |
|---|---|---|
| `cityPolicy` | `"stay"` | `"stay"` keeps the current city while it passes the thresholds; `"highestPopulation"` and `"lowestChaos"` pick the best eligible city. |
| `minCityPopulation` | `500000000` | Minimum estimated city population for a city to be eligible. The default accepts any fresh city because v3.0.1 initializes `pop` in `1e9..1.5e9` and `popEst = pop * (0.5..1.5)`, i.e. estimates in `0.5e9..2.25e9`. |
| `maxCityChaos` | `100` | Maximum city chaos for a city to be eligible. |
| `minCityCommunities` | `1` | Minimum Synthoid communities for a city to be eligible. |
| `chaosReductionThreshold` | `50` | While current city chaos is above this, switch to `Diplomacy`. |
| `chaosReductionTarget` | `25` | Resume ranked work once current city chaos is at or below this (must not exceed the threshold). |
| `hpLowPercent` | `30` | Start `Hyperbolic Regeneration Chamber` below this HP percentage. |
| `hpHighPercent` | `70` | Resume ranked work once HP reaches this while recovering (must be at least `hpLowPercent`). |
| `hpSafetyPercent` | `10` | Ranked actions must leave at least this percentage of max HP after a worst-case failed action; lethal actions are never started. |

`maxCityChaos`, `chaosReductionThreshold` and `chaosReductionTarget` have no
config upper bound because city chaos in the game has no cap. The defaults
place `chaosReductionThreshold` below `maxCityChaos`: a city above 50 chaos
remains eligible under `"stay"`, so the strategy runs `Diplomacy` until chaos
reaches `chaosReductionTarget` instead of fleeing immediately. Set
`maxCityChaos` at or below `chaosReductionThreshold` to prefer switching to an
eligible city as soon as the current city exceeds the limit. When no city is
eligible, the strategy stays in the current city and still uses `Diplomacy`
chaos recovery.

## Strategy priority

1. Upgrade the configured skill when skill points allow it.
2. HP recovery: `Hyperbolic Regeneration Chamber` below `hpLowPercent`, kept
   until HP reaches `hpHighPercent`.
3. HP safety guard: when ranked actions are eligible, every one is unsafe,
   HP is below max HP and at least one ranked action would become safe at max
   HP, continue `Hyperbolic Regeneration Chamber` until an action becomes safe
   or HP reaches max (even when HP is at or above `hpHighPercent`). If no
   ranked action could be safe even at max HP, do not heal indefinitely;
   proceed with city/recovery checks and fall back to the configured recovery
   action when no safe action is available.
4. Switch city when the configured city policy/thresholds choose another
   eligible city (the city decision returns early so the next tick evaluates
   actions against the new city).
5. Stamina recovery: the existing `recoveryAction` hysteresis
   (`staminaLowPercent` / `staminaHighPercent`).
6. Chaos recovery: `Diplomacy` while current city chaos exceeds
   `chaosReductionThreshold`, kept until it falls to `chaosReductionTarget`.
7. Ranked contracts/operations/black-ops by the observed average estimated
   success chance (success formula still includes population and chaos
   factors), filtered by `minSuccessChance`, counters and the HP safety gate.

HP damage uses the game's failure formula:
`ceil(addOffset(hpLoss * difficultyMultiplier, 10))`, where
`difficultyMultiplier = difficulty ^ 0.28 + difficulty / 650`. The worst-case
guard is `ceil(hpLoss * difficultyMultiplier * 1.1)`. The observer reads HP from
`getPlayer().hp` and validates null/missing HP and non-finite city reads; the
status record includes `hp`, `hpMax` and `hpPercent`. `Number.isFinite` checks
fail observation cleanly instead of throwing.

## Fake world model

`packages/suite/src/testing/bladeburnerWorld.ts` models the fields needed by
the strategy and acceptance tests, with v3.0.1 rule tables and event constants
in `BLADEBURNER_CONSTANTS`:

- Player HP with `maxHp = floor(10 + defense / 10)` (recomputed and scaled when
  `combatSkills.defense` is mutated), Hyperbolic Regeneration Chamber healing
  (`+2` HP), failure damage, hospitalization (HP reset to max, money cost
  capped by `HospitalCostPerHp` and 10% of money, counter exposed in
  `inspect().bladeburner.hospitalizations`).
- Team casualties with the v3.0.1 bounds (`0` minimum for Operations, `1` for
  Black Ops; success up to `ceil(teamCount * 0.5)`, failure up to
  `floor(teamCount)`) and clamping assigned team counts when the team shrinks.
- City population/community/chaos changes from contracts, operations, Field
  Analysis and Diplomacy, plus the v3.0.1 random-event table and passive chaos
  reduction in `advanceBladeburner` (`mutate.triggerRandomEvent()` and
  `mutate.setBladeburnerWorld({ randomEventCounter })` expose it to tests).
  Field Analysis applies both `bladeburner_analysis` and the Datamancer
  `SuccessChanceEstimate` multiplier; population helpers use `Math.round`
  (`clampInteger`) and population-estimate percentage changes are only
  lower-clamped, matching `City.ts`. Migration consumes RNG in the game's
  `rand` then percentage order.
- The Bladeburner worker's static API references (`getCityEstimatedPopulation`,
  `getCityCommunities`, `getCityChaos`, `switchCity` at 4 GB each plus
  `getPlayer` at 0.5 GB) raise its v3.0.1 derived worker RAM to roughly 110 GB.
  Launch planning reads live `getScriptRam`; acceptance/launcher fixtures pin a
  test RAM value, so the live home-RAM requirement is higher than the fixture.

## Tests

- `tests/unit/bladeburner-strategy.test.ts`: city policies/thresholds, chaos
  hysteresis, HP recovery priority, HP-guard recovery past `hpHighPercent`,
  HP safety guard and ranking.
- `tests/unit/bladeburner-rules.test.ts`: pinned v3.0.1 difficulty/HP damage
  bounds (including level scaling), team casualty bounds, Diplomacy percentage
  and max HP formula.
- `tests/unit/bladeburner-fake-ns.test.ts`: HP/healing/hospitalization and
  defense-driven max HP, Diplomacy and passive chaos reduction, every
  random-event branch, Field Analysis multipliers, operation/black-op casualty
  bounds and team-count clamping.
- `tests/unit/bladeburner-observe.test.ts`: HP/city observation and clean
  failure values for throwing/null/non-finite reads.
- `tests/unit/c1-suite-threshold-literals.test.ts`: new Bladeburner threshold
  names are covered by the C1 literal scan.
- `packages/config-schema/tests/bladeburner-config.test.ts`: defaults, presets,
  bounds, relation rules and uncapped chaos thresholds.
- `tests/acceptance/bladeburner.test.ts`: HP-first recovery, city/stamina/chaos
  sequence, end-to-end observed HP guard, hospitalization continuation and
  success-chance ranking after random events without worker stalls.
