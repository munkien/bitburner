/**
 * A11 Bladeburner acceptance: mock-NS ranking matches the v3.0.1 success
 * formula and the configured stamina rules drive recovery/resume.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { BLADEBURNER_WORKER_SCRIPT } from "../../packages/suite/src/bladeburner/launch.ts";
import { runBladeburnerOnce } from "../../packages/suite/src/bladeburner/run.ts";
import { BLADEBURNER_PATH } from "../../packages/suite/src/bladeburner/status.ts";
import {
  BLADEBURNER_CONTRACTS,
  BLADEBURNER_OPERATIONS,
  type BladeburnerPlayerSkills,
} from "../../packages/suite/src/bladeburner/types.ts";
import {
  skillMultipliers,
  staminaPenalty,
  successChance,
} from "../../packages/suite/src/bladeburner/rules.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withBladeburnerWorld, type FixtureBladeburnerWorld } from "../../packages/suite/src/testing/fixtures.ts";

const SKILLS: BladeburnerPlayerSkills = {
  hacking: 150,
  strength: 150,
  defense: 150,
  dexterity: 150,
  agility: 150,
  charisma: 150,
  intelligence: 10,
};

function setup(world: Partial<FixtureBladeburnerWorld> = {}) {
  const base = loadBn1Fixture("fresh");
  const fixture = withBladeburnerWorld(base, {
    bitNode: 6,
    sourceFile6: 6,
    inBladeburner: true,
    rank: 500,
    stamina: 1000,
    maxStamina: 1000,
    combatSkills: SKILLS,
    city: "Sector-12",
    cityStats: {
      "Sector-12": { pop: 1e9, popEst: 1e9, comms: 30, chaos: 0 },
    },
    contractCounts: { Tracking: 20, "Bounty Hunter": 20, Retirement: 20 },
    operationCounts: {
      Investigation: 20,
      "Undercover Operation": 20,
      "Sting Operation": 20,
      Raid: 20,
      "Stealth Retirement Operation": 20,
      Assassination: 20,
    },
    ...world,
  });
  const fake = createFakeNs({
    fixture,
    scriptRam: { [BLADEBURNER_WORKER_SCRIPT]: 40 },
  });
  const config: Config = {
    ...base.config,
    bladeburner: {
      ...base.config.bladeburner,
      evalIntervalSec: 10,
      staminaLowPercent: 20,
      staminaHighPercent: 60,
      minSuccessChance: 0.5,
      operationTeamSize: 0,
    },
  };
  return { fake, config };
}

function expectedBest(config: Config["bladeburner"]): { type: string; name: string } | null {
  const mults = skillMultipliers({});
  const city = { pop: 1e9, popEst: 1e9, comms: 30, chaos: 0 };
  const candidates: { type: string; name: string; avg: number; timeMs: number }[] = [];
  for (const [type, table] of [
    ["Contracts", BLADEBURNER_CONTRACTS],
    ["Operations", BLADEBURNER_OPERATIONS],
  ] as const) {
    if (type === "Contracts" && !config.allowContracts) continue;
    if (type === "Operations" && !config.allowOperations) continue;
    for (const [name, def] of Object.entries(table)) {
      const chance = successChance({
        type,
        def,
        level: 1,
        teamSize: 0,
        skills: SKILLS,
        mults,
        staminaPenalty: staminaPenalty(1000, 1000),
        city,
      });
      if (chance < config.minSuccessChance) continue;
      candidates.push({ type, name, avg: chance, timeMs: def.baseDifficulty });
    }
  }
  candidates.sort((a, b) => b.avg - a.avg || a.timeMs - b.timeMs || a.name.localeCompare(b.name));
  return candidates[0] ?? null;
}

describe("A11 Bladeburner: success ranking and stamina rules", () => {
  it("ranks available actions by the v3.0.1 success formula and starts the winner", () => {
    const { fake, config } = setup();
    const expected = expectedBest(config.bladeburner);
    expect(expected).not.toBeNull();
    fake.clock.advance(10_000);
    const cycle = runBladeburnerOnce(fake.ns, config, fake.clock.now());
    expect(cycle.decision?.actions.some((a) => a.type === "startAction")).toBe(true);
    expect(fake.inspect().bladeburner.currentAction).toEqual({
      type: expected!.type,
      name: expected!.name,
    });
    expect(fake.fs.read(BLADEBURNER_PATH)).toContain('"state": "running"');
  });

  it("switches to the configured recovery action below low stamina and resumes above high", () => {
    const { fake, config } = setup({ stamina: 100, maxStamina: 1000 });
    fake.clock.advance(10_000);
    const low = runBladeburnerOnce(fake.ns, config, fake.clock.now());
    expect(low.status.currentAction).toEqual({ type: "General", name: "Field Analysis" });
    expect(low.status.reason).toMatch(/recovery/);
    expect(fake.inspect().bladeburner.currentAction).toEqual({
      type: "General",
      name: "Field Analysis",
    });

    fake.mutate.setBladeburnerWorld({ stamina: 700, maxStamina: 1000 });
    fake.clock.advance(10_000);
    const resumed = runBladeburnerOnce(fake.ns, config, fake.clock.now());
    expect(resumed.decision?.actions[0]).toMatchObject({ type: "startAction" });
    expect(fake.inspect().bladeburner.currentAction).not.toEqual({
      type: "General",
      name: "Field Analysis",
    });
  });

  it("does not restart the currently selected action on the next evaluation", () => {
    const { fake, config } = setup();
    fake.clock.advance(10_000);
    runBladeburnerOnce(fake.ns, config, fake.clock.now());
    const writesAfterFirst = fake.inspect().bladeburner.writes.length;
    fake.clock.advance(10_000);
    const second = runBladeburnerOnce(fake.ns, config, fake.clock.now());
    expect(second.decision?.actions.filter((a) => a.type === "startAction")).toEqual([]);
    expect(fake.inspect().bladeburner.writes.length).toBe(writesAfterFirst);
  });

  it("auto-joins the division and writes disabled status without writes", () => {
    const joined = setup({ inBladeburner: false });
    joined.fake.clock.advance(10_000);
    runBladeburnerOnce(joined.fake.ns, joined.config, joined.fake.clock.now());
    expect(joined.fake.inspect().bladeburner.inBladeburner).toBe(true);

    const disabled = setup();
    const config = { ...disabled.config, bladeburner: { ...disabled.config.bladeburner, enabled: false } };
    disabled.fake.clock.advance(10_000);
    const cycle = runBladeburnerOnce(disabled.fake.ns, config, disabled.fake.clock.now());
    expect(cycle.status.state).toBe("disabled");
    expect(disabled.fake.fs.read(BLADEBURNER_PATH)).toContain('"state": "disabled"');
    expect(disabled.fake.inspect().bladeburner.writes).toEqual([]);
  });
});
