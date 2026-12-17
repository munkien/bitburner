import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import {
  decideBladeburner,
  rankCandidates,
} from "../../packages/suite/src/bladeburner/strategy.ts";
import type {
  BladeburnerActionObservation,
  BladeburnerObservation,
} from "../../packages/suite/src/bladeburner/types.ts";

function action(
  type: BladeburnerActionObservation["type"],
  name: string,
  avg: number,
  overrides: Partial<BladeburnerActionObservation> = {},
): BladeburnerActionObservation {
  return {
    type,
    name,
    successMin: avg,
    successMax: avg,
    successAvg: avg,
    timeMs: 30_000,
    countRemaining: 10,
    level: 1,
    maxLevel: 1,
    autoLevel: true,
    rankGain: 1,
    rankLoss: 1,
    repGain: 1,
    teamSize: 0,
    teamRequired: type === "Operations" || type === "Black Operations",
    ...overrides,
  };
}

function available(overrides: Partial<Extract<BladeburnerObservation, { kind: "available" }>> = {}): Extract<BladeburnerObservation, { kind: "available" }> {
  return {
    kind: "available",
    at: 0,
    rank: 100,
    skillPoints: 0,
    city: "Sector-12",
    stamina: 100,
    maxStamina: 100,
    staminaPercent: 100,
    hpCurrent: 100,
    hpMax: 100,
    hpPercent: 100,
    cities: [
      { name: "Sector-12", populationEstimate: 1e9, communities: 30, chaos: 0 },
    ],
    currentAction: null,
    teamSize: 0,
    nextBlackOp: null,
    actions: [
      action("Contracts", "Tracking", 0.4),
      action("Contracts", "Retirement", 0.8),
      action("Operations", "Investigation", 0.6),
    ],
    skills: {},
    bladesSimulacrum: false,
    ...overrides,
  };
}

describe("Bladeburner strategy", () => {
  it("joins the division when autoJoin and access allow it", () => {
    const join = decideBladeburner(
      { kind: "no-division", at: 0, hasAccess: true, bitNode: 6 },
      DEFAULTS.bladeburner,
    );
    expect(join.actions.map((a) => a.type)).toEqual(["joinDivision"]);
    const noAccess = decideBladeburner(
      { kind: "no-division", at: 0, hasAccess: false, bitNode: 1 },
      DEFAULTS.bladeburner,
    );
    expect(noAccess.actions).toEqual([]);
    expect(noAccess.reason).toMatch(/no access/);
  });

  it("ranks candidates by average success chance and filters by minSuccessChance and type flags", () => {
    const obs = available();
    const ranked = rankCandidates(obs.actions, DEFAULTS.bladeburner);
    expect(ranked.map((a) => a.name)).toEqual(["Retirement", "Investigation"]);
    const filtered = rankCandidates(obs.actions, {
      ...DEFAULTS.bladeburner,
      minSuccessChance: 0.5,
      allowContracts: false,
    });
    expect(filtered.map((a) => a.name)).toEqual(["Investigation"]);
    expect(
      rankCandidates(obs.actions, {
        ...DEFAULTS.bladeburner,
        minSuccessChance: 0,
        allowContracts: false,
      }).map((a) => a.name),
    ).toEqual(["Investigation"]);
  });

  it("switches to recovery below the low stamina threshold and keeps it until the high threshold", () => {
    const low = decideBladeburner(
      available({ stamina: 10, maxStamina: 100, staminaPercent: 10, currentAction: { type: "Contracts", name: "Tracking" } }),
      { ...DEFAULTS.bladeburner, staminaLowPercent: 20, staminaHighPercent: 60 },
    );
    expect(low.actions).toHaveLength(1);
    expect(low.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Field Analysis",
    });

    const recovering = decideBladeburner(
      available({
        stamina: 40,
        maxStamina: 100,
        staminaPercent: 40,
        currentAction: { type: "General", name: "Field Analysis" },
      }),
      { ...DEFAULTS.bladeburner, staminaLowPercent: 20, staminaHighPercent: 60 },
    );
    expect(recovering.actions).toEqual([]);
  });

  it("resumes ranked work at/above staminaHigh and does not restart the current ranked action", () => {
    const resumed = decideBladeburner(
      available({ stamina: 60, maxStamina: 100, staminaPercent: 60, currentAction: { type: "General", name: "Field Analysis" } }),
      { ...DEFAULTS.bladeburner, staminaLowPercent: 20, staminaHighPercent: 60 },
    );
    expect(resumed.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "Contracts",
      name: "Retirement",
    });

    const already = decideBladeburner(
      available({ currentAction: { type: "Contracts", name: "Retirement" } }),
      DEFAULTS.bladeburner,
    );
    expect(already.actions.filter((a) => a.type === "startAction")).toEqual([]);
  });

  it("adds autolevel, team-size and skill-upgrade actions without restarting work", () => {
    const obs = available({
      teamSize: 4,
      skillPoints: 10,
      currentAction: { type: "Operations", name: "Investigation" },
      skills: { "Blade's Intuition": { level: 0, upgradeCost: 3 } },
      actions: [
        action("Operations", "Investigation", 0.9, { autoLevel: false, teamSize: 0 }),
      ],
    });
    const decision = decideBladeburner(obs, {
      ...DEFAULTS.bladeburner,
      operationTeamSize: 2,
      autoLevel: true,
      upgradeSkills: true,
    });
    expect(decision.actions.map((a) => a.type)).toEqual([
      "upgradeSkill",
      "setActionAutolevel",
      "setTeamSize",
    ]);
    expect(decision.actions.find((a) => a.type === "setTeamSize")).toMatchObject({ size: 2 });
    expect(decision.actions.find((a) => a.type === "upgradeSkill")).toMatchObject({
      skill: "Blade's Intuition",
      count: 1,
    });
  });

  it("falls back to the recovery action when no candidate meets the success threshold", () => {
    const decision = decideBladeburner(
      available({ actions: [action("Contracts", "Tracking", 0.2)] }),
      { ...DEFAULTS.bladeburner, minSuccessChance: 0.9 },
    );
    expect(decision.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Field Analysis",
    });
    expect(decision.reason).toMatch(/no eligible/);
  });
});

describe("Bladeburner depth strategy", () => {
  const city = (name: string, populationEstimate: number, chaos: number, communities = 30) => ({
    name,
    populationEstimate,
    chaos,
    communities,
  });

  it("selects and switches cities by configured thresholds and policy", () => {
    const cities = [
      city("Sector-12", 1e9, 60),
      city("Aevum", 1.2e9, 10),
      city("Volhaven", 2e9, 30),
    ];
    const base = { cities };

    const stayEligible = decideBladeburner(
      available({ city: "Sector-12", cities: [city("Sector-12", 1e9, 0)] }),
      DEFAULTS.bladeburner,
    );
    expect(stayEligible.actions.some((a) => a.type === "switchCity")).toBe(false);

    const thresholdSwitch = decideBladeburner(available({ city: "Sector-12", ...base }), {
      ...DEFAULTS.bladeburner,
      maxCityChaos: 50,
    });
    // Sector-12 fails maxCityChaos, so stay falls back to the best eligible city.
    expect(thresholdSwitch.actions).toContainEqual(
      expect.objectContaining({ type: "switchCity", city: "Volhaven" }),
    );

    const highest = decideBladeburner(
      available({ city: "Aevum", cities }),
      { ...DEFAULTS.bladeburner, cityPolicy: "highestPopulation", maxCityChaos: 100 },
    );
    expect(highest.actions).toContainEqual(
      expect.objectContaining({ type: "switchCity", city: "Volhaven" }),
    );

    const lowestChaos = decideBladeburner(
      available({
        city: "Volhaven",
        cities: [city("Volhaven", 2e9, 30), city("Aevum", 1.2e9, 10)],
      }),
      { ...DEFAULTS.bladeburner, cityPolicy: "lowestChaos", maxCityChaos: 100 },
    );
    expect(lowestChaos.actions).toContainEqual(
      expect.objectContaining({ type: "switchCity", city: "Aevum" }),
    );

    const noEligible = decideBladeburner(
      available({ city: "Sector-12", cities: [city("Sector-12", 1e9, 0, 0)] }),
      { ...DEFAULTS.bladeburner, minCityCommunities: 5 },
    );
    expect(noEligible.actions.some((a) => a.type === "switchCity")).toBe(false);

    const lowPopulation = decideBladeburner(
      available({
        city: "Sector-12",
        cities: [city("Sector-12", 4e8, 0), city("Aevum", 6e8, 0)],
      }),
      { ...DEFAULTS.bladeburner, minCityPopulation: 5e8 },
    );
    expect(lowPopulation.actions).toContainEqual(
      expect.objectContaining({ type: "switchCity", city: "Aevum" }),
    );

    const populationEligibleStay = decideBladeburner(
      available({ city: "Aevum", cities: [city("Aevum", 6e8, 0)] }),
      { ...DEFAULTS.bladeburner, minCityPopulation: 5e8 },
    );
    expect(populationEligibleStay.actions.some((a) => a.type === "switchCity")).toBe(false);
  });

  it("runs Diplomacy while current city chaos exceeds the threshold and resumes at the target", () => {
    const cities = [city("Sector-12", 1e9, 60)];
    const start = decideBladeburner(available({ cities }), {
      ...DEFAULTS.bladeburner,
      chaosReductionThreshold: 50,
      chaosReductionTarget: 25,
    });
    expect(start.actions).toContainEqual(
      expect.objectContaining({
        type: "startAction",
        actionType: "General",
        name: "Diplomacy",
      }),
    );
    expect(start.reason).toMatch(/chaos recovery/);

    const keep = decideBladeburner(
      available({
        cities: [city("Sector-12", 1e9, 40)],
        currentAction: { type: "General", name: "Diplomacy" },
      }),
      { ...DEFAULTS.bladeburner, chaosReductionThreshold: 50, chaosReductionTarget: 25 },
    );
    expect(keep.actions).toEqual([]);

    const resume = decideBladeburner(
      available({
        cities: [city("Sector-12", 1e9, 20)],
        currentAction: { type: "General", name: "Diplomacy" },
      }),
      { ...DEFAULTS.bladeburner, chaosReductionThreshold: 50, chaosReductionTarget: 25 },
    );
    expect(resume.actions[0]).toMatchObject({ type: "startAction", actionType: "Contracts" });
  });

  it("recovers HP with Hyperbolic Regeneration Chamber below low and resumes at high", () => {
    const low = decideBladeburner(
      available({ hpCurrent: 20, hpMax: 100, hpPercent: 20 }),
      { ...DEFAULTS.bladeburner, hpLowPercent: 30, hpHighPercent: 70 },
    );
    expect(low.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Hyperbolic Regeneration Chamber",
    });
    expect(low.reason).toMatch(/hp recovery/);

    const keep = decideBladeburner(
      available({
        hpCurrent: 50,
        hpMax: 100,
        hpPercent: 50,
        currentAction: { type: "General", name: "Hyperbolic Regeneration Chamber" },
      }),
      { ...DEFAULTS.bladeburner, hpLowPercent: 30, hpHighPercent: 70 },
    );
    expect(keep.actions).toEqual([]);

    const resume = decideBladeburner(
      available({
        hpCurrent: 75,
        hpMax: 100,
        hpPercent: 75,
        currentAction: { type: "General", name: "Hyperbolic Regeneration Chamber" },
      }),
      { ...DEFAULTS.bladeburner, hpLowPercent: 30, hpHighPercent: 70 },
    );
    expect(resume.actions[0]).toMatchObject({ type: "startAction", actionType: "Contracts" });
  });

  it("keeps recovering HP past hpHigh when the HP guard still blocks every action", () => {
    const blocked = decideBladeburner(
      available({
        hpCurrent: 350,
        hpMax: 500,
        hpPercent: 70,
        actions: [action("Operations", "Raid", 0.99)],
      }),
      { ...DEFAULTS.bladeburner, hpLowPercent: 30, hpHighPercent: 70, hpSafetyPercent: 10 },
    );
    expect(blocked.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Hyperbolic Regeneration Chamber",
    });
    expect(blocked.reason).toMatch(/hp guard/);

    const alreadyRecovering = decideBladeburner(
      available({
        hpCurrent: 350,
        hpMax: 500,
        hpPercent: 70,
        currentAction: { type: "General", name: "Hyperbolic Regeneration Chamber" },
        actions: [action("Operations", "Raid", 0.99)],
      }),
      { ...DEFAULTS.bladeburner, hpLowPercent: 30, hpHighPercent: 70, hpSafetyPercent: 10 },
    );
    expect(alreadyRecovering.actions).toEqual([]);
    expect(alreadyRecovering.reason).toMatch(/hp guard/);
  });

  it("prioritises HP recovery over city switching", () => {
    const cities = [city("Sector-12", 1e9, 60), city("Aevum", 2e9, 10)];
    const lowHp = decideBladeburner(
      available({ city: "Sector-12", cities, hpCurrent: 20, hpMax: 100, hpPercent: 20 }),
      { ...DEFAULTS.bladeburner, cityPolicy: "highestPopulation", maxCityChaos: 50 },
    );
    expect(lowHp.actions.some((a) => a.type === "switchCity")).toBe(false);
    expect(lowHp.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Hyperbolic Regeneration Chamber",
    });

    const guardBlocked = decideBladeburner(
      available({
        city: "Sector-12",
        cities,
        hpCurrent: 350,
        hpMax: 500,
        hpPercent: 70,
        actions: [action("Operations", "Raid", 0.99)],
      }),
      {
        ...DEFAULTS.bladeburner,
        cityPolicy: "highestPopulation",
        maxCityChaos: 50,
        hpHighPercent: 70,
        hpSafetyPercent: 10,
      },
    );
    expect(guardBlocked.actions.some((a) => a.type === "switchCity")).toBe(false);
    expect(guardBlocked.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Hyperbolic Regeneration Chamber",
    });
  });

  it("HP safety guard never starts a lethal action and prefers HP recovery when blocked", () => {
    const raid = action("Operations", "Raid", 0.99);
    const tracking = action("Contracts", "Tracking", 0.8);
    const guarded = decideBladeburner(
      available({
        hpCurrent: 50,
        hpMax: 100,
        hpPercent: 50,
        actions: [raid, tracking],
      }),
      { ...DEFAULTS.bladeburner, hpSafetyPercent: 10 },
    );
    expect(guarded.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "Contracts",
      name: "Tracking",
    });
    expect(rankCandidates([raid, tracking], DEFAULTS.bladeburner, {
      hpCurrent: 50,
      hpMax: 100,
      hpSafetyPercent: 10,
    }).map((a) => a.name)).toEqual(["Tracking"]);

    const blocked = decideBladeburner(
      available({
        hpCurrent: 50,
        hpMax: 150,
        hpPercent: (50 / 150) * 100,
        actions: [action("Operations", "Stealth Retirement Operation", 0.99)],
      }),
      { ...DEFAULTS.bladeburner, hpSafetyPercent: 10 },
    );
    expect(blocked.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Hyperbolic Regeneration Chamber",
    });
    expect(blocked.actions.some((a) => a.type === "startAction" && a.name === "Raid")).toBe(false);

    const neverSafe = decideBladeburner(
      available({
        hpCurrent: 50,
        hpMax: 100,
        hpPercent: 50,
        actions: [action("Operations", "Raid", 0.99)],
      }),
      { ...DEFAULTS.bladeburner, hpSafetyPercent: 10 },
    );
    expect(neverSafe.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Field Analysis",
    });
    expect(
      neverSafe.actions.some(
        (a) => a.type === "startAction" && a.name === "Hyperbolic Regeneration Chamber",
      ),
    ).toBe(false);
    expect(neverSafe.reason).toMatch(/no HP-safe/);

    const fullHealth = decideBladeburner(
      available({
        hpCurrent: 100,
        hpMax: 100,
        hpPercent: 100,
        actions: [raid],
      }),
      { ...DEFAULTS.bladeburner, hpSafetyPercent: 0 },
    );
    expect(fullHealth.actions[0]).toMatchObject({
      type: "startAction",
      actionType: "General",
      name: "Field Analysis",
    });
    expect(fullHealth.reason).toMatch(/no HP-safe/);
  });
});
