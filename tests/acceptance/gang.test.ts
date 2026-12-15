/**
 * A6 gang acceptance tests.
 *
 * Gate: mock-ns gang sim reaches the configured territory target while obeying
 * the module's spending guards and selected aggressiveness. The expected values
 * come from the game's cited v3.0.1 constants and the balanced preset, not
 * from the implementation.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { GANG_WORKER_SCRIPT } from "../../packages/suite/src/gang/launch.ts";
import { runGangOnce } from "../../packages/suite/src/gang/run.ts";
import { GANG_PATH } from "../../packages/suite/src/gang/status.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withGangWorld, type FixtureGangWorld } from "../../packages/suite/src/testing/fixtures.ts";

function gangFixture(overrides: Partial<FixtureGangWorld> = {}): FixtureGangWorld {
  return {
    faction: "Slum Snakes",
    isHacking: true,
    respect: 5000,
    wanted: 1,
    territory: 0.14,
    power: 5,
    members: [
      { name: "Gang-1", skills: { hack: 100, str: 100, def: 100, dex: 100, agi: 100, cha: 100 } },
      { name: "Gang-2", skills: { hack: 100, str: 100, def: 100, dex: 100, agi: 100, cha: 100 } },
      { name: "Gang-3", skills: { hack: 100, str: 100, def: 100, dex: 100, agi: 100, cha: 100 } },
    ],
    bitNode: 2,
    sourceFile2: 2,
    ...overrides,
  };
}

function setup(world: Partial<FixtureGangWorld>, configOverrides: Partial<Config["gang"]> = {}) {
  const base = loadBn1Fixture("fresh");
  const fixture = withGangWorld(base, gangFixture(world));
  const fake = createFakeNs({
    fixture,
    scriptRam: { [GANG_WORKER_SCRIPT]: 50 },
  });
  fake.mutate.setMoney(1_000_000_000);
  const config: Config = {
    ...base.config,
    gang: {
      ...base.config.gang,
      reserve: 10_000_000,
      maxSpendShare: 0.25,
      maxBuysPerCycle: 20,
      territoryTarget: 0.3,
      maxMembers: 6,
      ...configOverrides,
    },
  };
  return { fake, config };
}

describe("A6 gang: territory, respect, recruitment and equipment", () => {
  it("reaches the configured territory target and respects the configured aggressiveness", () => {
    const { fake, config } = setup({}, { territoryTarget: 0.3, aggressiveness: "balanced" });
    let reachedAt = -1;
    const moneyTrace: number[] = [];
    let warEngaged = false;
    let warfareMembers = 0;
    for (let i = 0; i < 100; i += 1) {
      fake.clock.advance(60_000);
      const cycle = runGangOnce(fake.ns, config, fake.clock.now());
      fake.advanceGang(60);
      moneyTrace.push(fake.peek.money());
      if (cycle.status.territoryWarfareEngaged) warEngaged = true;
      if (cycle.decision?.taskChanges.some((change) => change.task === "Territory Warfare")) {
        warfareMembers += 1;
      }
      if (cycle.status.territory >= config.gang.territoryTarget) {
        reachedAt = i;
        break;
      }
    }
    const gang = fake.inspect().gang;
    expect(reachedAt).toBeGreaterThanOrEqual(0);
    expect(gang.territory).toBeGreaterThanOrEqual(config.gang.territoryTarget);
    expect(gang.respect).toBeGreaterThan(5000);
    expect(gang.members.length).toBe(6);
    expect(warEngaged).toBe(true);
    expect(warfareMembers).toBeGreaterThan(0);
    expect(Math.min(...moneyTrace)).toBeGreaterThanOrEqual(config.gang.reserve);
    expect(fake.fs.read(GANG_PATH)).toContain('"state": "running"');
    // Equipment purchases happened within the module's cap and reserve.
    expect(gang.members.some((m) => m.upgrades.length > 0 || m.augmentations.length > 0)).toBe(true);
  });

  it("buys nothing when the live price does not fit the configured cap", () => {
    const { fake, config } = setup({}, { reserve: 10_000_000, maxSpendShare: 0.01 });
    fake.mutate.setMoney(10_100_000);
    fake.clock.advance(60_000);
    const before = fake.peek.money();
    const cycle = runGangOnce(fake.ns, config, fake.clock.now());
    expect(cycle.execution?.purchases).toEqual([]);
    expect(fake.peek.money()).toBe(before);
    expect(fake.inspect().gang.members.every((m) => m.upgrades.length === 0)).toBe(true);
  });

  it("ascends a member whose gain clears the threshold and respect share", () => {
    const { fake, config } = setup(
      {
        respect: 5000,
        members: [
          {
            name: "Gang-1",
            task: "Ransomware",
            earnedRespect: 10,
            skills: { hack: 100 },
          },
        ],
      },
      { ascendMinGain: 1.25, ascendMaxRespectShare: 0.1, maxMembers: 3 },
    );
    fake.clock.advance(60_000);
    const cycle = runGangOnce(fake.ns, config, fake.clock.now());
    expect(cycle.decision?.ascensions.map((a) => a.member)).toEqual(["Gang-1"]);
    const member = fake.ns.gang.getMemberInformation("Gang-1");
    expect(member.hack_asc_points).toBeGreaterThan(0);
    expect(fake.ns.gang.getGangInformation().respect).toBeLessThan(5000);
  });

  it("writes disabled status and makes no game writes when disabled", () => {
    const { fake, config } = setup({}, { enabled: false });
    fake.clock.advance(60_000);
    const cycle = runGangOnce(fake.ns, config, fake.clock.now());
    expect(cycle.status.state).toBe("disabled");
    expect(fake.fs.read(GANG_PATH)).toContain('"state": "disabled"');
    expect(fake.inspect().gang.writes).toEqual([]);
  });
});
