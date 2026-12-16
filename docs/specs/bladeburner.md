# Bladeburner depth (A11 follow-up)

This note records the city/chaos/population, HP/hospitalization, team-casualty
and random-event policy added for issue #8.

## Config

All fields live under `bladeburner` in `config.json`, the schema defaults and
the presets:

| Key | Default | Meaning |
|---|---|---|
| `cityPolicy` | `"stay"` | `"stay"` keeps the current city while it passes the thresholds; `"highestPopulation"` and `"lowestChaos"` pick the best eligible city. |
| `minCityPopulation` | `1000000000` | Minimum estimated city population for a city to be eligible. |
| `maxCityChaos` | `50` | Maximum city chaos for a city to be eligible. |
| `minCityCommunities` | `1` | Minimum Synthoid communities for a city to be eligible. |
| `chaosReductionThreshold` | `50` | While current city chaos is above this, switch to `Diplomacy`. |
| `chaosReductionTarget` | `25` | Resume ranked work once current city chaos is at or below this (must not exceed the threshold). |
| `hpLowPercent` | `30` | Start `Hyperbolic Regeneration Chamber` below this HP percentage. |
| `hpHighPercent` | `70` | Resume ranked work once HP reaches this while recovering (must be at least `hpLowPercent`). |
| `hpSafetyPercent` | `10` | Ranked actions must leave at least this percentage of max HP after a worst-case failed action; lethal actions are never started. |

## Strategy priority

1. Upgrade the configured skill when skill points allow it.
2. Switch city when the configured city policy/thresholds choose another
   eligible city (the city decision returns early so the next tick evaluates
   actions against the new city).
3. HP recovery: `Hyperbolic Regeneration Chamber` below `hpLowPercent`, kept
   until HP reaches `hpHighPercent`.
4. Stamina recovery: the existing `recoveryAction` hysteresis
   (`staminaLowPercent` / `staminaHighPercent`).
5. Chaos recovery: `Diplomacy` while current city chaos exceeds
   `chaosReductionThreshold`, kept until it falls to `chaosReductionTarget`.
6. Ranked contracts/operations/black-ops by the observed average estimated
   success chance (success formula still includes population and chaos
   factors), filtered by `minSuccessChance`, counters and the HP safety gate.
   If ranked actions exist but all are HP-blocked while HP is below
   `hpHighPercent`, recover with `Hyperbolic Regeneration Chamber`; if HP is
   already high, fall back to the configured recovery action.

HP damage uses the game's failure formula:
`ceil(addOffset(hpLoss * difficultyMultiplier, 10))`, where
`difficultyMultiplier = difficulty ^ 0.28 + difficulty / 650`. The worst-case
guard is `ceil(hpLoss * difficultyMultiplier * 1.1)`. The observer reads HP from
`getPlayer().hp`, and the status record includes `hp`, `hpMax` and `hpPercent`.

## Fake world model

`packages/suite/src/testing/bladeburnerWorld.ts` models the fields needed by
the strategy and acceptance tests:

- Player HP with `maxHp = floor(10 + defense / 10)`, Hyperbolic Regeneration
  Chamber healing (`+2` HP), failure damage, hospitalization (HP reset to max,
  money cost capped by `HospitalCostPerHp` and 10% of money, counter exposed in
  `inspect().bladeburner.hospitalizations`).
- Team casualties with the v3.0.1 bounds (`0` minimum for Operations, `1` for
  Black Ops; success up to `ceil(teamCount * 0.5)`, failure up to
  `floor(teamCount)`) and clamping assigned team counts when the team shrinks.
- City population/community/chaos changes from contracts, operations, Field
  Analysis and Diplomacy, plus the v3.0.1 random-event table and passive chaos
  reduction in `advanceBladeburner` (`mutate.triggerRandomEvent()` and
  `mutate.setBladeburnerWorld({ randomEventCounter })` expose it to tests).

## Tests

- `tests/unit/bladeburner-strategy.test.ts`: city policies/thresholds, chaos
  hysteresis, HP recovery, HP safety guard and ranking.
- `tests/unit/bladeburner-rules.test.ts`: HP damage bounds, team casualty bounds,
  Diplomacy percentage and max HP formula.
- `tests/unit/bladeburner-fake-ns.test.ts`: HP/healing/hospitalization,
  Diplomacy, random events and team casualties.
- `tests/acceptance/bladeburner.test.ts`: city/HP/stamina/chaos recovery
  sequence and success-chance ranking after random events without worker
  stalls.
