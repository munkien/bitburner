import { describe, expect, it } from "vitest";
import { runBladeburnerOnce } from "../../packages/suite/src/bladeburner/run.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { STATUS_PATH } from "../../packages/suite/src/crime/signal.ts";
import type { BladeburnerPlayerSkills } from "../../packages/suite/src/bladeburner/types.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import {
  loadBn1Fixture,
  withBladeburnerWorld,
  type FixtureBladeburnerWorld,
} from "../../packages/suite/src/testing/fixtures.ts";

const SKILLS: BladeburnerPlayerSkills = {
  hacking: 150,
  strength: 150,
  defense: 150,
  dexterity: 150,
  agility: 150,
  charisma: 150,
  intelligence: 10,
};

function setup(world: Partial<FixtureBladeburnerWorld> = {}): {
  fake: FakeNsHandle;
  config: Config;
} {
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
  const fake = createFakeNs({ fixture });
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

function seedStatus(
  fake: FakeNsHandle,
  overrides: {
    readonly updatedAt?: number;
    readonly required?: boolean;
    readonly kills?: number;
    readonly targetKills?: number;
    readonly active?: boolean;
  } = {},
): void {
  fake.fs.seed(
    STATUS_PATH,
    JSON.stringify({
      updatedAt: overrides.updatedAt ?? fake.clock.now(),
      crime: {
        required: overrides.required ?? true,
        crime: "Homicide",
        kills: overrides.kills ?? 0,
        targetKills: overrides.targetKills ?? 30,
        active: overrides.active ?? true,
      },
    }),
  );
}

const startCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "bladeburner.startAction");

describe("Bladeburner Homicide coordination", () => {
  it("defers Bladeburner actions while the fresh status signal requires Homicide", () => {
    const { fake, config } = setup();
    seedStatus(fake);

    const cycle = runBladeburnerOnce(fake.ns, config, fake.clock.now());

    expect(cycle.decision?.actions).toEqual([]);
    expect(cycle.status.reason).toMatch(/Homicide in progress.*deferring Bladeburner actions/);
    expect(startCalls(fake)).toEqual([]);
    expect(fake.inspect().bladeburner.currentAction).toBeNull();

    // With The Blade's Simulacrum, Bladeburner and Homicide run concurrently.
    const simulacrum = setup();
    simulacrum.fake.mutate.setInstalled(["The Blade's Simulacrum"]);
    seedStatus(simulacrum.fake);
    const concurrent = runBladeburnerOnce(
      simulacrum.fake.ns,
      simulacrum.config,
      simulacrum.fake.clock.now(),
    );
    expect(concurrent.decision?.actions.some((action) => action.type === "startAction")).toBe(true);
    expect(simulacrum.fake.inspect().bladeburner.currentAction).not.toBeNull();
  });

  it("resumes when the crime target is met, the signal is missing, or it is stale", () => {
    const complete = setup();
    seedStatus(complete.fake, { required: false, kills: 30 });
    const resumed = runBladeburnerOnce(complete.fake.ns, complete.config, complete.fake.clock.now());
    expect(resumed.decision?.actions.some((action) => action.type === "startAction")).toBe(true);
    expect(startCalls(complete.fake)).toHaveLength(1);

    const missing = setup();
    const noSignal = runBladeburnerOnce(missing.fake.ns, missing.config, missing.fake.clock.now());
    expect(noSignal.decision?.actions.some((action) => action.type === "startAction")).toBe(true);

    const stale = setup();
    const staleAt = 0;
    seedStatus(stale.fake, { updatedAt: staleAt });
    const staleCycle = runBladeburnerOnce(
      stale.fake.ns,
      stale.config,
      staleAt + stale.config.crime.signalMaxAgeMs + 1,
    );
    expect(staleCycle.decision?.actions.some((action) => action.type === "startAction")).toBe(true);
    expect(startCalls(stale.fake)).toHaveLength(1);
  });
});
