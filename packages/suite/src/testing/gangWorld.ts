/**
 * Deterministic fake gang world for A6 tests and simulations.
 *
 * Models the v3.0.1 Gang surface the suite uses: recruitment thresholds,
 * member skills from experience, task stats, equipment purchases, ascension,
 * territory warfare and a compact process model for long simulated runs.
 * Errors mirror the game (invalid member/task/equipment throws or returns
 * false as documented); unknown gang methods still throw UnmockedNsCall.
 */
import {
  GANG_CONSTANTS,
  GANG_EQUIPMENT,
  GANG_TASK_STATS,
  GANG_TASK_ORDER,
  GANG_UNASSIGNED,
  type GangEquipmentStats,
  type GangGenInfo,
  type GangMemberAscension,
  type GangMemberInfo,
  type GangPort,
  type GangTaskStats,
} from "../gang/types.ts";
import {
  ascensionMult,
  ascensionPointsGain,
  ascensionResult,
  canAscend,
  gangDiscount,
  gangExpGain,
  gangMoneyGain,
  gangRespectGain,
  gangSkillFromExp,
  gangWantedGain,
  memberPower,
  recruitsAvailable,
  respectForNextRecruit,
} from "../gang/rules.ts";
import type { FixtureGangMember, FixtureGangWorld, FixtureRivalGang } from "./fixtures.ts";

type SkillKey = "hack" | "str" | "def" | "dex" | "agi" | "cha";
const SKILLS: readonly SkillKey[] = ["hack", "str", "def", "dex", "agi", "cha"];
const DEFAULT_RIVALS: readonly FixtureRivalGang[] = [
  { name: "Tetrads", power: 1, territory: 1 / 7 },
  { name: "The Syndicate", power: 1, territory: 1 / 7 },
  { name: "The Dark Army", power: 1, territory: 1 / 7 },
  { name: "Speakers for the Dead", power: 1, territory: 1 / 7 },
  { name: "NiteSec", power: 1, territory: 1 / 7 },
  { name: "The Black Hand", power: 1, territory: 1 / 7 },
];

interface GangMemberState {
  name: string;
  task: string;
  earnedRespect: number;
  exp: Record<SkillKey, number>;
  upgrades: string[];
  augmentations: string[];
  ascPoints: Record<SkillKey, number>;
}

interface GangState {
  faction: string | null;
  isHacking: boolean;
  respect: number;
  wanted: number;
  territory: number;
  power: number;
  territoryWarfareEngaged: boolean;
  members: GangMemberState[];
  rivals: FixtureRivalGang[];
}

export interface GangWorldDeps {
  money(): number;
  lose(amount: number): void;
  gain(amount: number): void;
  recordPurchase(method: string, what: string, cost: number): void;
  now(): number;
}

function makeRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function expForSkill(level: number, mult: number): number {
  if (level <= GANG_CONSTANTS.minimumSkill) {
    return 0;
  }
  const value = Math.exp((level / mult + GANG_CONSTANTS.skillLogSubtract) / GANG_CONSTANTS.skillLogFactor);
  return Math.max(0, value - GANG_CONSTANTS.skillLogOffset);
}

function newMember(spec: FixtureGangMember): GangMemberState {
  const exp = {} as Record<SkillKey, number>;
  const ascPoints = {} as Record<SkillKey, number>;
  for (const skill of SKILLS) {
    exp[skill] = expForSkill(spec.skills?.[skill] ?? 1, 1);
    ascPoints[skill] = spec.ascPoints?.[skill] ?? 0;
  }
  return {
    name: spec.name,
    task: spec.task ?? GANG_UNASSIGNED,
    earnedRespect: spec.earnedRespect ?? 0,
    exp,
    upgrades: [...(spec.upgrades ?? [])],
    augmentations: [...(spec.augmentations ?? [])],
    ascPoints,
  };
}

function newState(seed: FixtureGangWorld | undefined, fallbackFaction: string | null): GangState {
  return {
    faction: seed?.faction !== undefined ? seed.faction : fallbackFaction,
    isHacking: seed?.isHacking ?? false,
    respect: seed?.respect ?? 0,
    wanted: seed?.wanted ?? 0,
    territory: seed?.territory ?? 1 / 7,
    power: seed?.power ?? 1,
    territoryWarfareEngaged: seed?.territoryWarfareEngaged ?? false,
    members: (seed?.members ?? []).map(newMember),
    rivals: (seed?.rivals ?? DEFAULT_RIVALS).map((r) => ({ ...r })),
  };
}

export function createGangWorld(
  seed: FixtureGangWorld | undefined,
  fallbackFaction: string | null,
  deps: GangWorldDeps,
) {
  let state = newState(seed, fallbackFaction);
  let rng = makeRng(seed?.rngSeed ?? 12345);
  const calls: { method: string; args: unknown[] }[] = [];
  const faults: { method: string; remaining: number; message?: string }[] = [];
  const writes: { method: string; args: unknown[]; result: unknown }[] = [];

  const assertGang = (method: string): void => {
    if (state.faction === null) {
      throw new Error(`gang.${method}: You must have a gang to use this API.`);
    }
  };
  const findMember = (method: string, name: string): GangMemberState => {
    assertGang(method);
    const member = state.members.find((m) => m.name === name);
    if (member === undefined) {
      throw new Error(`gang.${method}: Invalid gang member: '${name}'`);
    }
    return member;
  };
  const taskByName = (method: string, name: string): GangTaskStats => {
    assertGang(method);
    const task = GANG_TASK_STATS[name];
    if (task === undefined) {
      throw new Error(`gang.${method}: Invalid task: '${name}'`);
    }
    return task;
  };
  const availableTaskNames = (): string[] => {
    const names = GANG_TASK_ORDER.filter((name) => {
      if (name === GANG_UNASSIGNED) {
        return false;
      }
      const task = GANG_TASK_STATS[name]!;
      return state.isHacking === task.isHacking || !state.isHacking === task.isCombat;
    });
    return [GANG_UNASSIGNED, ...names];
  };
  const equipMult = (member: GangMemberState): Record<SkillKey, number> => {
    const out: Record<SkillKey, number> = {
      hack: 1,
      str: 1,
      def: 1,
      dex: 1,
      agi: 1,
      cha: 1,
    };
    for (const name of [...member.upgrades, ...member.augmentations]) {
      const equip = GANG_EQUIPMENT[name];
      if (equip === undefined) {
        continue;
      }
      for (const skill of SKILLS) {
        const stat = equip.stats[skill];
        if (stat !== undefined) {
          out[skill] *= stat;
        }
      }
    }
    return out;
  };
  const memberSkills = (member: GangMemberState): Record<SkillKey, number> => {
    const mult = equipMult(member);
    const skills = {} as Record<SkillKey, number>;
    for (const skill of SKILLS) {
      skills[skill] = gangSkillFromExp(
        member.exp[skill],
        mult[skill] * ascensionMult(member.ascPoints[skill]),
      );
    }
    return skills;
  };
  const wantedPenalty = (): number => {
    const total = state.respect + state.wanted;
    return total > 0 ? state.respect / total : 0;
  };
  const formulaState = () => ({
    respect: state.respect,
    wanted: state.wanted,
    territory: state.territory,
  });
  const memberInfo = (member: GangMemberState): GangMemberInfo => {
    const skills = memberSkills(member);
    const mult = equipMult(member);
    const asc = (skill: SkillKey): number => ascensionMult(member.ascPoints[skill]);
    const task = GANG_TASK_STATS[member.task] ?? GANG_TASK_STATS[GANG_UNASSIGNED]!;
    const rateState = formulaState();
    const base = {
      name: member.name,
      task: member.task,
      earnedRespect: member.earnedRespect,
      hack: skills.hack,
      str: skills.str,
      def: skills.def,
      dex: skills.dex,
      agi: skills.agi,
      cha: skills.cha,
      hack_exp: member.exp.hack,
      str_exp: member.exp.str,
      def_exp: member.exp.def,
      dex_exp: member.exp.dex,
      agi_exp: member.exp.agi,
      cha_exp: member.exp.cha,
      hack_mult: mult.hack,
      str_mult: mult.str,
      def_mult: mult.def,
      dex_mult: mult.dex,
      agi_mult: mult.agi,
      cha_mult: mult.cha,
      hack_asc_mult: asc("hack"),
      str_asc_mult: asc("str"),
      def_asc_mult: asc("def"),
      dex_asc_mult: asc("dex"),
      agi_asc_mult: asc("agi"),
      cha_asc_mult: asc("cha"),
      hack_asc_points: member.ascPoints.hack,
      str_asc_points: member.ascPoints.str,
      def_asc_points: member.ascPoints.def,
      dex_asc_points: member.ascPoints.dex,
      agi_asc_points: member.ascPoints.agi,
      cha_asc_points: member.ascPoints.cha,
      upgrades: [...member.upgrades],
      augmentations: [...member.augmentations],
      respectGain: gangRespectGain(task, skills, rateState),
      wantedLevelGain: gangWantedGain(task, skills, rateState),
      moneyGain: gangMoneyGain(task, skills, rateState),
      expGain: null,
    };
    return { ...base, expGain: gangExpGain(task, base) };
  };

  const rawGang: GangPort = {
    inGang: (): boolean => {
      calls.push({ method: "inGang", args: [] });
      return state.faction !== null;
    },
    getGangInformation: (): GangGenInfo => {
      assertGang("getGangInformation");
      calls.push({ method: "getGangInformation", args: [] });
      const infos = state.members.map(memberInfo);
      const respectRate = infos.reduce((sum, m) => sum + m.respectGain, 0);
      const moneyRate = infos.reduce((sum, m) => sum + m.moneyGain, 0);
      const wantedRate = infos.reduce((sum, m) => sum + m.wantedLevelGain, 0);
      const discount = gangDiscount(state.respect, state.power);
      return {
        faction: state.faction!,
        isHacking: state.isHacking,
        moneyGainRate: moneyRate,
        power: state.power,
        respect: state.respect,
        respectGainRate: respectRate,
        respectForNextRecruit: respectForNextRecruit(state.members.length),
        territory: state.territory,
        territoryClashChance: state.territoryWarfareEngaged ? 1 : 0,
        territoryWarfareEngaged: state.territoryWarfareEngaged,
        wantedLevel: state.wanted,
        wantedLevelGainRate: wantedRate,
        wantedPenalty: wantedPenalty(),
        equipmentCostMult: 1 / discount,
      };
    },
    getMemberNames: (): string[] => {
      assertGang("getMemberNames");
      calls.push({ method: "getMemberNames", args: [] });
      return state.members.map((m) => m.name);
    },
    getMemberInformation: (name: string): GangMemberInfo => {
      const member = findMember("getMemberInformation", name);
      calls.push({ method: "getMemberInformation", args: [name] });
      return memberInfo(member);
    },
    canRecruitMember: (): boolean => {
      assertGang("canRecruitMember");
      calls.push({ method: "canRecruitMember", args: [] });
      return recruitsAvailable(state.members.length, state.respect) > 0;
    },
    getRecruitsAvailable: (): number => {
      assertGang("getRecruitsAvailable");
      calls.push({ method: "getRecruitsAvailable", args: [] });
      return recruitsAvailable(state.members.length, state.respect);
    },
    respectForNextRecruit: (): number => {
      assertGang("respectForNextRecruit");
      calls.push({ method: "respectForNextRecruit", args: [] });
      return respectForNextRecruit(state.members.length);
    },
    recruitMember: (name: string): boolean => {
      assertGang("recruitMember");
      calls.push({ method: "recruitMember", args: [name] });
      if (name === "" || state.members.some((m) => m.name === name)) {
        writes.push({ method: "recruitMember", args: [name], result: false });
        return false;
      }
      if (recruitsAvailable(state.members.length, state.respect) <= 0) {
        writes.push({ method: "recruitMember", args: [name], result: false });
        return false;
      }
      state.members.push(newMember({ name }));
      writes.push({ method: "recruitMember", args: [name], result: true });
      return true;
    },
    getTaskNames: (): string[] => {
      assertGang("getTaskNames");
      calls.push({ method: "getTaskNames", args: [] });
      return availableTaskNames();
    },
    setMemberTask: (memberName: string, taskName: string): boolean => {
      const member = findMember("setMemberTask", memberName);
      calls.push({ method: "setMemberTask", args: [memberName, taskName] });
      if (!availableTaskNames().includes(taskName) || taskName === GANG_UNASSIGNED) {
        member.task = GANG_UNASSIGNED;
        writes.push({ method: "setMemberTask", args: [memberName, taskName], result: false });
        return false;
      }
      member.task = taskName;
      writes.push({ method: "setMemberTask", args: [memberName, taskName], result: true });
      return true;
    },
    getTaskStats: (name: string): GangTaskStats => {
      const task = taskByName("getTaskStats", name);
      calls.push({ method: "getTaskStats", args: [name] });
      return structuredClone(task);
    },
    getEquipmentNames: (): string[] => {
      assertGang("getEquipmentNames");
      calls.push({ method: "getEquipmentNames", args: [] });
      return Object.keys(GANG_EQUIPMENT);
    },
    getEquipmentCost: (equipName: string): number => {
      assertGang("getEquipmentCost");
      calls.push({ method: "getEquipmentCost", args: [equipName] });
      const equip = GANG_EQUIPMENT[equipName];
      if (equip === undefined) {
        return Number.POSITIVE_INFINITY;
      }
      return equip.cost / gangDiscount(state.respect, state.power);
    },
    getEquipmentType: (equipName: string): string => {
      assertGang("getEquipmentType");
      calls.push({ method: "getEquipmentType", args: [equipName] });
      return GANG_EQUIPMENT[equipName]?.type ?? "";
    },
    getEquipmentStats: (equipName: string): GangEquipmentStats => {
      assertGang("getEquipmentStats");
      calls.push({ method: "getEquipmentStats", args: [equipName] });
      const equip = GANG_EQUIPMENT[equipName];
      if (equip === undefined) {
        throw new Error(`gang.getEquipmentStats: Invalid equipment: ${equipName}`);
      }
      return { ...equip.stats };
    },
    purchaseEquipment: (memberName: string, equipName: string): boolean => {
      const member = findMember("purchaseEquipment", memberName);
      calls.push({ method: "purchaseEquipment", args: [memberName, equipName] });
      const equip = GANG_EQUIPMENT[equipName];
      if (equip === undefined) {
        writes.push({ method: "purchaseEquipment", args: [memberName, equipName], result: false });
        return false;
      }
      if (member.upgrades.includes(equipName) || member.augmentations.includes(equipName)) {
        writes.push({ method: "purchaseEquipment", args: [memberName, equipName], result: false });
        return false;
      }
      const cost = equip.cost / gangDiscount(state.respect, state.power);
      if (!Number.isFinite(cost) || deps.money() < cost) {
        writes.push({ method: "purchaseEquipment", args: [memberName, equipName], result: false });
        return false;
      }
      deps.lose(cost);
      if (equip.type === "Augmentation") {
        member.augmentations.push(equipName);
      } else {
        member.upgrades.push(equipName);
      }
      deps.recordPurchase("gang.purchaseEquipment", `${memberName}: ${equipName}`, cost);
      writes.push({ method: "purchaseEquipment", args: [memberName, equipName], result: true });
      return true;
    },
    ascendMember: (memberName: string): GangMemberAscension | undefined => {
      const member = findMember("ascendMember", memberName);
      calls.push({ method: "ascendMember", args: [memberName] });
      const info = memberInfo(member);
      if (!canAscend(info)) {
        writes.push({ method: "ascendMember", args: [memberName], result: undefined });
        return undefined;
      }
      const result = ascensionResult(info);
      for (const skill of SKILLS) {
        member.ascPoints[skill] += ascensionPointsGain(member.exp[skill]);
        member.exp[skill] = 0;
      }
      member.upgrades = [];
      member.earnedRespect = 0;
      state.respect = Math.max(1, state.respect - result.respect);
      writes.push({ method: "ascendMember", args: [memberName], result });
      return result;
    },
    getAscensionResult: (memberName: string): GangMemberAscension | undefined => {
      const member = findMember("getAscensionResult", memberName);
      calls.push({ method: "getAscensionResult", args: [memberName] });
      const info = memberInfo(member);
      return canAscend(info) ? ascensionResult(info) : undefined;
    },
    setTerritoryWarfare: (engage: boolean): void => {
      assertGang("setTerritoryWarfare");
      calls.push({ method: "setTerritoryWarfare", args: [engage] });
      state.territoryWarfareEngaged = Boolean(engage);
      writes.push({ method: "setTerritoryWarfare", args: [engage], result: undefined });
    },
  };

  const gang = {} as GangPort;
  for (const key of Object.keys(rawGang) as (keyof GangPort)[]) {
    (gang as unknown as Record<string, (...args: unknown[]) => unknown>)[key] = (
      ...args: unknown[]
    ): unknown => {
      const method = `gang.${key}`;
      const fault = faults.find((entry) => entry.method === method && entry.remaining > 0);
      if (fault !== undefined) {
        fault.remaining -= 1;
        throw new Error(fault.message ?? `${method} injected fault`);
      }
      return (rawGang[key] as (...a: unknown[]) => unknown)(...args);
    };
  }

  const processCycles = (cycles: number): void => {
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      const infos = state.members.map(memberInfo);
      let respectGain = 0;
      let moneyGain = 0;
      let wantedGain = 0;
      let justice = 0;
      for (let i = 0; i < state.members.length; i += 1) {
        const member = state.members[i]!;
        const info = infos[i]!;
        respectGain += info.respectGain;
        moneyGain += info.moneyGain;
        wantedGain += info.wantedLevelGain;
        member.earnedRespect += info.respectGain;
        if (GANG_TASK_STATS[member.task]?.baseWanted !== undefined && GANG_TASK_STATS[member.task]!.baseWanted < 0) {
          justice += 1;
        }
        if (info.expGain !== null) {
          member.exp.hack += info.expGain.hack_exp;
          member.exp.str += info.expGain.str_exp;
          member.exp.def += info.expGain.def_exp;
          member.exp.dex += info.expGain.dex_exp;
          member.exp.agi += info.expGain.agi_exp;
          member.exp.cha += info.expGain.cha_exp;
        }
      }
      state.respect += respectGain;
      deps.gain(moneyGain);
      const newWanted = (state.wanted + wantedGain) * (1 - justice * 0.001);
      if (newWanted < 1 || (wantedGain <= 0 && newWanted > state.wanted)) {
        state.wanted = 1;
      } else {
        state.wanted = newWanted;
      }
      if ((cycle + 1) % GANG_CONSTANTS.cyclesPerTerritoryUpdate === 0) {
        territoryUpdate();
      }
    }
  };

  const territoryUpdate = (): void => {
    let warfarePower = 0;
    for (const member of state.members) {
      if (member.task !== "Territory Warfare") {
        continue;
      }
      warfarePower += memberPower(memberInfo(member));
    }
    state.power +=
      GANG_CONSTANTS.powerGainFactor *
      Math.max(GANG_CONSTANTS.powerTerritoryFloor, state.territory) *
      warfarePower;
    if (!state.territoryWarfareEngaged) {
      return;
    }
    for (const rival of state.rivals) {
      if (rival.territory <= 0) {
        continue;
      }
      const chance = state.power / (state.power + rival.power);
      const powerBonus = Math.max(1, 1 + Math.log(state.power / rival.power) / Math.log(50));
      if (rng() < chance) {
        const gain = Math.min(rival.territory, powerBonus * 0.0001 * (rng() + 0.5));
        state.territory += gain;
        rival.territory -= gain;
        rival.power *= 1 / 1.01;
      } else {
        const loss = Math.min(state.territory, powerBonus * 0.0001 * (rng() + 0.5));
        state.territory -= loss;
        rival.territory += loss;
        state.power *= 1 / 1.008;
      }
    }
    const total = state.territory + state.rivals.reduce((sum, r) => sum + r.territory, 0);
    if (total > 0) {
      state.territory /= total;
      for (const rival of state.rivals) {
        rival.territory /= total;
      }
    }
  };

  const advanceGang = (seconds: number): void => {
    const cycles = Math.max(0, Math.round(seconds * GANG_CONSTANTS.cyclesPerSecond));
    processCycles(cycles);
  };

  const mutate = {
    setGangWorld: (patch: Partial<FixtureGangWorld>): void => {
      if ("faction" in patch) state.faction = patch.faction ?? null;
      if (patch.isHacking !== undefined) state.isHacking = patch.isHacking;
      if (patch.respect !== undefined) state.respect = patch.respect;
      if (patch.wanted !== undefined) state.wanted = patch.wanted;
      if (patch.territory !== undefined) state.territory = patch.territory;
      if (patch.power !== undefined) state.power = patch.power;
      if (patch.territoryWarfareEngaged !== undefined) {
        state.territoryWarfareEngaged = patch.territoryWarfareEngaged;
      }
      if (patch.members !== undefined) state.members = patch.members.map(newMember);
      if (patch.rivals !== undefined) state.rivals = patch.rivals.map((r) => ({ ...r }));
      if (patch.rngSeed !== undefined) rng = makeRng(patch.rngSeed);
    },
    setFaction: (faction: string | null): void => {
      state.faction = faction;
    },
    setGangMembers: (members: readonly FixtureGangMember[]): void => {
      state.members = members.map(newMember);
    },
    setMemberTask: (member: string, task: string): void => {
      const target = state.members.find((m) => m.name === member);
      if (target === undefined) {
        throw new Error(`fake gang world: no member ${member}`);
      }
      target.task = task;
    },
    advanceGang,
    injectGangFault: (fault: { method: string; message?: string; times?: number }): void => {
      const method = fault.method.startsWith("gang.") ? fault.method : `gang.${fault.method}`;
      faults.push({ method, remaining: fault.times ?? 1, ...(fault.message === undefined ? {} : { message: fault.message }) });
    },
  };

  const inspect = () => ({
    faction: state.faction,
    isHacking: state.isHacking,
    respect: state.respect,
    wanted: state.wanted,
    territory: state.territory,
    power: state.power,
    territoryWarfareEngaged: state.territoryWarfareEngaged,
    members: state.members.map((m) => ({
      name: m.name,
      task: m.task,
      earnedRespect: m.earnedRespect,
      upgrades: [...m.upgrades],
      augmentations: [...m.augmentations],
    })),
    rivals: state.rivals.map((r) => ({ ...r })),
    writes: writes.map((w) => ({ ...w, args: [...w.args] })),
    calls: calls.map((c) => ({ ...c, args: [...c.args] })),
  });

  return { gang, mutate, inspect, advanceGang, now: deps.now };
}
