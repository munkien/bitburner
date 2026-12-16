import { describe, expect, it } from "vitest";
import { observeBladeburner } from "../../packages/suite/src/bladeburner/observe.ts";
import type { BladeburnerWorkerPort } from "../../packages/suite/src/bladeburner/types.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withBladeburnerWorld } from "../../packages/suite/src/testing/fixtures.ts";

const SKILLS = {
  hacking: 100,
  strength: 100,
  defense: 100,
  dexterity: 100,
  agility: 100,
  charisma: 100,
  intelligence: 0,
};

function setup(world: Record<string, unknown> = {}): FakeNsHandle {
  const fixture = withBladeburnerWorld(loadBn1Fixture("fresh"), {
    bitNode: 6,
    sourceFile6: 6,
    inBladeburner: true,
    rank: 500,
    stamina: 100,
    maxStamina: 100,
    hpCurrent: 60,
    hpMax: 100,
    combatSkills: SKILLS,
    city: "Sector-12",
    cityStats: {
      "Sector-12": { pop: 1e9, popEst: 9e8, comms: 30, chaos: 5 },
    },
    ...world,
  });
  return createFakeNs({ fixture });
}

function withGetPlayer(
  ns: FakeNsHandle["ns"],
  getPlayer: () => unknown,
): BladeburnerWorkerPort {
  return new Proxy(ns as unknown as object, {
    get(target, prop, receiver) {
      if (prop === "getPlayer") return getPlayer;
      return Reflect.get(target, prop, receiver);
    },
  }) as unknown as BladeburnerWorkerPort;
}

describe("Bladeburner observer", () => {
  it("reads HP, cities and the action surface", () => {
    const fake = setup();
    const obs = observeBladeburner(fake.ns, 123);
    expect(obs.kind).toBe("available");
    if (obs.kind !== "available") return;
    expect(obs.at).toBe(123);
    expect(obs.hpCurrent).toBe(60);
    expect(obs.hpMax).toBe(100);
    expect(obs.hpPercent).toBe(60);
    expect(obs.city).toBe("Sector-12");
    expect(obs.cities).toHaveLength(6);
    expect(obs.cities.find((city) => city.name === "Sector-12")).toEqual({
      name: "Sector-12",
      populationEstimate: 9e8,
      communities: 30,
      chaos: 5,
    });
    expect(obs.actions.length).toBeGreaterThan(0);
  });

  it("returns failed observations for bladeburner read faults without throwing", () => {
    const rankFault = setup();
    rankFault.mutate.injectFault({ method: "getRank", message: "rank boom" });
    expect(observeBladeburner(rankFault.ns, 7)).toMatchObject({
      kind: "failed",
      at: 7,
      reason: "getRank failed: rank boom",
    });

    const cityFault = setup();
    cityFault.mutate.injectFault({ method: "getCityChaos", message: "chaos boom" });
    expect(observeBladeburner(cityFault.ns, 8)).toMatchObject({
      kind: "failed",
      at: 8,
      reason: "city read failed for Aevum: getCityChaos failed: chaos boom",
    });
  });

  it("rejects missing, null or invalid player HP", () => {
    const nanHp = setup();
    nanHp.mutate.setBladeburnerWorld({ hpCurrent: Number.NaN });
    expect(observeBladeburner(nanHp.ns, 9)).toMatchObject({
      kind: "failed",
      at: 9,
      reason: "player hp unavailable",
    });

    const zeroMax = setup();
    zeroMax.mutate.setBladeburnerWorld({ hpMax: 0 });
    expect(observeBladeburner(zeroMax.ns, 10)).toMatchObject({
      kind: "failed",
      at: 10,
      reason: "player hp unavailable",
    });

    const fake = setup();
    const missingHp = withGetPlayer(fake.ns, () => ({ ...fake.ns.getPlayer(), hp: undefined }));
    expect(observeBladeburner(missingHp, 11)).toMatchObject({
      kind: "failed",
      at: 11,
      reason: "player hp unavailable",
    });

    const nullHp = withGetPlayer(fake.ns, () => ({ ...fake.ns.getPlayer(), hp: null }));
    expect(observeBladeburner(nullHp, 12)).toMatchObject({
      kind: "failed",
      at: 12,
      reason: "player hp unavailable",
    });

    const nullPlayer = withGetPlayer(fake.ns, () => null);
    expect(observeBladeburner(nullPlayer, 13)).toMatchObject({
      kind: "failed",
      at: 13,
      reason: "player hp unavailable",
    });
  });

  it("rejects non-finite city observations", () => {
    const fake = setup();
    fake.mutate.setBladeburnerWorld({ cityStats: { "Sector-12": { popEst: Number.NaN } } });
    expect(observeBladeburner(fake.ns, 14)).toMatchObject({
      kind: "failed",
      at: 14,
      reason: "city read failed for Sector-12: non-finite city data",
    });
  });

  it("returns a failed observation when getPlayer throws", () => {
    const fake = setup();
    const throwing = withGetPlayer(fake.ns, () => {
      throw new Error("player boom");
    });
    expect(observeBladeburner(throwing, 12)).toMatchObject({
      kind: "failed",
      at: 12,
      reason: "getPlayer failed: player boom",
    });
  });
});
