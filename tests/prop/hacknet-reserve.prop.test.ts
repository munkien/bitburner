/**
 * H2 criterion 1 (A4 reserve): over 250 runs from one fixed fast-check seed,
 * fuzzing node sets (including at-max nodes), mode, money, player multipliers
 * and the hacknet config, one observe → decide → execute cycle on the
 * fail-loud fake must:
 *
 * - keep money ≥ `hacknet.reserve` after every write (when it started above it);
 * - spend at most `maxSpendShare × (startMoney − reserve)`;
 * - only buy items whose payback is within `maxPaybackHours`, measured on an
 *   independent twin fake that replays each write and reads the production
 *   delta from the game formula (not from the strategy);
 * - never attempt an at-max upgrade (every write call succeeded);
 * - make at most `maxBuysPerCycle` writes, and zero hash calls in node mode.
 *
 * The seed is fixed, so a failure is reproducible from the printed counterexample.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  decideHacknet,
  executeHacknet,
  observeHacknet,
} from "../../packages/suite/src/hacknet/index.ts";
import {
  createFakeNs,
  type FakeHacknetNodeState,
} from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures.ts";

const SEED = 20_261_127;
const RUNS = 250;
const SECONDS_PER_HOUR = 3600;
// v3.0.1 HashUpgradesMetadata: Sell for Money = $1m per 4 hashes.
const MONEY_PER_HASH = 250_000;
const SELL_VALUE = 1_000_000;

const pow2 = (max: number) => fc.integer({ min: 0, max }).map((exp) => 2 ** exp);

const nodeArb = (mode: "nodes" | "servers") =>
  mode === "nodes"
    ? fc.record({
        level: fc.oneof(fc.integer({ min: 1, max: 200 }), fc.constant(200)),
        ram: fc.oneof(pow2(6), fc.constant(64)),
        cores: fc.oneof(fc.integer({ min: 1, max: 16 }), fc.constant(16)),
      })
    : fc.record({
        level: fc.oneof(fc.integer({ min: 1, max: 300 }), fc.constant(300)),
        ram: pow2(13),
        cores: fc.integer({ min: 1, max: 128 }),
        cache: fc.integer({ min: 1, max: 15 }),
      });

const SCALE = 1000;
/** A uniform value in [min, max] that avoids fast-check's bias toward double edge cases. */
const uniform = (min: number, max: number) =>
  fc.integer({ min: 0, max: SCALE }).map((step) => min + ((max - min) * step) / SCALE);
/** 10^k for k in [min, max], fractional exponents included. */
const logUniform = (min: number, max: number) => uniform(min, max).map((exp) => 10 ** exp);

const scenarioArb = fc.constantFrom<"nodes" | "servers">("nodes", "servers").chain((mode) =>
  fc.record({
    mode: fc.constant(mode),
    nodes: fc.array(nodeArb(mode), { maxLength: mode === "servers" ? 20 : 8 }),
    reserve: fc.oneof(fc.constant(0), logUniform(3, 10)),
    // Mostly above the reserve (by 10^1..10^13); sometimes below it.
    spare: fc.oneof(
      { weight: 4, arbitrary: logUniform(1, 13) },
      { weight: 1, arbitrary: logUniform(1, 9).map((value) => -value) },
    ),
    hashes: uniform(0, 5_000),
    moneyMult: uniform(0.1, 5),
    costMult: uniform(0.3, 3),
    hacknet: fc.record({
      maxPaybackHours: fc.oneof(uniform(0.1, 8), uniform(8, 168)),
      maxSpendShare: fc.oneof(fc.constant(0), uniform(0.01, 1)),
      maxBuysPerCycle: fc.integer({ min: 1, max: 60 }),
      hashSellThreshold: uniform(0.1, 1),
    }),
  }),
);

type Scenario = typeof scenarioArb extends fc.Arbitrary<infer T> ? T : never;

function makeFake(scenario: Scenario, money: number) {
  const fixture = loadBn1Fixture("sf4");
  fixture.player.money = money;
  const fake = createFakeNs({ fixture });
  fake.mutate.setMultiplier("hacknet_node_money", scenario.moneyMult);
  for (const name of [
    "hacknet_node_purchase_cost",
    "hacknet_node_level_cost",
    "hacknet_node_ram_cost",
    "hacknet_node_core_cost",
  ]) {
    fake.mutate.setMultiplier(name, scenario.costMult);
  }
  fake.mutate.setHacknetMode(scenario.mode);
  fake.mutate.setHacknetNodes(scenario.nodes as FakeHacknetNodeState[]);
  return fake;
}

function totalProduction(fake: ReturnType<typeof makeFake>): number {
  let total = 0;
  for (let i = 0; i < fake.ns.hacknet.numNodes(); i += 1) {
    total += fake.ns.hacknet.getNodeStats(i).production;
  }
  return total;
}

describe("criterion 1: hacknet reserve, cap, payback and write limits (250 fixed-seed runs)", () => {
  it("holds every invariant for one cycle on the fake", () => {
    let runsWithBuys = 0;
    let serverRunsWithHashSpends = 0;
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const fake = makeFake(scenario, Math.max(0, scenario.reserve + scenario.spare));
        if (scenario.mode === "servers") {
          fake.mutate.setHashCapacity(
            scenario.nodes.reduce(
              (sum, node) => sum + 32 * 2 ** ((node as FakeHacknetNodeState).cache ?? 1),
              0,
            ),
          );
          fake.mutate.setHashes(Math.min(scenario.hashes, fake.inspect().hacknet.hashCapacity));
        }
        const config: Config = {
          ...structuredClone(DEFAULTS),
          hacknet: { ...DEFAULTS.hacknet, ...scenario.hacknet, reserve: scenario.reserve },
        };
        const settings = config.hacknet;

        const obs = observeHacknet(fake.ns, config);
        const startMoney = fake.ns.getPlayer().money;
        const decision = decideHacknet(obs, config, { money: startMoney, savingFor: null });
        const execution = executeHacknet(decision, fake.ns, config);

        const after = fake.inspect();
        const writes = after.hacknet.writes;
        const sold = after.hacknet.hashSpends
          .filter((spend) => spend.upgrade === "Sell for Money")
          .reduce((sum, spend) => sum + spend.count * SELL_VALUE, 0);
        const spent = writes.reduce((sum, write) => sum + write.cost, 0);
        const slack = 1e-9 * Math.max(1, startMoney);

        // ≤ maxBuysPerCycle writes, and every write call succeeded (no at-max attempt).
        expect(fake.counters.writeCalls).toBeLessThanOrEqual(settings.maxBuysPerCycle);
        expect(writes).toHaveLength(fake.counters.writeCalls);
        expect(execution.bought).toHaveLength(writes.length);

        // Cycle cap and reserve (hash sells only add money, before any buy).
        expect(spent).toBeLessThanOrEqual(
          settings.maxSpendShare * Math.max(0, startMoney - settings.reserve) + slack,
        );
        let money = startMoney + sold;
        for (const write of writes) {
          money -= write.cost;
          expect(money).toBeGreaterThanOrEqual(settings.reserve - slack);
        }
        expect(Math.abs(after.money - (startMoney + sold - spent))).toBeLessThanOrEqual(slack);

        // Independent payback oracle: replay each write on a twin and read the production delta.
        const twin = makeFake(scenario, Number.MAX_SAFE_INTEGER);
        const valuePerUnit = scenario.mode === "servers" ? MONEY_PER_HASH : 1;
        for (const write of writes) {
          const before = totalProduction(twin);
          const ok =
            write.method === "purchaseNode"
              ? twin.ns.hacknet.purchaseNode() >= 0
              : write.method === "upgradeLevel"
                ? twin.ns.hacknet.upgradeLevel(write.node)
                : write.method === "upgradeRam"
                  ? twin.ns.hacknet.upgradeRam(write.node)
                  : write.method === "upgradeCore"
                    ? twin.ns.hacknet.upgradeCore(write.node)
                    : twin.ns.hacknet.upgradeCache(write.node);
          expect(ok).toBe(true);
          if (write.method === "upgradeCache") {
            // Cache is bought only under the § 7.4 step-3 rule, never by production payback.
            continue;
          }
          const gain = (totalProduction(twin) - before) * valuePerUnit;
          expect(gain).toBeGreaterThan(0);
          expect(write.cost / gain / SECONDS_PER_HOUR).toBeLessThanOrEqual(
            settings.maxPaybackHours * (1 + 1e-9),
          );
        }

        if (scenario.mode === "nodes") {
          expect(fake.counters.hashCalls).toBe(0);
        }
        if (writes.length > 0) {
          runsWithBuys += 1;
        }
        if (scenario.mode === "servers" && after.hacknet.hashSpends.length > 0) {
          serverRunsWithHashSpends += 1;
        }
      }),
      { seed: SEED, numRuns: RUNS },
    );
    // The property is not vacuous: a real share of runs buys and spends hashes.
    expect(runsWithBuys).toBeGreaterThanOrEqual(RUNS / 5);
    expect(serverRunsWithHashSpends).toBeGreaterThan(0);
  });
});
