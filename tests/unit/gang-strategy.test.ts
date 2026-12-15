import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import { decideGang } from "../../packages/suite/src/gang/strategy.ts";
import {
  GANG_TASK_STATS,
  type GangMemberInfo,
  type GangMemberObservation,
  type GangObservation,
} from "../../packages/suite/src/gang/types.ts";

function member(name: string, task = "Unassigned", overrides: Partial<GangMemberObservation> = {}): GangMemberObservation {
  const base: GangMemberInfo = {
    name,
    task,
    earnedRespect: 10,
    hack: 100,
    str: 10,
    def: 10,
    dex: 10,
    agi: 10,
    cha: 10,
    hack_exp: 0,
    str_exp: 0,
    def_exp: 0,
    dex_exp: 0,
    agi_exp: 0,
    cha_exp: 0,
    hack_mult: 1,
    str_mult: 1,
    def_mult: 1,
    dex_mult: 1,
    agi_mult: 1,
    cha_mult: 1,
    hack_asc_mult: 1,
    str_asc_mult: 1,
    def_asc_mult: 1,
    dex_asc_mult: 1,
    agi_asc_mult: 1,
    cha_asc_mult: 1,
    hack_asc_points: 0,
    str_asc_points: 0,
    def_asc_points: 0,
    dex_asc_points: 0,
    agi_asc_points: 0,
    cha_asc_points: 0,
    upgrades: [],
    augmentations: [],
    respectGain: 0,
    wantedLevelGain: 0,
    moneyGain: 0,
    expGain: null,
  };
  return { ...base, ascensionResult: null, ...overrides };
}

function observation(overrides: Partial<Extract<GangObservation, { kind: "available" }>> = {}): Extract<GangObservation, { kind: "available" }> {
  return {
    kind: "available",
    at: 0,
    money: 1_000_000_000,
    faction: "Slum Snakes",
    isHacking: true,
    respect: 1000,
    wanted: 10,
    wantedPenalty: 1000 / 1010,
    territory: 0.2,
    power: 10,
    respectGainRate: 0,
    moneyGainRate: 0,
    territoryWarfareEngaged: false,
    canRecruit: false,
    recruitsAvailable: 0,
    respectForNextRecruit: 25,
    equipmentCostMult: 1,
    members: [member("A")],
    tasks: {
      Ransomware: GANG_TASK_STATS["Ransomware"]!,
      "Ethical Hacking": GANG_TASK_STATS["Ethical Hacking"]!,
      "Territory Warfare": GANG_TASK_STATS["Territory Warfare"]!,
    },
    equipment: {
      "Baseball Bat": {
        name: "Baseball Bat",
        cost: 1e6,
        type: "Weapon",
        stats: { str: 1.04, def: 1.04 },
      },
    },
    ...overrides,
  };
}

describe("gang strategy", () => {
  it("recruits available members up to maxMembers with unique names", () => {
    const obs = observation({
      respect: 1000,
      recruitsAvailable: 4,
      members: [member("Gang-1")],
    });
    const decision = decideGang(obs, { ...DEFAULTS.gang, maxMembers: 4 });
    expect(decision.recruit.map((r) => r.name)).toEqual(["Gang-2", "Gang-3", "Gang-4"]);
  });

  it("assigns territory warfare while below target and engages warfare, then disengages above target", () => {
    const below = decideGang(observation({ territory: 0.2 }), {
      ...DEFAULTS.gang,
      territoryTarget: 0.5,
      aggressiveness: "aggressive",
      equipmentEnabled: false,
    });
    expect(below.warfare?.engage).toBe(true);
    expect(below.taskChanges.some((t) => t.task === "Territory Warfare")).toBe(true);
    expect(below.taskChanges.find((t) => t.task === "Territory Warfare")?.reason).toMatch(/below|< target/);

    const above = decideGang(
      observation({ territory: 0.6, territoryWarfareEngaged: true, members: [member("A", "Territory Warfare")] }),
      { ...DEFAULTS.gang, territoryTarget: 0.5, equipmentEnabled: false },
    );
    expect(above.warfare?.engage).toBe(false);
    expect(above.taskChanges.some((t) => t.task === "Territory Warfare")).toBe(false);
  });

  it("uses aggressiveness to change the task profile and warfare share", () => {
    const members = [member("A"), member("B"), member("C"), member("D")];
    const conservative = decideGang(
      observation({ members, territory: 0.1 }),
      { ...DEFAULTS.gang, aggressiveness: "conservative", equipmentEnabled: false },
    );
    const aggressive = decideGang(
      observation({ members, territory: 0.1 }),
      { ...DEFAULTS.gang, aggressiveness: "aggressive", equipmentEnabled: false },
    );
    const conWarriors = conservative.taskChanges.filter((t) => t.task === "Territory Warfare").length;
    const aggWarriors = aggressive.taskChanges.filter((t) => t.task === "Territory Warfare").length;
    expect(conWarriors).toBe(1);
    expect(aggWarriors).toBe(3);
  });

  it("ascends only when gain meets threshold and respect cost is within the configured share", () => {
    const ascensionResult = {
      respect: 20,
      hack: 1.3,
      str: 1,
      def: 1,
      dex: 1,
      agi: 1,
      cha: 1,
    };
    const gainOk = decideGang(
      observation({
        members: [member("A", "Ransomware", { earnedRespect: 20, ascensionResult })],
      }),
      { ...DEFAULTS.gang, ascendMinGain: 1.25, ascendMaxRespectShare: 0.1, equipmentEnabled: false },
    );
    expect(gainOk.ascensions.map((a) => a.member)).toEqual(["A"]);

    const tooExpensive = decideGang(
      observation({
        respect: 100,
        members: [member("A", "Ransomware", { earnedRespect: 20, ascensionResult })],
      }),
      { ...DEFAULTS.gang, ascendMinGain: 1.25, ascendMaxRespectShare: 0.1, equipmentEnabled: false },
    );
    expect(tooExpensive.ascensions).toEqual([]);

    const tooSmall = decideGang(
      observation({
        members: [
          member("A", "Ransomware", { earnedRespect: 20, ascensionResult: { ...ascensionResult, hack: 1.2 } }),
        ],
      }),
      { ...DEFAULTS.gang, ascendMinGain: 1.25, ascendMaxRespectShare: 0.1, equipmentEnabled: false },
    );
    expect(tooSmall.ascensions).toEqual([]);
  });

  it("buys equipment cheapest first within reserve, cap and maxBuysPerCycle", () => {
    const obs = observation({
      money: 110_000_000,
      members: [member("A"), member("B")],
      equipment: {
        Cheap: { name: "Cheap", cost: 1_000_000, type: "Weapon", stats: { str: 1.1 } },
        Pricy: { name: "Pricy", cost: 100_000_000, type: "Weapon", stats: { str: 1.2 } },
        Free: { name: "Free", cost: 0, type: "Rootkit", stats: { hack: 1.05 } },
      },
    });
    const cfg = {
      ...DEFAULTS.gang,
      reserve: 10_000_000,
      maxSpendShare: 0.25,
      maxBuysPerCycle: 2,
    };
    // cap = 0.25 * 100m = 25m; Pricy cannot fit, Free + Cheap can; only 2 buys max.
    const decision = decideGang(obs, cfg);
    expect(decision.equipmentPurchases).toHaveLength(2);
    expect(decision.equipmentPurchases.every((p) => p.cost <= 25_000_000)).toBe(true);
    expect(decision.equipmentPurchases.reduce((s, p) => s + p.cost, 0)).toBeLessThanOrEqual(25_000_000);
    expect(decision.equipmentPurchases[0]?.cost).toBe(0);
  });

  it("returns no actions when observation is unavailable", () => {
    const decision = decideGang({ kind: "unavailable", at: 0, reason: "not in a gang" }, DEFAULTS.gang);
    expect(decision.taskChanges).toEqual([]);
    expect(decision.recruit).toEqual([]);
    expect(decision.reason).toBe("not in a gang");
  });
});
