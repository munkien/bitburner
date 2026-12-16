import { describe, expect, it } from "vitest";
import {
  BLADEBURNER_CONTRACTS,
  BLADEBURNER_SKILLS,
  type BladeburnerPlayerSkills,
} from "../../packages/suite/src/bladeburner/types.ts";
import { successChance, skillMultipliers, staminaPenalty } from "../../packages/suite/src/bladeburner/rules.ts";
import { createFakeNs, UnmockedNsCall, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withBladeburnerWorld, type FixtureBladeburnerWorld } from "../../packages/suite/src/testing/fixtures.ts";

const SKILLS: BladeburnerPlayerSkills = {
  hacking: 100,
  strength: 100,
  defense: 100,
  dexterity: 100,
  agility: 100,
  charisma: 100,
  intelligence: 0,
};

function setup(world: FixtureBladeburnerWorld = {}): FakeNsHandle {
  const fixture = withBladeburnerWorld(loadBn1Fixture("fresh"), {
    bitNode: 6,
    sourceFile6: 6,
    inBladeburner: true,
    rank: 2000,
    stamina: 100,
    maxStamina: 100,
    staminaBonus: 0,
    combatSkills: SKILLS,
    cityStats: {
      "Sector-12": { pop: 1e9, popEst: 1e9, comms: 30, chaos: 0 },
    },
    contractCounts: { Tracking: 10, "Bounty Hunter": 10, Retirement: 10 },
    operationCounts: {
      Investigation: 10,
      "Undercover Operation": 10,
      "Sting Operation": 10,
      Raid: 10,
      "Stealth Retirement Operation": 10,
      Assassination: 10,
    },
    ...world,
  });
  return createFakeNs({ fixture });
}

describe("fake Bladeburner world", () => {
  it("requires SF6/7 or BN6/7 and combat stats to join the division", () => {
    const noAccess = setup({ bitNode: 1, sourceFile6: 0, sourceFile7: 0, inBladeburner: false });
    expect(noAccess.ns.bladeburner.inBladeburner()).toBe(false);
    expect(noAccess.ns.bladeburner.joinBladeburnerDivision()).toBe(false);
    expect(() => noAccess.ns.bladeburner.getRank()).toThrow(/member of the Bladeburner division/);

    const weak = setup({ inBladeburner: false, combatSkills: { ...SKILLS, strength: 50 } });
    expect(weak.ns.bladeburner.joinBladeburnerDivision()).toBe(false);
    expect(weak.ns.bladeburner.inBladeburner()).toBe(false);
    const ok = setup({ inBladeburner: false });
    expect(ok.ns.bladeburner.joinBladeburnerDivision()).toBe(true);
    expect(ok.ns.bladeburner.inBladeburner()).toBe(true);
    expect(ok.ns.bladeburner.joinBladeburnerFaction()).toBe(true);
  });

  it("matches the source success-chance formula and returns a range", () => {
    const fake = setup();
    const result = fake.ns.bladeburner.getActionEstimatedSuccessChance("Contracts", "Tracking");
    const def = BLADEBURNER_CONTRACTS.Tracking!;
    const expected = successChance({
      type: "Contracts",
      def,
      level: 1,
      teamSize: 0,
      skills: SKILLS,
      mults: skillMultipliers({}),
      staminaPenalty: staminaPenalty(100, 100),
      successMult: 1,
      city: { pop: 1e9, popEst: 1e9, comms: 30, chaos: 0 },
    });
    expect(result[0]).toBeCloseTo(expected, 12);
    expect(result[1]).toBeCloseTo(expected, 12);
  });

  it("starts, progresses and completes a contract, depleting stamina and gaining rank", () => {
    const high: BladeburnerPlayerSkills = {
      ...SKILLS,
      strength: 1e6,
      defense: 1e6,
      dexterity: 1e6,
      agility: 1e6,
      charisma: 1e6,
    };
    const fake = setup({ stamina: 1000, maxStamina: 1000, combatSkills: high });
    expect(fake.ns.bladeburner.startAction("Contracts", "Tracking")).toBe(true);
    expect(fake.ns.bladeburner.getCurrentAction()).toEqual({ type: "Contracts", name: "Tracking" });
    const duration = fake.ns.bladeburner.getActionTime("Contracts", "Tracking");
    expect(duration).toBeGreaterThan(0);
    fake.advanceBladeburner(Math.ceil(duration / 1000) + 1);
    const bb = fake.inspect().bladeburner;
    expect(bb.rank).toBeGreaterThan(2000);
    expect(bb.contracts.Tracking.count).toBeLessThan(10);
    expect(bb.stamina).toBeLessThan(1000);
  });

  it("gates BlackOps by rank and order, and advances after success", () => {
    const low = setup({ rank: 100 });
    expect(low.ns.bladeburner.getNextBlackOp()).toEqual({ name: "Operation Typhoon", rank: 2500 });
    expect(low.ns.bladeburner.startAction("Black Operations", "Operation Typhoon")).toBe(false);
    const high: BladeburnerPlayerSkills = {
      ...SKILLS,
      strength: 1e6,
      defense: 1e6,
      dexterity: 1e6,
      agility: 1e6,
      charisma: 1e6,
      hacking: 1e6,
    };
    const ready = setup({
      rank: 3000,
      stamina: 100000,
      maxStamina: 100000,
      combatSkills: high,
    });
    expect(ready.ns.bladeburner.startAction("Black Operations", "Operation Typhoon")).toBe(true);
    ready.advanceBladeburner(10000);
    expect(ready.inspect().bladeburner.blackOpsComplete).toBe(1);
    expect(ready.ns.bladeburner.getNextBlackOp()).toEqual({ name: "Operation Zero", rank: 5000 });
  });

  it("sets team size on operations and upgrades skills with skill points", () => {
    const fake = setup({ teamSize: 3, skillPoints: 100 });
    expect(fake.ns.bladeburner.setTeamSize("Operations", "Investigation", 2)).toBe(2);
    expect(fake.ns.bladeburner.getTeamSize("Operations", "Investigation")).toBe(2);
    expect(fake.ns.bladeburner.setTeamSize("Operations", "Investigation", 4)).toBe(-1);
    expect(fake.ns.bladeburner.setTeamSize("Contracts", "Tracking", 1)).toBe(-1);
    const cost = fake.ns.bladeburner.getSkillUpgradeCost("Blade's Intuition", 1);
    expect(cost).toBe(3);
    expect(fake.ns.bladeburner.upgradeSkill("Blade's Intuition", 1)).toBe(true);
    expect(fake.ns.bladeburner.getSkillLevel("Blade's Intuition")).toBe(1);
    expect(fake.ns.bladeburner.getSkillPoints()).toBe(97);
    expect(BLADEBURNER_SKILLS["Blade's Intuition"]?.baseCost).toBe(3);
  });

  it("observes HP, heals with Hyperbolic Regeneration Chamber and models hospitalization", () => {
    const healer = setup({ hpCurrent: 50, hpMax: 100, stamina: 1000, maxStamina: 1000 });
    expect(healer.ns.getPlayer().hp).toEqual({ current: 50, max: 100 });
    expect(healer.ns.bladeburner.startAction("General", "Hyperbolic Regeneration Chamber")).toBe(
      true,
    );
    healer.advanceBladeburner(61);
    expect(healer.inspect().bladeburner.hp).toEqual({ current: 52, max: 100 });

    const weak: BladeburnerPlayerSkills = {
      hacking: 1,
      strength: 1,
      defense: 1,
      dexterity: 1,
      agility: 1,
      charisma: 1,
      intelligence: 0,
    };
    const hospitalized = setup({
      rngSeed: 1,
      hpCurrent: 1,
      hpMax: 100,
      stamina: 1000,
      maxStamina: 1000,
      combatSkills: weak,
    });
    expect(hospitalized.ns.bladeburner.startAction("Contracts", "Tracking")).toBe(true);
    const duration = hospitalized.ns.bladeburner.getActionTime("Contracts", "Tracking");
    hospitalized.advanceBladeburner(Math.ceil(duration / 1000) + 1);
    const bb = hospitalized.inspect().bladeburner;
    expect(bb.hospitalizations).toBe(1);
    expect(bb.hp).toEqual({ current: 100, max: 100 });
    expect(bb.moneyLost).toBeGreaterThan(0);
    expect(hospitalized.inspect().money).toBeLessThan(1000);
  });

  it("models Diplomacy chaos reduction and passive chaos reduction", () => {
    const fake = setup({
      city: "Sector-12",
      cityStats: { "Sector-12": { pop: 1e9, popEst: 1e9, comms: 30, chaos: 40 } },
      stamina: 1000,
      maxStamina: 1000,
    });
    expect(fake.ns.bladeburner.startAction("General", "Diplomacy")).toBe(true);
    fake.advanceBladeburner(61);
    expect(fake.inspect().bladeburner.cities["Sector-12"]?.chaos).toBeLessThan(40);

    const passive = setup({
      rngSeed: 13,
      randomEventCounter: 10000,
      cityStats: { "Sector-12": { chaos: 5 } },
    });
    passive.advanceBladeburner(100);
    expect(passive.inspect().bladeburner.cities["Sector-12"]?.chaos).toBeCloseTo(4.99, 12);
    passive.mutate.setBladeburnerWorld({ randomEventCounter: 0.5 });
    expect(() => passive.advanceBladeburner(1)).not.toThrow();
    expect(passive.inspect().bladeburner.randomEventCounter).toBeGreaterThan(0);
  });

  it("models every random-event branch with concrete city outcomes", () => {
    const events = setup({ rngSeed: 13 });
    const outcomes = {
      nothing: false,
      newCommunity: false,
      communityMigration: false,
      newSynthoids: false,
      migration: false,
      riots: false,
      populationLoss: false,
    };
    for (let index = 0; index < 2000 && !Object.values(outcomes).every(Boolean); index += 1) {
      const before = events.inspect().bladeburner.cities;
      expect(() => events.mutate.triggerRandomEvent()).not.toThrow();
      const after = events.inspect().bladeburner.cities;
      const changes = Object.keys(before)
        .map((name) => ({
          name,
          pop: after[name]!.pop - before[name]!.pop,
          comms: after[name]!.comms - before[name]!.comms,
          chaos: after[name]!.chaos - before[name]!.chaos,
        }))
        .filter((change) => change.pop !== 0 || change.comms !== 0 || change.chaos !== 0);
      if (changes.length === 0) {
        outcomes.nothing = true;
      } else if (changes.every((c) => c.pop === 0 && c.comms === 0 && c.chaos > 0)) {
        outcomes.riots = true;
      } else if (changes.length === 1 && changes[0]!.comms === 1 && changes[0]!.pop > 0) {
        outcomes.newCommunity = true;
      } else if (
        changes.length === 2 &&
        changes.some((c) => c.comms === -1) &&
        changes.some((c) => c.comms === 1)
      ) {
        outcomes.communityMigration = true;
      } else if (
        changes.length === 2 &&
        changes.every((c) => c.comms === 0 && c.chaos === 0) &&
        changes.some((c) => c.pop > 0) &&
        changes.some((c) => c.pop < 0)
      ) {
        outcomes.migration = true;
      } else if (
        changes.length === 1 &&
        changes[0]!.comms === 0 &&
        changes[0]!.chaos === 0 &&
        changes[0]!.pop > 0
      ) {
        outcomes.newSynthoids = true;
      } else if (
        changes.length === 1 &&
        changes[0]!.comms === 0 &&
        changes[0]!.chaos === 0 &&
        changes[0]!.pop < 0
      ) {
        outcomes.populationLoss = true;
      }
    }
    expect(outcomes).toEqual({
      nothing: true,
      newCommunity: true,
      communityMigration: true,
      newSynthoids: true,
      migration: true,
      riots: true,
      populationLoss: true,
    });
  });

  it("uses Field Analysis analysis and estimate multipliers without capping percentage at 100", () => {
    const fake = setup({
      city: "Sector-12",
      cityStats: { "Sector-12": { pop: 1e15, popEst: 1e14, comms: 30, chaos: 0 } },
      stamina: 1000,
      maxStamina: 1000,
      skillLevels: { Datamancer: 10 },
      combatSkills: { ...SKILLS, hacking: 1e10, intelligence: 0, charisma: 1e10 },
    });
    fake.mutate.setMultiplier("bladeburner_analysis", 2);
    expect(fake.ns.bladeburner.startAction("General", "Field Analysis")).toBe(true);
    fake.advanceBladeburner(31);
    expect(fake.inspect().bladeburner.cities["Sector-12"]?.popEst).toBe(280000000000503.94);
  });

  it("updates max HP and scales current HP when defense changes", () => {
    const fake = setup();
    expect(fake.inspect().bladeburner.hp).toEqual({ current: 20, max: 20 });
    fake.mutate.setBladeburnerWorld({ combatSkills: { defense: 200 } });
    expect(fake.inspect().bladeburner.hp).toEqual({ current: 30, max: 30 });
    fake.mutate.setBladeburnerWorld({ hpCurrent: 15 });
    expect(fake.inspect().bladeburner.hp).toEqual({ current: 15, max: 30 });
    fake.mutate.setBladeburnerWorld({ combatSkills: { defense: 100 } });
    expect(fake.inspect().bladeburner.hp).toEqual({ current: 10, max: 20 });
  });

  it("resolves team casualties and clamps assigned team counts to the surviving team", () => {
    const high: BladeburnerPlayerSkills = {
      ...SKILLS,
      strength: 1e6,
      defense: 1e6,
      dexterity: 1e6,
      agility: 1e6,
      charisma: 1e6,
      hacking: 1e6,
    };
    const fake = setup({
      rank: 3000,
      stamina: 100000,
      maxStamina: 100000,
      teamSize: 4,
      combatSkills: high,
    });
    expect(fake.ns.bladeburner.setTeamSize("Operations", "Assassination", 4)).toBe(4);
    expect(fake.ns.bladeburner.setTeamSize("Black Operations", "Operation Typhoon", 1)).toBe(1);
    expect(fake.ns.bladeburner.startAction("Black Operations", "Operation Typhoon")).toBe(true);
    const duration = fake.ns.bladeburner.getActionTime(
      "Black Operations",
      "Operation Typhoon",
    );
    fake.advanceBladeburner(Math.ceil(duration / 1000) + 1);
    const bb = fake.inspect().bladeburner;
    expect(bb.teamLost).toBe(1);
    expect(bb.teamSize).toBe(3);
    expect(bb.operations.Assassination?.teamCount).toBe(3);
  });

  it("resolves operation casualties with zero minimum and clamps counts on failure", () => {
    const weak: BladeburnerPlayerSkills = {
      hacking: 1,
      strength: 1,
      defense: 1,
      dexterity: 1,
      agility: 1,
      charisma: 1,
      intelligence: 1,
    };
    const fake = setup({
      rank: 3000,
      stamina: 100000,
      maxStamina: 100000,
      teamSize: 4,
      combatSkills: weak,
      randomEventCounter: 100000,
      rngSeed: 7,
    });
    const failures: number[] = [];
    for (let attempt = 0; attempt < 10; attempt += 1) {
      fake.mutate.setTeamSizeAvailable(4);
      expect(fake.ns.bladeburner.setTeamSize("Operations", "Assassination", 3)).toBe(3);
      expect(fake.ns.bladeburner.startAction("Operations", "Assassination")).toBe(true);
      const duration = fake.ns.bladeburner.getActionTime("Operations", "Assassination");
      const before = fake.inspect().bladeburner;
      fake.advanceBladeburner(Math.ceil(duration / 1000) + 1);
      const bb = fake.inspect().bladeburner;
      const lost = bb.teamLost - before.teamLost;
      expect(lost).toBeGreaterThanOrEqual(0);
      expect(lost).toBeLessThanOrEqual(3);
      expect(bb.teamSize).toBe(4 - lost);
      expect(bb.operations.Assassination?.teamCount).toBe(Math.min(3, bb.teamSize));
      if (bb.operations.Assassination!.failures > before.operations.Assassination!.failures) {
        failures.push(lost);
      } else if (bb.operations.Assassination!.successes > before.operations.Assassination!.successes) {
        expect(lost).toBeLessThanOrEqual(2);
      }
    }
    expect(failures.length).toBeGreaterThan(0);
    expect(failures).toContain(0);
    expect(failures.some((lost) => lost === 3)).toBe(true);
  });

  it("still rejects methods outside the implemented surface", () => {
    const fake = setup();
    const bb = fake.ns.bladeburner as unknown as Record<string, unknown>;
    expect("nextUpdate" in bb).toBe(false);
    expect(() => bb["nextUpdate"]).toThrow(UnmockedNsCall);
  });
});
