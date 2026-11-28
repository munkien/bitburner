/**
 * Fidelity pins for the fake sleeve world (spec § 13, decomposition S1
 * Verification). Every expected value is transcribed by hand from the pinned
 * v3.0.1 source, never computed by the fake or by `sleeves/*`:
 *
 * - Shoplift success at stats 1, int 0: (1 + 1) / 975 / (1/20) = 40/975 ≈ 0.041
 *   (`Crime/Crime.ts:120-136`, `Crime/Crimes.ts:6-21`).
 * - Memory +1 at memory m: 1e12 × 1.02^(m-1) (`Sleeve.ts(person):198-213`).
 * - Sleeve cost: 10^n × 10e12, Infinity at n ≥ 5 (`SleeveCovenantPurchases.tsx:13-27`).
 * - Powerhouse Gym: $120/s × costMult 20 = $2,400/s (`ClassWork.tsx:53-71`, `LocationsMetadata.ts:324-327`).
 * - Travel: $200,000 and the sleeve goes idle (`Constants.ts:28`, `Sleeve.ts(person):542-548`).
 */
import { describe, expect, it } from "vitest";
import {
  createFakeNs,
  UnmockedNsCall,
  type FakeNsHandle,
} from "../../packages/suite/src/testing/fakeNs";
import {
  loadBn1Fixture,
  withSleeveWorld,
  type FixtureSleeveWorld,
} from "../../packages/suite/src/testing/fixtures";
import { fakeCrimeSuccess } from "../../packages/suite/src/testing/sleeveWorld";
import { GAME_CONSTANTS } from "../../packages/suite/src/sleeves/types";

const ACCESS_ERROR =
  "You do not have access to the Sleeve API. This is either because you are not in BitNode-10 or because you do not have Source-File 10.";
const BN10_ERROR = "You must be in BitNode 10 to use this API.";
const STATS_1 = {
  hacking: 1,
  strength: 1,
  defense: 1,
  dexterity: 1,
  agility: 1,
  charisma: 1,
  intelligence: 0,
};

function world(overrides: Partial<FixtureSleeveWorld> = {}): FixtureSleeveWorld {
  return {
    bitNode: 10,
    sourceFile10: 0,
    sleeves: [{ shock: 0, sync: 100 }],
    ...overrides,
  };
}

function setup(overrides: Partial<FixtureSleeveWorld> = {}, money = 1e15): FakeNsHandle {
  const fake = createFakeNs({
    fixture: withSleeveWorld(loadBn1Fixture("fresh"), world(overrides)),
  });
  fake.mutate.setMoney(money);
  return fake;
}

describe("fake sleeve world: access (NetscriptFunctions/Sleeve.ts:24-66)", () => {
  it("BN1 without SF10: every sleeve call throws the v3.0.1 access error and getResetInfo shows why", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("fresh") });
    for (const call of [
      () => fake.ns.sleeve.getNumSleeves(),
      () => fake.ns.sleeve.getTask(0),
      () => fake.ns.sleeve.getSleeveCost(),
      () => fake.ns.sleeve.setToCommitCrime(0, "Shoplift"),
    ]) {
      expect(call).toThrow(ACCESS_ERROR);
    }
    const info = fake.ns.getResetInfo();
    expect(info.currentNode).toBe(1);
    expect(info.ownedSF.has(10)).toBe(false);
    expect(fake.counters.sleeveCalls).toBe(4);
  });

  it("SF10 grants access outside BN10, but the Covenant purchases still throw", () => {
    const fake = setup({ bitNode: 1, sourceFile10: 1 });
    expect(fake.ns.sleeve.getNumSleeves()).toBe(1);
    expect(fake.ns.getResetInfo().ownedSF.get(10)).toBe(1);
    expect(() => fake.ns.sleeve.purchaseSleeve()).toThrow(BN10_ERROR);
    expect(() => fake.ns.sleeve.upgradeMemory(0, 1)).toThrow(BN10_ERROR);
    expect(fake.ns.sleeve.getSleeveCost()).toBe(10e12);
  });

  it("a BitNode-option override of SF10 to 0 revokes access and drops SF10 from ownedSF", () => {
    const fake = setup({ bitNode: 1, sourceFile10: 3, sourceFile10Override: 0 });
    expect(() => fake.ns.sleeve.getNumSleeves()).toThrow(ACCESS_ERROR);
    expect(fake.ns.getResetInfo().ownedSF.has(10)).toBe(false);
  });

  it("BN10 grants access without SF10", () => {
    const fake = setup();
    expect(fake.ns.sleeve.getNumSleeves()).toBe(1);
    expect(fake.ns.getResetInfo().currentNode).toBe(10);
  });

  it("an index outside [0, n) throws Invalid sleeve number", () => {
    const fake = setup();
    expect(() => fake.ns.sleeve.getTask(1)).toThrow("Invalid sleeve number: 1");
    expect(() => fake.ns.sleeve.getSleeve(-1)).toThrow("Invalid sleeve number: -1");
  });

  it("members outside the spec § 3 surface throw UnmockedNsCall", () => {
    const fake = setup();
    const sleeve = fake.ns.sleeve as unknown as Record<string, unknown>;
    const bladeburner = fake.ns.bladeburner as unknown as Record<string, unknown>;
    const gang = fake.ns.gang as unknown as Record<string, unknown>;
    expect(() => sleeve["setToIdle"]).toThrow(UnmockedNsCall);
    expect(() => sleeve["setToUniversityCourse"]).toThrow(UnmockedNsCall);
    expect(() => bladeburner["joinBladeburnerDivision"]).toThrow(UnmockedNsCall);
    expect(() => gang["createGang"]).toThrow(UnmockedNsCall);
  });
});

describe("GAME_CONSTANTS.crimes matches Crime/Crimes.ts:6-260 (hand-copied literals)", () => {
  // [name, time ms, money, difficulty, karma, kills, success weights, exp] in table order.
  // Weights/exp list only the non-zero hacking/str/def/dex/agi/cha entries (intelligence_exp is not modelled).
  const SOURCE: readonly [
    string,
    number,
    number,
    number,
    number,
    number,
    Record<string, number>,
    Record<string, number>,
  ][] = [
    [
      "Shoplift",
      2e3,
      15e3,
      1 / 20,
      0.1,
      0,
      { dexterity: 1, agility: 1 },
      { dexterity: 2, agility: 2 },
    ],
    [
      "Rob Store",
      60e3,
      400e3,
      1 / 5,
      0.5,
      0,
      { hacking: 0.5, dexterity: 2, agility: 1 },
      { hacking: 30, dexterity: 45, agility: 45 },
    ],
    [
      "Mug",
      4e3,
      36e3,
      1 / 5,
      0.25,
      0,
      { strength: 1.5, defense: 0.5, dexterity: 1.5, agility: 0.5 },
      { strength: 3, defense: 3, dexterity: 3, agility: 3 },
    ],
    [
      "Larceny",
      90e3,
      800e3,
      1 / 3,
      1.5,
      0,
      { hacking: 0.5, dexterity: 1, agility: 1 },
      { hacking: 45, dexterity: 60, agility: 60 },
    ],
    [
      "Deal Drugs",
      10e3,
      120e3,
      1,
      0.5,
      0,
      { charisma: 3, dexterity: 2, agility: 1 },
      { dexterity: 5, agility: 5, charisma: 10 },
    ],
    [
      "Bond Forgery",
      300e3,
      4.5e6,
      1 / 2,
      0.1,
      0,
      { hacking: 0.05, dexterity: 1.25 },
      { hacking: 100, dexterity: 150, charisma: 15 },
    ],
    [
      "Traffick Arms",
      40e3,
      600e3,
      2,
      1,
      0,
      { charisma: 1, strength: 1, defense: 1, dexterity: 1, agility: 1 },
      { strength: 20, defense: 20, dexterity: 20, agility: 20, charisma: 40 },
    ],
    [
      "Homicide",
      3e3,
      45e3,
      1,
      3,
      1,
      { strength: 2, defense: 2, dexterity: 0.5, agility: 0.5 },
      { strength: 2, defense: 2, dexterity: 2, agility: 2 },
    ],
    [
      "Grand Theft Auto",
      80e3,
      1.6e6,
      8,
      5,
      0,
      { hacking: 1, strength: 1, dexterity: 4, agility: 2, charisma: 2 },
      { strength: 20, defense: 20, dexterity: 20, agility: 80, charisma: 40 },
    ],
    [
      "Kidnap",
      120e3,
      3.6e6,
      5,
      6,
      0,
      { charisma: 1, strength: 1, dexterity: 1, agility: 1 },
      { strength: 80, defense: 80, dexterity: 80, agility: 80, charisma: 80 },
    ],
    [
      "Assassination",
      300e3,
      12e6,
      8,
      10,
      1,
      { strength: 1, dexterity: 2, agility: 1 },
      { strength: 300, defense: 300, dexterity: 300, agility: 300 },
    ],
    [
      "Heist",
      600e3,
      120e6,
      18,
      15,
      0,
      { hacking: 1, strength: 1, defense: 1, dexterity: 1, agility: 1, charisma: 1 },
      { hacking: 450, strength: 450, defense: 450, dexterity: 450, agility: 450, charisma: 450 },
    ],
  ];
  const ZERO = { hacking: 0, strength: 0, defense: 0, dexterity: 0, agility: 0, charisma: 0 };

  it("has the 12 crimes in source order", () => {
    expect(GAME_CONSTANTS.crimes.map((c) => c.name)).toEqual(SOURCE.map(([name]) => name));
  });

  it.each(SOURCE)(
    "%s: time, money, difficulty, karma, kills, weights and exp",
    (name, timeMs, money, difficulty, karma, kills, weights, exp) => {
      const crime = GAME_CONSTANTS.crimes.find((c) => c.name === name);
      expect(crime).toEqual({
        name,
        timeMs,
        money,
        difficulty,
        karma,
        kills,
        weights: { ...ZERO, ...weights },
        exp: { ...ZERO, ...exp },
      });
    },
  );
});

describe("fake sleeve world: crime success (Crime.ts:120-136)", () => {
  it("Shoplift at stats 1 and int 0 succeeds 40/975 ≈ 0.041 of the time", () => {
    expect(fakeCrimeSuccess(STATS_1, {}, "Shoplift", 10)).toBeCloseTo(40 / 975, 12);
    expect(fakeCrimeSuccess(STATS_1, {}, "Shoplift", 10)).toBeCloseTo(0.041, 3);
  });

  it("BN14 scales success by 0.4 and the chance is capped at 1", () => {
    expect(fakeCrimeSuccess(STATS_1, {}, "Shoplift", 14)).toBeCloseTo((40 / 975) * 0.4, 12);
    const strong = { ...STATS_1, dexterity: 500, agility: 500 };
    expect(fakeCrimeSuccess(strong, {}, "Shoplift", 10)).toBe(1);
  });

  it("the process model pays crime money only on success, at the observed Shoplift rate", () => {
    // Exp multipliers of 0 freeze the skills at 1 (crimes, even failed ones, grant exp).
    const fake = setup({
      sleeves: [
        {
          shock: 0,
          sync: 100,
          task: "CRIME:Shoplift",
          mults: { dexterity_exp: 0, agility_exp: 0 },
        },
      ],
    });
    fake.mutate.setMoney(0);
    // Shoplift completes every 10 cycles (2 s) once more than 10 have passed.
    fake.advanceSleeves(20_001);
    const completions = (fake.ns.sleeve.getTask(0) as { tasksCompleted: number }).tasksCompleted;
    expect(completions).toBe(10_000);
    // BN10 CrimeMoney 0.5 (BitNode.tsx:861): each success pays 15e3 × 0.5.
    const successes = fake.peek.money() / 7_500;
    expect(Number.isInteger(successes)).toBe(true);
    expect(successes / completions).toBeGreaterThan(0.035);
    expect(successes / completions).toBeLessThan(0.047);
  });

  it("crime money is not shock-scaled: a shock-50 Shoplift success pays the full 15e3 × 0.5", () => {
    // SleeveCrimeWork.getExp: scaleWorkStats(..., shockBonus, false) scales exp only;
    // Work/Formulas.ts:58-79 money = 15e3 × crime_money × BN10 CrimeMoney 0.5 (BitNode.tsx:861).
    const fake = setup({
      sleeves: [
        {
          shock: 50,
          sync: 100,
          task: "CRIME:Shoplift",
          skills: { dexterity: 500, agility: 500 },
        },
      ],
    });
    fake.mutate.setMoney(0);
    fake.advanceSleeves(3); // 15 cycles > 10 needed: exactly one completion, success chance 1.
    expect((fake.ns.sleeve.getTask(0) as { tasksCompleted: number }).tasksCompleted).toBe(1);
    expect(fake.peek.money()).toBe(7_500);
  });

  it("a successful crime lowers karma by crime karma × sync%", () => {
    const fake = setup({
      sleeves: [
        { shock: 0, sync: 50, task: "CRIME:Homicide", skills: { strength: 500, defense: 500 } },
      ],
    });
    fake.advanceSleeves(4); // Homicide: 15 cycles needed, completes once 16+ have passed.
    expect(fake.ns.getPlayer().karma).toBeCloseTo(-3 * 0.5, 12);
  });

  it("setToCommitCrime throws on an unknown crime name", () => {
    const fake = setup();
    expect(() => fake.ns.sleeve.setToCommitCrime(0, "Jaywalk")).toThrow(/crimeType/);
  });
});

describe("fake sleeve world: Covenant costs and purchases (SleeveCovenantPurchases.tsx)", () => {
  it("memory +1 costs 1e12 at memory 1 and 1e12 × 1.02^9 ≈ 1.195e12 at memory 10", () => {
    const fake = setup({
      sleeves: [
        { shock: 0, memory: 1 },
        { shock: 0, memory: 10 },
      ],
    });
    expect(fake.ns.sleeve.getMemoryUpgradeCost(0, 1)).toBe(1e12);
    expect(fake.ns.sleeve.getMemoryUpgradeCost(1, 1)).toBeCloseTo(1e12 * Math.pow(1.02, 9), 0);
    expect(fake.ns.sleeve.getMemoryUpgradeCost(1, 1)).toBeCloseTo(1.195e12, -9);
    expect(fake.ns.sleeve.getMemoryUpgradeCost(0, 2)).toBeCloseTo(1e12 * (1 + 1.02), 0);
  });

  it("memory past 100 costs Infinity and upgradeMemory refuses it", () => {
    const fake = setup({ covenantMember: true, sleeves: [{ shock: 0, memory: 100 }] });
    expect(fake.ns.sleeve.getMemoryUpgradeCost(0, 1)).toBe(Number.POSITIVE_INFINITY);
    expect(fake.ns.sleeve.upgradeMemory(0, 1).success).toBe(false);
  });

  it("getSleeveCost is 10e12 at n=0, 100e12 at n=1 and Infinity at n=5", () => {
    expect(setup({ covenantSleevesBought: 0 }).ns.sleeve.getSleeveCost()).toBe(10e12);
    expect(setup({ covenantSleevesBought: 1 }).ns.sleeve.getSleeveCost()).toBe(100e12);
    expect(setup({ covenantSleevesBought: 5 }).ns.sleeve.getSleeveCost()).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("purchaseSleeve without Covenant membership or money returns success:false and charges nothing", () => {
    const outsider = setup({ covenantMember: false });
    expect(outsider.ns.sleeve.purchaseSleeve()).toEqual({
      success: false,
      message: "You must be a member of The Covenant to purchase sleeves.",
    });
    const poor = setup({ covenantMember: true }, 9e12);
    expect(poor.ns.sleeve.purchaseSleeve().success).toBe(false);
    expect(poor.peek.money()).toBe(9e12);
  });

  it("a bought sleeve appears at the next index in RECOVERY at shock 100, memory 1, and the next costs 10×", () => {
    const fake = setup({ covenantMember: true }, 1e14);
    expect(fake.ns.sleeve.purchaseSleeve()).toEqual({ success: true });
    expect(fake.peek.money()).toBe(1e14 - 10e12);
    expect(fake.ns.sleeve.getNumSleeves()).toBe(2);
    expect(fake.ns.sleeve.getTask(1)).toEqual({ type: "RECOVERY" });
    const bought = fake.ns.sleeve.getSleeve(1);
    expect([bought.shock, bought.sync, bought.memory, bought.city]).toEqual([
      100,
      1,
      1,
      "Sector-12",
    ]);
    expect(fake.ns.sleeve.getSleeveCost()).toBe(100e12);
    expect(fake.counters.sleevePurchases).toBe(1);
  });

  it("upgradeMemory without Covenant membership or money returns success:false and charges nothing", () => {
    const outsider = setup({ covenantMember: false, sleeves: [{ shock: 0, memory: 1 }] }, 5e12);
    expect(outsider.ns.sleeve.upgradeMemory(0, 1)).toEqual({
      success: false,
      message: "You must be a member of The Covenant to purchase sleeves' memory upgrade.",
    });
    expect(outsider.peek.money()).toBe(5e12);
    expect(outsider.ns.sleeve.getSleeve(0).memory).toBe(1);

    // Step cost at memory 1 is 1e12; one dollar short is refused.
    const poor = setup({ covenantMember: true, sleeves: [{ shock: 0, memory: 1 }] }, 1e12 - 1);
    expect(poor.ns.sleeve.upgradeMemory(0, 1).success).toBe(false);
    expect(poor.peek.money()).toBe(1e12 - 1);
    expect(poor.ns.sleeve.getSleeve(0).memory).toBe(1);
  });

  it("upgradeMemory charges the step cost and raises memory by one", () => {
    const fake = setup({ covenantMember: true, sleeves: [{ shock: 0, memory: 1 }] }, 5e12);
    expect(fake.ns.sleeve.upgradeMemory(0, 1)).toEqual({ success: true });
    expect(fake.peek.money()).toBe(4e12);
    expect(fake.ns.sleeve.getSleeve(0).memory).toBe(2);
  });
});

describe("fake sleeve world: task setters (NetscriptFunctions/Sleeve.ts, Sleeve.ts(person))", () => {
  const factions = [
    { name: "CyberSec", member: true, offers: ["hacking" as const] },
    { name: "NiteSec", member: true, offers: ["hacking" as const] },
    { name: "Slum Snakes", member: true, offers: ["field" as const, "security" as const] },
    { name: "Tian Di Hui", member: false, offers: ["hacking" as const] },
  ];

  it("setToFactionWork throws on a duplicate, the gang faction and a non-member; false for an unoffered type", () => {
    const fake = setup({
      factions,
      gangFaction: "Slum Snakes",
      sleeves: [
        { shock: 0, task: "FACTION:CyberSec:hacking" },
        { shock: 0, task: "IDLE" },
      ],
    });
    expect(() => fake.ns.sleeve.setToFactionWork(1, "CyberSec", "hacking")).toThrow(
      "Sleeve 1 cannot work for faction CyberSec because Sleeve 0 is already working for them.",
    );
    expect(() => fake.ns.sleeve.setToFactionWork(1, "Slum Snakes", "field")).toThrow(
      "Sleeve 1 cannot work for faction Slum Snakes because you have started a gang with them.",
    );
    expect(() => fake.ns.sleeve.setToFactionWork(1, "Tian Di Hui", "hacking")).toThrow(
      "Cannot work for faction Tian Di Hui without being a member.",
    );
    expect(fake.counters.factionWorkThrows).toBe(3);
    expect(fake.ns.sleeve.setToFactionWork(1, "NiteSec", "field")).toBe(false);
    expect(fake.ns.sleeve.getTask(1)).toBeNull();
    expect(fake.ns.sleeve.setToFactionWork(1, "NiteSec", "hacking")).toBe(true);
    expect(fake.ns.sleeve.getTask(1)).toEqual({
      type: "FACTION",
      factionName: "NiteSec",
      factionWorkType: "hacking",
    });
    expect(fake.counters.factionWorkThrows).toBe(3);
  });

  it("a sleeve may re-take its own faction, and a faction freed by another write is takeable", () => {
    const fake = setup({
      factions,
      sleeves: [
        { shock: 0, task: "FACTION:CyberSec:hacking" },
        { shock: 0, task: "IDLE" },
      ],
    });
    expect(fake.ns.sleeve.setToFactionWork(0, "CyberSec", "hacking")).toBe(true);
    expect(fake.ns.sleeve.setToCommitCrime(0, "Shoplift")).toBe(true);
    expect(fake.ns.sleeve.setToFactionWork(1, "CyberSec", "hacking")).toBe(true);
    expect(fake.counters.factionWorkThrows).toBe(0);
  });

  it("travel charges $200,000 and idles the sleeve; unaffordable travel returns false and keeps the task", () => {
    const fake = setup({ sleeves: [{ shock: 0, task: "CRIME:Mug" }] }, 1_000_000);
    expect(fake.ns.sleeve.travel(0, "Aevum")).toBe(true);
    expect(fake.peek.money()).toBe(800_000);
    expect(fake.ns.sleeve.getTask(0)).toBeNull();
    expect(fake.ns.sleeve.getSleeve(0).city).toBe("Aevum");

    const poor = setup({ sleeves: [{ shock: 0, task: "CRIME:Mug" }] }, 199_999);
    expect(poor.ns.sleeve.travel(0, "Aevum")).toBe(false);
    expect(poor.peek.money()).toBe(199_999);
    expect(poor.ns.sleeve.getTask(0)).toMatchObject({ type: "CRIME", crimeType: "Mug" });
  });

  it("setToGymWorkout returns false in the wrong city or for an unknown gym", () => {
    const fake = setup({ sleeves: [{ shock: 0, city: "Aevum" }] });
    expect(fake.ns.sleeve.setToGymWorkout(0, "Powerhouse Gym", "dex")).toBe(false);
    expect(fake.ns.sleeve.setToGymWorkout(0, "Muscle Beach", "dex")).toBe(false);
    expect(fake.ns.sleeve.setToGymWorkout(0, "Crush Fitness Gym", "dex")).toBe(true);
    expect(fake.ns.sleeve.getTask(0)).toEqual({
      type: "CLASS",
      classType: "dex",
      location: "Crush Fitness Gym",
    });
  });

  it("Powerhouse Gym costs $2,400/s and trains only the chosen stat", () => {
    const fake = setup({ sleeves: [{ shock: 0, task: "CLASS:Powerhouse Gym:dex" }] }, 1_000_000);
    fake.advanceSleeves(10);
    expect(fake.peek.money()).toBeCloseTo(1_000_000 - 24_000, 6);
    const skills = fake.ns.sleeve.getSleeve(0).skills;
    expect(skills.dexterity).toBeGreaterThan(1);
    expect(skills.agility).toBe(1);
  });

  it("gym exp per second is expMult × shock bonus (SleeveClassWork.ts:31-42, Formulas.ts:108-121)", () => {
    // Powerhouse expMult 10 (LocationsMetadata.ts:325), gym base 1 exp/s (ClassWork.tsx:66).
    const calm = setup({ sleeves: [{ shock: 0, task: "CLASS:Powerhouse Gym:dex" }] });
    const before = calm.ns.sleeve.getSleeve(0).exp.dexterity;
    calm.advanceSleeves(1);
    expect(calm.ns.sleeve.getSleeve(0).exp.dexterity - before).toBeCloseTo(10, 9);

    // Shock 50 decays 0.0001 × 5 before the gain: bonus (100 − 49.9995) / 100.
    const shocked = setup({ sleeves: [{ shock: 50, task: "CLASS:Powerhouse Gym:dex" }] });
    const start = shocked.ns.sleeve.getSleeve(0).exp.dexterity;
    shocked.advanceSleeves(1);
    expect(shocked.ns.sleeve.getSleeve(0).exp.dexterity - start).toBeCloseTo(
      10 * ((100 - 49.9995) / 100),
      9,
    );
  });

  it("setToBladeburnerAction returns false outside Bladeburner and sets INFILTRATE inside", () => {
    const outside = setup();
    expect(outside.ns.sleeve.setToBladeburnerAction(0, "Field Analysis")).toBe(false);
    const inside = setup({
      inBladeburner: true,
      contractCounts: { Tracking: 30, "Bounty Hunter": 4, Retirement: 50 },
    });
    expect(inside.ns.sleeve.setToBladeburnerAction(0, "Infiltrate Synthoids")).toBe(true);
    expect(inside.ns.sleeve.getTask(0)).toMatchObject({ type: "INFILTRATE" });
    expect(inside.ns.sleeve.setToBladeburnerAction(0, "Field Analysis")).toBe(true);
    expect(inside.ns.sleeve.getTask(0)).toMatchObject({
      type: "BLADEBURNER",
      actionType: "General",
      actionName: "Field Analysis",
    });
  });

  it("counts every sleeve call and every task write", () => {
    const fake = setup();
    fake.ns.sleeve.getNumSleeves();
    fake.ns.sleeve.setToSynchronize(0);
    fake.ns.sleeve.setToShockRecovery(0);
    expect(fake.counters.sleeveCalls).toBe(3);
    expect(fake.counters.sleeveWrites).toBe(2);
    expect(fake.inspect().sleeves.writes.map((w) => w.call)).toEqual([
      "setToSynchronize",
      "setToShockRecovery",
    ]);
  });
});

describe("fake sleeve world: game-forced stops end in idle (SleeveRecoveryWork.ts, SleeveSynchroWork.ts)", () => {
  it("recovery falls 0.0003/cycle at int 0 and idles at shock 0", () => {
    const fake = setup({ sleeves: [{ shock: 0.003, task: "RECOVERY" }] });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getSleeve(0).shock).toBeCloseTo(0.0015, 12);
    expect(fake.ns.sleeve.getTask(0)).toEqual({ type: "RECOVERY" });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getSleeve(0).shock).toBe(0);
    expect(fake.ns.sleeve.getTask(0)).toBeNull();
  });

  it("other work lowers shock 0.0001/cycle; an idle sleeve does not recover", () => {
    const fake = setup({
      sleeves: [
        { shock: 50, task: "CRIME:Shoplift" },
        { shock: 50, task: "IDLE" },
      ],
    });
    fake.advanceSleeves(10);
    expect(fake.ns.sleeve.getSleeve(0).shock).toBeCloseTo(50 - 0.0001 * 5 * 10, 12);
    expect(fake.ns.sleeve.getSleeve(1).shock).toBe(50);
  });

  it("synchronize keeps going past 50 and idles only at sync 100 (SleeveSynchroWork.ts:13-19)", () => {
    const fake = setup({ sleeves: [{ shock: 0, sync: 49.995, task: "SYNCHRO" }] });
    fake.advanceSleeves(10); // +0.01
    expect(fake.ns.sleeve.getSleeve(0).sync).toBeCloseTo(50.005, 9);
    expect(fake.ns.sleeve.getTask(0)).toEqual({ type: "SYNCHRO" });
    fake.mutate.setSleeveState(0, { sync: 60 });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getSleeve(0).sync).toBeCloseTo(60.001, 9);
    expect(fake.ns.sleeve.getTask(0)).toEqual({ type: "SYNCHRO" });
    fake.mutate.setSleeveState(0, { sync: 99.9999 });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getSleeve(0).sync).toBe(100);
    expect(fake.ns.sleeve.getTask(0)).toBeNull();
  });

  it("a Bladeburner contract task idles once its count is below 1 (SleeveBladeburnerWork.ts:41-53)", () => {
    const fake = setup({
      inBladeburner: true,
      contractCounts: { Tracking: 0, "Bounty Hunter": 5, Retirement: 1 },
      sleeves: [
        { shock: 0, task: "BLADEBURNER:Contracts:Tracking" },
        { shock: 0, task: "BLADEBURNER:Contracts:Bounty Hunter" },
        { shock: 0, task: "BLADEBURNER:Contracts:Retirement" },
      ],
    });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getTask(0)).toBeNull();
    expect(fake.ns.sleeve.getTask(1)).toMatchObject({
      type: "BLADEBURNER",
      actionType: "Contracts",
      actionName: "Bounty Hunter",
    });
    expect(fake.ns.sleeve.getTask(2)).toMatchObject({
      type: "BLADEBURNER",
      actionName: "Retirement",
    });
    // Driving a count below 1 stops the work at the next process call.
    fake.mutate.setSleeveWorld({
      contractCounts: { Tracking: 0, "Bounty Hunter": 0.5, Retirement: 1 },
    });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getTask(1)).toBeNull();
    expect(fake.ns.sleeve.getTask(2)).toMatchObject({
      type: "BLADEBURNER",
      actionName: "Retirement",
    });
  });

  it("synchronize adds 0.001/s at player int 0 and idles at sync 100", () => {
    const fake = setup({ sleeves: [{ shock: 0, sync: 40, task: "SYNCHRO" }] });
    fake.advanceSleeves(10);
    expect(fake.ns.sleeve.getSleeve(0).sync).toBeCloseTo(40.01, 12);
    fake.mutate.setSleeveState(0, { sync: 99.9995 });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getSleeve(0).sync).toBe(100);
    expect(fake.ns.sleeve.getTask(0)).toBeNull();
  });

  it("one infiltrator adds 0.5 to every contract per 60 s completion; two add 2 × 0.5/√2", () => {
    const counts = { Tracking: 1, "Bounty Hunter": 1, Retirement: 1 };
    const one = setup({
      inBladeburner: true,
      contractCounts: counts,
      sleeves: [{ shock: 0, task: "INFILTRATE" }],
    });
    one.advanceSleeves(61);
    expect(one.ns.bladeburner.getActionCountRemaining("Contracts", "Tracking")).toBeCloseTo(
      1.5,
      12,
    );
    const two = setup({
      inBladeburner: true,
      contractCounts: counts,
      sleeves: [
        { shock: 0, task: "INFILTRATE" },
        { shock: 0, task: "INFILTRATE" },
      ],
    });
    two.advanceSleeves(61);
    expect(two.ns.bladeburner.getActionCountRemaining("Contracts", "Retirement")).toBeCloseTo(
      1 + 2 * (0.5 / Math.SQRT2),
      12,
    );
  });

  it("leaving Bladeburner idles Bladeburner and infiltration work", () => {
    const fake = setup({
      inBladeburner: true,
      contractCounts: { Tracking: 5, "Bounty Hunter": 5, Retirement: 5 },
      sleeves: [
        { shock: 0, task: "INFILTRATE" },
        { shock: 0, task: "BLADEBURNER:General:Field Analysis" },
      ],
    });
    fake.mutate.setSleeveWorld({ inBladeburner: false });
    fake.advanceSleeves(1);
    expect(fake.ns.sleeve.getTask(0)).toBeNull();
    expect(fake.ns.sleeve.getTask(1)).toBeNull();
  });
});

describe("fake sleeve world: sleeve augmentations (Sleeve.ts(person):215-225, :348-400)", () => {
  const augs = [
    { name: "Augmented Targeting I", cost: 5e8 },
    { name: "Wired Reflexes", cost: 2e9 },
  ];

  it("lists purchasable augs regardless of shock but refuses the purchase at shock > 0", () => {
    const fake = setup({ sleeves: [{ shock: 12, purchasableAugs: augs }] });
    expect(fake.ns.sleeve.getSleevePurchasableAugs(0)).toEqual(augs);
    expect(fake.ns.sleeve.purchaseSleeveAug(0, "Augmented Targeting I")).toBe(false);
    expect(fake.peek.money()).toBe(1e15);
  });

  it("a purchase at shock 0 charges baseCost, removes the aug and resets the sleeve's exp", () => {
    const fake = setup({
      sleeves: [{ shock: 0, purchasableAugs: augs, skills: { dexterity: 80, agility: 80 } }],
    });
    expect(fake.ns.sleeve.purchaseSleeveAug(0, "Augmented Targeting I")).toBe(true);
    expect(fake.peek.money()).toBe(1e15 - 5e8);
    expect(fake.ns.sleeve.getSleevePurchasableAugs(0)).toEqual([augs[1]]);
    const skills = fake.ns.sleeve.getSleeve(0).skills;
    expect([skills.dexterity, skills.agility]).toEqual([1, 1]);
    expect(fake.ns.sleeve.purchaseSleeveAug(0, "Augmented Targeting I")).toBe(false);
  });

  it("refuses an unaffordable aug and throws on a name that is not an augmentation", () => {
    const fake = setup({ sleeves: [{ shock: 0, purchasableAugs: augs }] }, 1e9);
    expect(fake.ns.sleeve.purchaseSleeveAug(0, "Wired Reflexes")).toBe(false);
    expect(() => fake.ns.sleeve.purchaseSleeveAug(0, "Not An Aug")).toThrow(/augName/);
  });
});

describe("fake sleeve world: prestige and player view", () => {
  it("prestige resets shock to 100, sync to max(memory, 1), the city, exp and augs, and sets RECOVERY", () => {
    const fake = setup({
      sleeves: [
        {
          shock: 0,
          sync: 90,
          memory: 12,
          city: "Aevum",
          task: "CRIME:Mug",
          skills: { strength: 60 },
          purchasableAugs: [{ name: "Wired Reflexes", cost: 1 }],
        },
        { shock: 0, sync: 70, memory: 1, task: "SYNCHRO" },
      ],
    });
    fake.ns.sleeve.purchaseSleeveAug(0, "Wired Reflexes");
    fake.mutate.setResetInfo({ lastAugReset: 123_456, prestige: true });
    expect(fake.ns.getResetInfo().lastAugReset).toBe(123_456);
    const [first, second] = [fake.ns.sleeve.getSleeve(0), fake.ns.sleeve.getSleeve(1)];
    expect([first.shock, first.sync, first.city, first.skills.strength]).toEqual([
      100,
      12,
      "Sector-12",
      1,
    ]);
    expect([second.shock, second.sync]).toEqual([100, 1]);
    expect(fake.ns.sleeve.getTask(0)).toEqual({ type: "RECOVERY" });
    expect(fake.ns.sleeve.getTask(1)).toEqual({ type: "RECOVERY" });
    expect(fake.inspect().sleeves.sleeves[0]!.augmentations).toEqual([]);
  });

  it("getPlayer reports karma and adds The Covenant and member sleeve factions", () => {
    const fake = setup({
      karma: -120,
      covenantMember: true,
      factions: [{ name: "CyberSec", member: true, offers: ["hacking"] }],
    });
    const player = fake.ns.getPlayer();
    expect(player.karma).toBe(-120);
    expect([...player.factions].sort()).toEqual(["CyberSec", "The Covenant"]);
  });

  it("gang and Bladeburner reads follow the fixture and throw where the game throws", () => {
    const fake = setup({
      gangFaction: "Slum Snakes",
      inBladeburner: true,
      contractCounts: { Tracking: 30, "Bounty Hunter": 4, Retirement: 50 },
    });
    expect(fake.ns.gang.inGang()).toBe(true);
    expect(fake.ns.gang.getGangInformation().faction).toBe("Slum Snakes");
    expect(fake.ns.bladeburner.getActionCountRemaining("Contracts", "Bounty Hunter")).toBe(4);
    const none = setup();
    expect(none.ns.gang.inGang()).toBe(false);
    expect(() => none.ns.gang.getGangInformation()).toThrow(/gang/);
    expect(none.ns.bladeburner.inBladeburner()).toBe(false);
    expect(() => none.ns.bladeburner.getActionCountRemaining("Contracts", "Tracking")).toThrow(
      /Bladeburner/,
    );
    // Bladeburner and gang reads are not ns.sleeve calls.
    expect(fake.counters.sleeveCalls + none.counters.sleeveCalls).toBe(0);
  });

  it("an injected fault throws on the matching sleeve only, then the call works again", () => {
    const fake = setup({ sleeves: [{ shock: 0 }, { shock: 0 }] });
    fake.mutate.injectSleeveFault({ method: "getTask", sleeve: 1 });
    expect(fake.ns.sleeve.getTask(0)).toBeNull();
    expect(() => fake.ns.sleeve.getTask(1)).toThrow(/injected fault/);
    expect(fake.ns.sleeve.getTask(1)).toBeNull();
  });

  it("a player-set task shows through getTask and its TaskKey in inspect", () => {
    const fake = setup({
      factions: [{ name: "Sector-12", member: true, offers: ["hacking", "field", "security"] }],
      sleeves: [{ shock: 0 }, { shock: 0, task: "FACTION:Sector-12:field" }],
    });
    fake.mutate.setSleeveTask(0, "CRIME:Mug");
    expect(fake.ns.sleeve.getTask(0)).toEqual({
      type: "CRIME",
      crimeType: "Mug",
      cyclesWorked: 0,
      cyclesNeeded: 20,
      tasksCompleted: 0,
    });
    expect(fake.inspect().sleeves.sleeves.map((s) => s.task)).toEqual([
      "CRIME:Mug",
      "FACTION:Sector-12:field",
    ]);
    expect(() => fake.mutate.setSleeveTask(0, "FACTION:Sector-12:hacking")).toThrow(
      /already works/,
    );
  });
});
