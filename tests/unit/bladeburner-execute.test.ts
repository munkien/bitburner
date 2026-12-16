import { describe, expect, it } from "vitest";
import { executeBladeburner } from "../../packages/suite/src/bladeburner/execute.ts";
import type { BladeburnerDecision } from "../../packages/suite/src/bladeburner/types.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withBladeburnerWorld } from "../../packages/suite/src/testing/fixtures.ts";

function setup(world: Record<string, unknown> = {}) {
  const fixture = withBladeburnerWorld(loadBn1Fixture("fresh"), {
    bitNode: 6,
    sourceFile6: 6,
    inBladeburner: true,
    rank: 100,
    skillPoints: 10,
    stamina: 100,
    maxStamina: 100,
    teamSize: 2,
    ...world,
  });
  return createFakeNs({ fixture });
}

const decision = (actions: BladeburnerDecision["actions"]): BladeburnerDecision => ({
  actions,
  reason: "test",
  nextGoal: "test",
});

describe("Bladeburner executor", () => {
  it("executes startAction, team size, autolevel and skill upgrade", () => {
    const fake = setup();
    const lines: string[] = [];
    const result = executeBladeburner(
      decision([
        { type: "startAction", actionType: "Contracts", name: "Tracking", reason: "best" },
        { type: "setActionAutolevel", actionType: "Contracts", name: "Tracking", autoLevel: true, reason: "auto" },
        { type: "setTeamSize", actionType: "Operations", name: "Investigation", size: 2, reason: "team" },
        { type: "upgradeSkill", skill: "Blade's Intuition", count: 1, reason: "sp" },
      ]),
      fake.ns,
      { log: (line) => lines.push(line) },
    );
    expect(result.results.map((r) => [r.action, r.ok])).toEqual([
      ["startAction", true],
      ["setActionAutolevel", true],
      ["setTeamSize", true],
      ["upgradeSkill", true],
    ]);
    expect(fake.ns.bladeburner.getCurrentAction()).toEqual({ type: "Contracts", name: "Tracking" });
    expect(fake.ns.bladeburner.getTeamSize("Operations", "Investigation")).toBe(2);
    expect(fake.ns.bladeburner.getSkillLevel("Blade's Intuition")).toBe(1);
    expect(lines.length).toBe(4);
  });

  it("executes switchCity and reports invalid city refusals as values", () => {
    const fake = setup();
    const lines: string[] = [];
    const result = executeBladeburner(
      decision([
        { type: "switchCity", city: "Aevum", reason: "better city" },
        { type: "switchCity", city: "Nowhere", reason: "invalid" },
      ]),
      fake.ns,
      { log: (line) => lines.push(line) },
    );
    expect(fake.inspect().bladeburner.city).toBe("Aevum");
    expect(result.results.map((r) => [r.action, r.ok])).toEqual([
      ["switchCity", true],
      ["switchCity", false],
    ]);
    expect(result.results[1]?.detail).toMatch(/invalid city|refused/);
    expect(lines).toHaveLength(2);
  });

  it("reports game refusals and exceptions as values, never throws", () => {
    const fake = setup();
    fake.mutate.injectFault({ method: "startAction", message: "boom" });
    const lines: string[] = [];
    const result = executeBladeburner(
      decision([
        { type: "joinDivision", reason: "join" },
        { type: "startAction", actionType: "Contracts", name: "Tracking", reason: "best" },
      ]),
      fake.ns,
      { log: (line) => lines.push(line) },
    );
    expect(result.results[0]).toMatchObject({ action: "joinDivision", ok: true });
    expect(result.results[1]).toMatchObject({ action: "startAction", ok: false });
    expect(result.results[1]?.detail).toMatch(/boom/);
  });
});
