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
  actionTimeSeconds,
  maxActionHpLoss,
  skillMultipliers,
  staminaPenalty,
  successRange,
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

interface CityStatsForFormula {
  readonly pop: number;
  readonly popEst: number;
  readonly comms: number;
  readonly chaos: number;
}

function expectedBest(
  config: Config["bladeburner"],
  cityStats: CityStatsForFormula = { pop: 1e9, popEst: 1e9, comms: 30, chaos: 0 },
  hp: { readonly current: number; readonly max: number } = { current: 25, max: 25 },
): { type: string; name: string } | null {
  const mults = skillMultipliers({});
  const candidates: { type: string; name: string; avg: number; timeMs: number }[] = [];
  for (const [type, table] of [
    ["Contracts", BLADEBURNER_CONTRACTS],
    ["Operations", BLADEBURNER_OPERATIONS],
  ] as const) {
    if (type === "Contracts" && !config.allowContracts) continue;
    if (type === "Operations" && !config.allowOperations) continue;
    for (const [name, def] of Object.entries(table)) {
      const [min, max] = successRange({
        type,
        def,
        level: 1,
        teamSize: 0,
        skills: SKILLS,
        mults,
        staminaPenalty: staminaPenalty(1000, 1000),
        city: cityStats,
      });
      const avg = (min + max) / 2;
      if (avg < config.minSuccessChance) continue;
      const maxLoss = maxActionHpLoss(type, def, 1);
      if (maxLoss > 0) {
        const remaining = hp.current - maxLoss;
        const floor = (hp.max * config.hpSafetyPercent) / 100;
        if (!(remaining > 0 && remaining >= floor)) continue;
      }
      const timeMs = actionTimeSeconds({
        type,
        def,
        name,
        level: 1,
        skills: SKILLS,
        mults,
      }) * 1000;
      candidates.push({ type, name, avg, timeMs });
    }
  }
  const typeOrder = ["Black Operations", "Operations", "Contracts"];
  candidates.sort(
    (a, b) =>
      b.avg - a.avg ||
      a.timeMs - b.timeMs ||
      typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type) ||
      a.name.localeCompare(b.name),
  );
  return candidates[0] ?? null;
}

describe("A11 Bladeburner: success ranking and stamina rules", () => {
  it("ranks available actions by the v3.0.1 success formula and starts the winner", () => {
    const { fake, config } = setup();
    const expected = expectedBest(config.bladeburner);
    expect(expected).toMatchObject({ type: "Contracts", name: "Tracking" });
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

describe("A11 Bladeburner depth: city/chaos/HP and event handling", () => {
  it("runs a city, HP, stamina and chaos recovery sequence then resumes ranked work", () => {
    const ineligible = { pop: 1e9, popEst: 1e9, comms: 30, chaos: 70 };
    const { fake, config } = setup({
      hpCurrent: 5,
      hpMax: 100,
      city: "Sector-12",
      cityStats: {
        "Sector-12": { pop: 1e9, popEst: 1e9, comms: 30, chaos: 60 },
        Aevum: { pop: 2e9, popEst: 2e9, comms: 30, chaos: 10 },
        Chongqing: ineligible,
        "New Tokyo": ineligible,
        Ishima: ineligible,
        Volhaven: ineligible,
      },
    });
    const cfg: Config = {
      ...config,
      bladeburner: {
        ...config.bladeburner,
        cityPolicy: "highestPopulation",
        minCityPopulation: 1e9,
        maxCityChaos: 50,
        minCityCommunities: 1,
        chaosReductionThreshold: 50,
        chaosReductionTarget: 25,
        hpLowPercent: 30,
        hpHighPercent: 70,
        hpSafetyPercent: 10,
        staminaLowPercent: 20,
        staminaHighPercent: 60,
        operationTeamSize: 0,
      },
    };
    const tick = () => {
      fake.clock.advance(10_000);
      return runBladeburnerOnce(fake.ns, cfg, fake.clock.now());
    };

    const hpCycle = tick();
    expect(hpCycle.decision?.actions).toContainEqual(
      expect.objectContaining({
        type: "startAction",
        actionType: "General",
        name: "Hyperbolic Regeneration Chamber",
      }),
    );
    expect(hpCycle.decision?.actions.some((a) => a.type === "switchCity")).toBe(false);
    expect(hpCycle.status.reason).toMatch(/hp recovery/);

    fake.mutate.setBladeburnerWorld({ hpCurrent: 80 });
    const cityCycle = tick();
    expect(cityCycle.decision?.actions).toContainEqual(
      expect.objectContaining({ type: "switchCity", city: "Aevum" }),
    );
    expect(fake.inspect().bladeburner.city).toBe("Aevum");

    fake.mutate.setBladeburnerWorld({ stamina: 100, maxStamina: 1000 });
    const staminaCycle = tick();
    expect(staminaCycle.decision?.actions).toContainEqual(
      expect.objectContaining({
        type: "startAction",
        actionType: "General",
        name: "Field Analysis",
      }),
    );
    expect(staminaCycle.status.reason).toMatch(/recovery/);

    fake.mutate.setBladeburnerWorld({
      stamina: 800,
      maxStamina: 1000,
      cityStats: {
        "Sector-12": { chaos: 70 },
        Aevum: { chaos: 60 },
      },
    });
    const chaosCycle = tick();
    expect(chaosCycle.decision?.actions).toContainEqual(
      expect.objectContaining({
        type: "startAction",
        actionType: "General",
        name: "Diplomacy",
      }),
    );
    expect(chaosCycle.status.reason).toMatch(/chaos recovery/);

    fake.mutate.setBladeburnerWorld({ cityStats: { Aevum: { chaos: 20 } } });
    const resumed = tick();
    const expected = expectedBest(
      cfg.bladeburner,
      { pop: 2e9, popEst: 2e9, comms: 30, chaos: 20 },
      { current: 80, max: 100 },
    );
    expect(expected).not.toBeNull();
    expect(resumed.status.state).toBe("running");
    expect(fake.inspect().bladeburner.currentAction).toEqual({
      type: expected!.type,
      name: expected!.name,
    });
  });

  it("observes post-hospitalization HP and continues without stalling the worker", () => {
    const weak: BladeburnerPlayerSkills = {
      hacking: 1,
      strength: 1,
      defense: 1,
      dexterity: 1,
      agility: 1,
      charisma: 1,
      intelligence: 0,
    };
    const { fake, config } = setup({
      rngSeed: 1,
      hpCurrent: 1,
      hpMax: 100,
      stamina: 1000,
      maxStamina: 1000,
      combatSkills: weak,
    });
    expect(fake.ns.bladeburner.startAction("Contracts", "Tracking")).toBe(true);
    const duration = fake.ns.bladeburner.getActionTime("Contracts", "Tracking");
    fake.advanceBladeburner(Math.ceil(duration / 1000) + 1);
    expect(fake.inspect().bladeburner.hospitalizations).toBe(1);
    fake.clock.advance(10_000);
    const cycle = runBladeburnerOnce(fake.ns, config, fake.clock.now());
    expect(cycle.status.state).toBe("running");
    expect(cycle.status.hp).toBe(100);
    expect(cycle.status.hpMax).toBe(100);
    expect(cycle.decision).not.toBeNull();
  });

  it("observes HP and recovers through HP guard when all ranked actions are unsafe", () => {
    const operationCounts = Object.fromEntries(
      Object.keys(BLADEBURNER_OPERATIONS).map((name) => [
        name,
        name === "Stealth Retirement Operation" ? 20 : 0,
      ]),
    );
    const { fake, config } = setup({
      hpCurrent: 105,
      combatSkills: { ...SKILLS, defense: 1400 },
      operationCounts,
    });
    const cfg: Config = {
      ...config,
      bladeburner: {
        ...config.bladeburner,
        allowContracts: false,
        allowOperations: true,
        allowBlackOps: false,
        minSuccessChance: 0.01,
        operationTeamSize: 0,
        hpLowPercent: 30,
        hpHighPercent: 70,
        hpSafetyPercent: 10,
      },
    };
    fake.clock.advance(10_000);
    const guarded = runBladeburnerOnce(fake.ns, cfg, fake.clock.now());
    expect(guarded.decision?.actions).toContainEqual(
      expect.objectContaining({
        type: "startAction",
        actionType: "General",
        name: "Hyperbolic Regeneration Chamber",
      }),
    );
    expect(guarded.status.reason).toMatch(/hp guard/);
    expect(fake.inspect().bladeburner.currentAction).toEqual({
      type: "General",
      name: "Hyperbolic Regeneration Chamber",
    });

    fake.mutate.setBladeburnerWorld({ hpCurrent: 150 });
    fake.clock.advance(10_000);
    const resumed = runBladeburnerOnce(fake.ns, cfg, fake.clock.now());
    expect(resumed.status.state).toBe("running");
    expect(fake.inspect().bladeburner.currentAction).toEqual({
      type: "Operations",
      name: "Stealth Retirement Operation",
    });
  });

  it("keeps success-chance ranking after random events without stalling the worker", () => {
    const { fake, config } = setup({ rngSeed: 13 });
    const cfg: Config = {
      ...config,
      bladeburner: {
        ...config.bladeburner,
        cityPolicy: "stay",
        minCityPopulation: 0,
        maxCityChaos: 1000,
        chaosReductionThreshold: 1000,
        chaosReductionTarget: 1000,
        minSuccessChance: 0.01,
        operationTeamSize: 0,
      },
    };
    const before = fake.inspect().bladeburner.cities;
    for (let index = 0; index < 30; index += 1) {
      fake.mutate.triggerRandomEvent();
    }
    const afterAll = fake.inspect().bladeburner.cities;
    expect(JSON.stringify(afterAll)).not.toBe(JSON.stringify(before));
    const after = afterAll["Sector-12"]!;
    fake.clock.advance(10_000);
    const cycle = runBladeburnerOnce(fake.ns, cfg, fake.clock.now());
    const expected = expectedBest(
      cfg.bladeburner,
      after,
      { current: 25, max: 25 },
    );
    expect(expected).not.toBeNull();
    expect(cycle.status.state).toBe("running");
    expect(fake.inspect().bladeburner.currentAction).toEqual({
      type: expected!.type,
      name: expected!.name,
    });

    fake.mutate.triggerRandomEvent();
    fake.clock.advance(10_000);
    const next = runBladeburnerOnce(fake.ns, cfg, fake.clock.now());
    expect(next.decision).not.toBeNull();
    expect(next.status.state).toBe("running");
  });
});
