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
    currentAction: null,
    teamSize: 0,
    nextBlackOp: null,
    actions: [
      action("Contracts", "Tracking", 0.4),
      action("Contracts", "Retirement", 0.8),
      action("Operations", "Investigation", 0.6),
    ],
    skills: {},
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
