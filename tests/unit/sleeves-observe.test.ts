/**
 * `observeSleeves` (spec § 4.1): the only reader of `ns.sleeve`,
 * `ns.bladeburner` and `ns.gang`. It never throws; per-sleeve failures mark
 * that sleeve, global failures make the observation unavailable, and an
 * optional read that throws is `null` (unknown), never a made-up value.
 */
import { describe, expect, it } from "vitest";
import { observeSleeves } from "../../packages/suite/src/sleeves/observe.ts";
import type { SleeveObservationAvailable } from "../../packages/suite/src/sleeves/types.ts";
import type { FixtureSleeveWorld } from "../../packages/suite/src/testing/fixtures.ts";
import { sleeveHarness } from "./sleeves-runtime-harness.ts";

const COUNTS = { Tracking: 12, "Bounty Hunter": 4, Retirement: 30 };

function world(overrides: Partial<FixtureSleeveWorld> = {}): FixtureSleeveWorld {
  return {
    bitNode: 10,
    sourceFile10: 0,
    sleeves: [
      { shock: 0, sync: 100, purchasableAugs: [{ name: "Wired Reflexes", cost: 1e6 }] },
      { shock: 40, task: "CRIME:Mug" },
      { shock: 0, memory: 7 },
    ],
    ...overrides,
  };
}

function available(obs: ReturnType<typeof observeSleeves>): SleeveObservationAvailable {
  if ("unavailable" in obs) throw new Error(`unavailable: ${obs.unavailable}`);
  if ("failed" in obs) throw new Error(`failed: ${obs.failed}`);
  return obs;
}

describe("observeSleeves", () => {
  it("reads tasks, people, aug lists, Covenant costs, Bladeburner counts and the gang faction", () => {
    const h = sleeveHarness(
      world({
        covenantMember: true,
        covenantSleevesBought: 1,
        inBladeburner: true,
        contractCounts: COUNTS,
        gangFaction: "Slum Snakes",
        karma: -12,
      }),
      5e9,
    );
    const obs = available(observeSleeves(h.ns, 42));
    expect(obs.at).toBe(42);
    expect(obs.bitNode).toBe(10);
    expect(obs.money).toBe(5e9);
    expect(obs.karma).toBe(-12);
    expect(obs.covenantMember).toBe(true);
    expect(obs.sleeves.map((s) => ("task" in s ? s.task : s.readError))).toEqual([
      "IDLE",
      "CRIME:Mug",
      "IDLE",
    ]);
    const first = obs.sleeves[0];
    expect(first !== undefined && "person" in first ? first.purchasableAugs : null).toEqual([
      { name: "Wired Reflexes", cost: 1e6 },
    ]);
    // Memory +1 at memory m costs 1e12 × 1.02^(m−1) (Sleeve.ts(person):198-213).
    const third = obs.sleeves[2];
    expect(third !== undefined && "person" in third ? third.memoryUpgradeCost : null).toBeCloseTo(
      1e12 * 1.02 ** 6,
      -3,
    );
    // 10^1 × 10e12 (SleeveCovenantPurchases.tsx:13-27).
    expect(obs.sleeveCost).toBe(1e14);
    expect(obs.bladeburner).toEqual({ inBladeburner: true, contractCounts: COUNTS });
    expect(obs.gangFaction).toBe("Slum Snakes");
  });

  it("marks a sleeve whose getTask throws and keeps observing the others", () => {
    const h = sleeveHarness(world(), 1e9);
    h.fake.mutate.injectSleeveFault({
      method: "getTask",
      sleeve: 1,
      message: "Invalid sleeve number: 1",
    });
    const obs = available(observeSleeves(h.ns, 0));
    expect(obs.sleeves[1]).toEqual({
      index: 1,
      readError: "getTask failed: Invalid sleeve number: 1",
    });
    expect(obs.sleeves.filter((s) => "person" in s)).toHaveLength(2);
  });

  it("a throwing optional read is unknown (null), not an empty list or zero", () => {
    const h = sleeveHarness(world({ inBladeburner: true, contractCounts: COUNTS }), 1e9);
    h.fake.mutate.injectSleeveFault({ method: "getSleevePurchasableAugs", sleeve: 0 });
    h.fake.mutate.injectSleeveFault({ method: "bladeburner.getActionCountRemaining" });
    const obs = available(observeSleeves(h.ns, 0));
    const first = obs.sleeves[0];
    expect(first !== undefined && "person" in first ? first.purchasableAugs : "x").toBeNull();
    expect(obs.bladeburner).toEqual({ inBladeburner: true, contractCounts: null });
  });

  it("a transient global failure (getNumSleeves throws a non-access error) is failed, not unavailable, and no per-sleeve call follows", () => {
    const h = sleeveHarness(world(), 1e9);
    h.fake.mutate.injectSleeveFault({ method: "getNumSleeves", message: "kaput" });
    expect(observeSleeves(h.ns, 7)).toEqual({ at: 7, failed: "getNumSleeves failed: kaput" });
    expect(h.calls.map((c) => c.call)).toEqual(["getNumSleeves"]);
  });

  it("getNumSleeves throwing the v3.0.1 access error means access is lost: unavailable", () => {
    const h = sleeveHarness(world(), 1e9);
    const message =
      "You do not have access to the Sleeve API. This is either because you are not in BitNode-10 or because you do not have Source-File 10.";
    h.fake.mutate.injectSleeveFault({ method: "getNumSleeves", message });
    expect(observeSleeves(h.ns, 7)).toEqual({
      at: 7,
      unavailable: `getNumSleeves failed: ${message}`,
    });
  });

  it.each([
    ["gang.inGang", { gangFaction: null }],
    ["gang.getGangInformation", { gangFaction: "Slum Snakes" }],
  ])(
    "a throwing %s marks the gang faction unknown (gangReadError), never a silent null",
    (method, overrides) => {
      const h = sleeveHarness(world(overrides), 1e9);
      h.fake.mutate.injectSleeveFault({ method, message: "gang boom" });
      const obs = available(observeSleeves(h.ns, 0));
      expect(obs.gangReadError).toBe(`${method} failed: gang boom`);
      expect(obs.gangFaction).toBeNull();
    },
  );

  it("a healthy gang read sets no gangReadError", () => {
    const h = sleeveHarness(world({ gangFaction: "Slum Snakes" }), 1e9);
    expect(available(observeSleeves(h.ns, 0)).gangReadError).toBeUndefined();
  });

  it("without access makes zero ns.sleeve calls and names the BitNode and SF10 level", () => {
    const h = sleeveHarness(world({ bitNode: 3, sourceFile10: 0 }), 1e9);
    expect(observeSleeves(h.ns, 0)).toEqual({
      at: 0,
      unavailable: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=3, SF10=0)",
    });
    expect(h.fake.counters.sleeveCalls).toBe(0);
  });

  it.each([
    ["BN10 without The Covenant", { bitNode: 10, covenantMember: false }],
    ["SF10 outside BN10 with The Covenant", { bitNode: 4, sourceFile10: 2, covenantMember: true }],
  ])("%s: no Covenant cost read", (_name, overrides) => {
    const h = sleeveHarness(world(overrides), 1e9);
    const obs = available(observeSleeves(h.ns, 0));
    expect(obs.sleeveCost).toBeNull();
    expect(
      h.calls.filter((c) => c.call === "getSleeveCost" || c.call === "getMemoryUpgradeCost"),
    ).toEqual([]);
    expect(obs.sleeves.every((s) => "person" in s && s.memoryUpgradeCost === null)).toBe(true);
  });

  it("outside Bladeburner reads no contract counts", () => {
    const h = sleeveHarness(world({ inBladeburner: false }), 1e9);
    const obs = available(observeSleeves(h.ns, 0));
    expect(obs.bladeburner).toEqual({ inBladeburner: false, contractCounts: null });
    expect(h.calls.filter((c) => c.call === "bladeburner.getActionCountRemaining")).toEqual([]);
  });
});
