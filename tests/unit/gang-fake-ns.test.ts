import { describe, expect, it } from "vitest";
import { GANG_EQUIPMENT, GANG_TASK_STATS } from "../../packages/suite/src/gang/types.ts";
import { createFakeNs, UnmockedNsCall, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withGangWorld, type FixtureGangWorld } from "../../packages/suite/src/testing/fixtures.ts";

function setup(world: Partial<FixtureGangWorld> = {}): FakeNsHandle {
  const fixture = withGangWorld(loadBn1Fixture("fresh"), {
    faction: "Slum Snakes",
    isHacking: true,
    respect: 1000,
    wanted: 1,
    territory: 0.2,
    power: 3,
    members: [
      { name: "A", task: "Ransomware", skills: { hack: 50 } },
      { name: "B", task: "Ethical Hacking", skills: { hack: 50 } },
      { name: "C", task: "Ransomware", skills: { hack: 50 } },
    ],
    ...world,
  });
  return createFakeNs({ fixture });
}

describe("fake gang world", () => {
  it("reports no gang and throws the game error when absent", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("fresh") });
    expect(fake.ns.gang.inGang()).toBe(false);
    expect(() => fake.ns.gang.getGangInformation()).toThrow(/You must have a gang/);
    expect(() => fake.ns.gang.getMemberNames()).toThrow(/You must have a gang/);
  });

  it("exposes info, valid task list, member info and recruitment thresholds", () => {
    const fake = setup();
    expect(fake.ns.gang.inGang()).toBe(true);
    const info = fake.ns.gang.getGangInformation();
    expect(info.faction).toBe("Slum Snakes");
    expect(info.isHacking).toBe(true);
    expect(info.respect).toBe(1000);
    expect(info.territory).toBeCloseTo(0.2, 12);
    expect(info.respectForNextRecruit).toBe(5);
    const names = fake.ns.gang.getTaskNames();
    expect(names[0]).toBe("Unassigned");
    expect(names).toContain("Ransomware");
    expect(names).toContain("Territory Warfare");
    expect(names).not.toContain("Mug People");
    const member = fake.ns.gang.getMemberInformation("A");
    expect(member.name).toBe("A");
    expect(member.task).toBe("Ransomware");
    expect(member.hack).toBe(50);
    expect(member.respectGain).toBeGreaterThan(0);
    expect(fake.ns.gang.getTaskStats("Ransomware")).toEqual(GANG_TASK_STATS["Ransomware"]);
    expect(() => fake.ns.gang.getTaskStats("No Such Task")).toThrow(/Invalid task/);
  });

  it("recruits up to the respect threshold and applies member/task/equipment writes", () => {
    const fake = setup({ members: [{ name: "A" }, { name: "B" }, { name: "C" }], respect: 25 });
    expect(fake.ns.gang.getRecruitsAvailable()).toBe(2);
    expect(fake.ns.gang.canRecruitMember()).toBe(true);
    expect(fake.ns.gang.recruitMember("D")).toBe(true);
    expect(fake.ns.gang.recruitMember("D")).toBe(false);
    expect(fake.ns.gang.getMemberNames()).toEqual(["A", "B", "C", "D"]);
    expect(fake.ns.gang.setMemberTask("A", "Ransomware")).toBe(true);
    expect(fake.ns.gang.getMemberInformation("A").task).toBe("Ransomware");
    expect(fake.ns.gang.setMemberTask("A", "Not A Task")).toBe(false);
    expect(fake.ns.gang.getMemberInformation("A").task).toBe("Unassigned");

    fake.mutate.setMoney(1e12);
    expect(fake.ns.gang.getEquipmentType("Baseball Bat")).toBe("Weapon");
    expect(fake.ns.gang.getEquipmentStats("Baseball Bat")).toEqual(GANG_EQUIPMENT["Baseball Bat"]!.stats);
    const before = fake.peek.money();
    expect(fake.ns.gang.purchaseEquipment("A", "Baseball Bat")).toBe(true);
    expect(fake.peek.money()).toBeLessThan(before);
    expect(fake.ns.gang.getMemberInformation("A").upgrades).toEqual(["Baseball Bat"]);
    expect(fake.ns.gang.purchaseEquipment("A", "Baseball Bat")).toBe(false);
    expect(fake.ns.gang.getMemberInformation("A").str_mult).toBeGreaterThan(1);
  });

  it("computes ascension and keeps augmentations while clearing ordinary upgrades", () => {
    const fake = setup({
      members: [
        {
          name: "A",
          task: "Ransomware",
          earnedRespect: 10,
          skills: { hack: 100, str: 100 },
          upgrades: ["Baseball Bat"],
          augmentations: ["BitWire"],
        },
      ],
      respect: 5000,
    });
    const result = fake.ns.gang.getAscensionResult("A");
    expect(result).not.toBeNull();
    expect(result!.hack).toBeGreaterThan(1);
    const descended = fake.ns.gang.ascendMember("A");
    expect(descended).not.toBeUndefined();
    const member = fake.ns.gang.getMemberInformation("A");
    expect(member.upgrades).toEqual([]);
    expect(member.augmentations).toEqual(["BitWire"]);
    expect(member.hack_asc_points).toBeGreaterThan(0);
    expect(fake.ns.gang.getGangInformation().respect).toBeCloseTo(4990, 6);
  });

  it("models territory warfare, money/respect and member exp over simulated cycles", () => {
    const fake = setup({ power: 10, territory: 0.2, territoryWarfareEngaged: true });
    fake.ns.gang.setMemberTask("A", "Ransomware");
    fake.ns.gang.setMemberTask("B", "Territory Warfare");
    fake.ns.gang.setMemberTask("C", "Ransomware");
    const before = fake.ns.gang.getGangInformation();
    const expBefore = fake.ns.gang.getMemberInformation("A").hack_exp;
    fake.advanceGang(60);
    const after = fake.ns.gang.getGangInformation();
    expect(after.respect).toBeGreaterThan(before.respect);
    expect(fake.peek.money()).toBeGreaterThan(0);
    expect(fake.ns.gang.getMemberInformation("A").hack_exp).toBeGreaterThan(expBefore);
    expect(after.territory).toBeGreaterThan(0);
    fake.ns.gang.setTerritoryWarfare(false);
    expect(fake.ns.gang.getGangInformation().territoryWarfareEngaged).toBe(false);
  });

  it("still rejects methods outside the implemented surface", () => {
    const fake = setup();
    const gang = fake.ns.gang as unknown as Record<string, unknown>;
    expect("createGang" in gang).toBe(false);
    expect(() => gang["createGang"]).toThrow(UnmockedNsCall);
  });
});
