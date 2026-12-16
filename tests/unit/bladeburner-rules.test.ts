import { describe, expect, it } from "vitest";
import {
  actionRankGain,
  actionTimeSeconds,
  calculateMaxStamina,
  difficultyMultiplier,
  diplomacyChaosReductionPercent,
  effectiveSkill,
  hasBladeburnerAccess,
  hpDamageForRoll,
  intelligenceBonus,
  maxActionHpLoss,
  maxHpForDefense,
  skillMultipliers,
  skillUpgradeCost,
  staminaPenalty,
  successChance,
  successRange,
  teamCasualtyBounds,
} from "../../packages/suite/src/bladeburner/rules.ts";
import {
  BLADEBURNER_BLACKOPS,
  BLADEBURNER_CONSTANTS,
  BLADEBURNER_CONTRACTS,
  type BladeburnerPlayerSkills,
} from "../../packages/suite/src/bladeburner/types.ts";
import type { ResetInfoView } from "../../packages/suite/src/orchestrator/ns.ts";

const view = (currentNode: number, sf: Record<number, number> = {}): ResetInfoView => ({
  currentNode,
  lastAugReset: 0,
  lastNodeReset: 0,
  ownedSF: new Map(Object.entries(sf).map(([k, v]) => [Number(k), v])),
});

const skills: BladeburnerPlayerSkills = {
  hacking: 100,
  strength: 100,
  defense: 100,
  dexterity: 100,
  agility: 100,
  charisma: 100,
  intelligence: 0,
};

describe("Bladeburner rules", () => {
  it("requires BitNode 6/7 or Source-File 6/7", () => {
    expect(hasBladeburnerAccess(view(6))).toBe(true);
    expect(hasBladeburnerAccess(view(7))).toBe(true);
    expect(hasBladeburnerAccess(view(1, { 6: 1 }))).toBe(true);
    expect(hasBladeburnerAccess(view(1, { 7: 1 }))).toBe(true);
    expect(hasBladeburnerAccess(view(1))).toBe(false);
    expect(hasBladeburnerAccess(view(1, { 2: 5 }))).toBe(false);
  });

  it("pins intelligence bonus, stamina penalty and stamina capacity", () => {
    expect(intelligenceBonus(0)).toBe(1);
    expect(intelligenceBonus(100, 0.75)).toBeCloseTo(1 + (0.75 * Math.pow(100, 0.8)) / 600, 12);
    expect(staminaPenalty(100, 100)).toBe(1);
    expect(staminaPenalty(50, 100)).toBe(1);
    expect(staminaPenalty(25, 100)).toBe(0.5);
    const max = calculateMaxStamina(skills, skillMultipliers({}), 1);
    expect(max).toBeCloseTo(Math.pow(100, 0.8), 12);
  });

  it("derives skill multipliers from the v3.0.1 skill table", () => {
    const base = skillMultipliers({});
    expect(base.totalSuccess).toBe(1);
    const upgraded = skillMultipliers({ Cloak: 2, Tracer: 3 });
    expect(upgraded.stealth).toBeCloseTo(1.11, 12);
    expect(upgraded.contract).toBeCloseTo(1.12, 12);
    expect(upgraded.totalSuccess).toBe(1);
  });

  it("computes action time using difficulty, action-time skill and agility/dexterity", () => {
    const mults = skillMultipliers({});
    const tracking = BLADEBURNER_CONTRACTS.Tracking!;
    const seconds = actionTimeSeconds({
      type: "Contracts",
      def: tracking,
      name: "Tracking",
      level: 1,
      skills,
      mults,
    });
    const baseTime = tracking.baseDifficulty / BLADEBURNER_CONSTANTS.difficultyToTimeFactor;
    const statFac =
      0.5 *
      (Math.pow(100, BLADEBURNER_CONSTANTS.effAgiExponentialFactor) +
        Math.pow(100, BLADEBURNER_CONSTANTS.effDexExponentialFactor) +
        100 / BLADEBURNER_CONSTANTS.effAgiLinearFactor +
        100 / BLADEBURNER_CONSTANTS.effDexLinearFactor);
    expect(seconds).toBe(Math.ceil(Math.max(1, baseTime / statFac)));
    const black = actionTimeSeconds({
      type: "Black Operations",
      def: BLADEBURNER_BLACKOPS["Operation Typhoon"]!,
      name: "Operation Typhoon",
      skills,
      mults,
    });
    expect(black).toBeGreaterThan(0);
    const overclocked = actionTimeSeconds({
      type: "Contracts",
      def: tracking,
      name: "Tracking",
      skills,
      mults: skillMultipliers({ Overclock: 10 }),
    });
    expect(overclocked).toBeLessThan(seconds);
  });

  it("computes success chance and range from the source formula", () => {
    const def = BLADEBURNER_CONTRACTS.Tracking!;
    const mults = skillMultipliers({});
    const params = {
      type: "Contracts" as const,
      def,
      level: 1,
      teamSize: 0,
      skills,
      mults,
      staminaPenalty: 1,
      city: { pop: 1e9, popEst: 1e9, comms: 30, chaos: 0 },
    };
    const pc = 1;
    const expectedCompetence =
      def.weights.strength * Math.pow(100, def.decays.strength) +
      def.weights.defense * Math.pow(100, def.decays.defense) +
      def.weights.dexterity * Math.pow(100, def.decays.dexterity) +
      def.weights.agility * Math.pow(100, def.decays.agility) +
      def.weights.charisma * Math.pow(100, def.decays.charisma) +
      def.weights.hacking * Math.pow(100, def.decays.hacking) +
      def.weights.intelligence * Math.pow(0, def.decays.intelligence || 1);
    const expected = Math.min(1, expectedCompetence / (def.baseDifficulty * pc));
    expect(successChance(params)).toBeCloseTo(expected, 12);
    expect(successRange(params)).toEqual([successChance(params), successChance(params)]);
    expect(
      successChance({ ...params, staminaPenalty: 0.5 }),
    ).toBeCloseTo(successChance(params) * 0.5, 12);
  });

  it("pins rank gains/losses and skill upgrade cost", () => {
    const tracking = BLADEBURNER_CONTRACTS.Tracking!;
    expect(actionRankGain("Contracts", tracking, 1)).toBeCloseTo(0.3, 12);
    expect(actionRankGain("Contracts", tracking, 2)).toBeCloseTo(0.3 * 1.041, 12);
    expect(actionRankGain("General", tracking, 1, 2, "Field Analysis")).toBeCloseTo(0.2, 12);
    expect(skillUpgradeCost("Blade's Intuition", 0, 1)).toBe(3);
    expect(skillUpgradeCost("Blade's Intuition", 0, 2)).toBe(8);
    expect(effectiveSkill(skills, skillMultipliers({ Reaper: 10 }), "strength")).toBeCloseTo(120, 12);
  });

  it("computes difficulty multiplier, HP damage bounds and max HP", () => {
    const raid = BLADEBURNER_CONTRACTS.Tracking!;
    const difficulty = raid.baseDifficulty;
    const expectedMult =
      Math.pow(difficulty, BLADEBURNER_CONSTANTS.diffMultExponentialFactor) +
      difficulty / BLADEBURNER_CONSTANTS.diffMultLinearFactor;
    expect(difficultyMultiplier("Contracts", raid, 1)).toBeCloseTo(expectedMult, 12);
    expect(maxActionHpLoss("Contracts", raid, 1)).toBe(
      Math.ceil(raid.hpLoss * expectedMult * (1 + BLADEBURNER_CONSTANTS.hpLossOffsetFraction)),
    );
    expect(hpDamageForRoll("Contracts", raid, 1, 0)).toBeLessThanOrEqual(
      hpDamageForRoll("Contracts", raid, 1, 1),
    );
    expect(hpDamageForRoll("Contracts", raid, 1, 1)).toBe(maxActionHpLoss("Contracts", raid, 1));
    expect(maxHpForDefense(100)).toBe(20);
    expect(maxHpForDefense(150)).toBe(25);
  });

  it("computes team casualty bounds and Diplomacy chaos reduction", () => {
    expect(teamCasualtyBounds(0, true, 0)).toBeNull();
    expect(teamCasualtyBounds(4, true, 0)).toEqual({ min: 0, max: 2 });
    expect(teamCasualtyBounds(4, false, 0)).toEqual({ min: 0, max: 4 });
    expect(teamCasualtyBounds(1, true, 1)).toEqual({ min: 1, max: 1 });
    expect(diplomacyChaosReductionPercent(100)).toBeCloseTo(
      Math.pow(100, BLADEBURNER_CONSTANTS.diplomacyCharismaExponentialFactor) +
        100 / BLADEBURNER_CONSTANTS.diplomacyCharismaLinearFactor,
      12,
    );
  });
});
