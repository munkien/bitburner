/**
 * Gang (A6) types and game-rule tables transcribed from Bitburner v3.0.1
 * (`/home/munkien/.local/share/bitburner-src-3.0.1/src/Gang/`).
 *
 * The task/equipment tables and formula constants are game rules, not tunables.
 * Any operator tunable lives in `config.gang`.
 *
 * @c1-allow-thresholds — this file is the cited game-rule table; module logic
 * reads these names instead of repeating literals.
 */
import type { GangAggressiveness } from "../config/types.ts";

export type { GangAggressiveness };

/** `Gang/GangMemberTask.ts` shape returned by `getTaskStats`. */
export interface GangTerritory {
  readonly money: number;
  readonly respect: number;
  readonly wanted: number;
}

export interface GangTaskStats {
  readonly name: string;
  readonly desc: string;
  readonly isHacking: boolean;
  readonly isCombat: boolean;
  readonly baseRespect: number;
  readonly baseWanted: number;
  readonly baseMoney: number;
  readonly hackWeight: number;
  readonly strWeight: number;
  readonly defWeight: number;
  readonly dexWeight: number;
  readonly agiWeight: number;
  readonly chaWeight: number;
  readonly difficulty: number;
  readonly territory: GangTerritory;
}

/** `Gang/GangMemberUpgrades.ts` stats and type. */
export interface GangEquipmentStats {
  readonly str?: number;
  readonly def?: number;
  readonly dex?: number;
  readonly agi?: number;
  readonly cha?: number;
  readonly hack?: number;
}

export type GangEquipmentType = "Weapon" | "Armor" | "Vehicle" | "Rootkit" | "Augmentation";

export interface GangEquipmentDef {
  readonly name: string;
  readonly cost: number;
  readonly type: GangEquipmentType;
  readonly stats: GangEquipmentStats;
}

/** `ScriptEditor/NetscriptDefinitions.d.ts` `GangGenInfo` (v3.0.1). */
export interface GangGenInfo {
  readonly faction: string;
  readonly isHacking: boolean;
  readonly moneyGainRate: number;
  readonly power: number;
  readonly respect: number;
  readonly respectGainRate: number;
  readonly respectForNextRecruit: number;
  readonly territory: number;
  readonly territoryClashChance: number;
  readonly territoryWarfareEngaged: boolean;
  readonly wantedLevel: number;
  readonly wantedLevelGainRate: number;
  readonly wantedPenalty: number;
  readonly equipmentCostMult: number;
}

/** `ScriptEditor/NetscriptDefinitions.d.ts` `GangMemberInfo` (v3.0.1). */
export interface GangMemberInfo {
  readonly name: string;
  readonly task: string;
  readonly earnedRespect: number;
  readonly hack: number;
  readonly str: number;
  readonly def: number;
  readonly dex: number;
  readonly agi: number;
  readonly cha: number;
  readonly hack_exp: number;
  readonly str_exp: number;
  readonly def_exp: number;
  readonly dex_exp: number;
  readonly agi_exp: number;
  readonly cha_exp: number;
  readonly hack_mult: number;
  readonly str_mult: number;
  readonly def_mult: number;
  readonly dex_mult: number;
  readonly agi_mult: number;
  readonly cha_mult: number;
  readonly hack_asc_mult: number;
  readonly str_asc_mult: number;
  readonly def_asc_mult: number;
  readonly dex_asc_mult: number;
  readonly agi_asc_mult: number;
  readonly cha_asc_mult: number;
  readonly hack_asc_points: number;
  readonly str_asc_points: number;
  readonly def_asc_points: number;
  readonly dex_asc_points: number;
  readonly agi_asc_points: number;
  readonly cha_asc_points: number;
  readonly upgrades: readonly string[];
  readonly augmentations: readonly string[];
  readonly respectGain: number;
  readonly wantedLevelGain: number;
  readonly moneyGain: number;
  readonly expGain: {
    readonly hack_exp: number;
    readonly str_exp: number;
    readonly def_exp: number;
    readonly dex_exp: number;
    readonly agi_exp: number;
    readonly cha_exp: number;
  } | null;
}

export interface GangMemberAscension {
  readonly respect: number;
  readonly hack: number;
  readonly str: number;
  readonly def: number;
  readonly dex: number;
  readonly agi: number;
  readonly cha: number;
}

/** The exact `ns.gang` subset the worker and fake may use. */
export interface GangPort {
  inGang(): boolean;
  getGangInformation(): GangGenInfo;
  getMemberNames(): string[];
  getMemberInformation(name: string): GangMemberInfo;
  canRecruitMember(): boolean;
  getRecruitsAvailable(): number;
  respectForNextRecruit(): number;
  recruitMember(name: string): boolean;
  getTaskNames(): string[];
  setMemberTask(memberName: string, taskName: string): boolean;
  getTaskStats(name: string): GangTaskStats;
  getEquipmentNames(): string[];
  getEquipmentCost(equipName: string): number;
  getEquipmentType(equipName: string): string;
  getEquipmentStats(equipName: string): GangEquipmentStats;
  purchaseEquipment(memberName: string, equipName: string): boolean;
  ascendMember(memberName: string): GangMemberAscension | undefined;
  getAscensionResult(memberName: string): GangMemberAscension | undefined;
  setTerritoryWarfare(engage: boolean): void;
}

/** Everything the gang worker reads/writes. */
export interface GangWorkerPort {
  readonly gang: GangPort;
  getPlayer(): { readonly money: number };
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  fileExists(path: string, host?: string): boolean;
  sleep(ms: number): Promise<unknown>;
  print(...args: unknown[]): void;
  tprint(...args: unknown[]): void;
}

export interface GangObservationBase {
  readonly at: number;
  readonly money: number;
  readonly faction: string;
  readonly isHacking: boolean;
  readonly respect: number;
  readonly wanted: number;
  readonly wantedPenalty: number;
  readonly territory: number;
  readonly power: number;
  readonly respectGainRate: number;
  readonly moneyGainRate: number;
  readonly territoryWarfareEngaged: boolean;
  readonly canRecruit: boolean;
  readonly recruitsAvailable: number;
  readonly respectForNextRecruit: number;
  readonly equipmentCostMult: number;
  readonly members: readonly GangMemberObservation[];
  readonly tasks: Readonly<Record<string, GangTaskStats>>;
  readonly equipment: Readonly<Record<string, GangEquipmentObservation>>;
}

export interface GangMemberObservation extends GangMemberInfo {
  readonly ascensionResult: GangMemberAscension | null;
}

export interface GangEquipmentObservation {
  readonly name: string;
  readonly cost: number;
  readonly type: string;
  readonly stats: GangEquipmentStats;
}

export type GangObservation =
  | ({ readonly kind: "available" } & GangObservationBase)
  | { readonly kind: "unavailable"; readonly at: number; readonly reason: string }
  | { readonly kind: "failed"; readonly at: number; readonly reason: string };

export interface GangRecruitAction {
  readonly name: string;
  readonly reason: string;
}

export interface GangTaskAction {
  readonly member: string;
  readonly task: string;
  readonly reason: string;
}

export interface GangEquipmentAction {
  readonly member: string;
  readonly equipment: string;
  readonly cost: number;
  readonly reason: string;
}

export interface GangAscendAction {
  readonly member: string;
  readonly reason: string;
}

export interface GangWarfareAction {
  readonly engage: boolean;
  readonly reason: string;
}

export interface GangDecision {
  readonly profile: GangAggressiveness;
  readonly recruit: readonly GangRecruitAction[];
  readonly taskChanges: readonly GangTaskAction[];
  readonly equipmentPurchases: readonly GangEquipmentAction[];
  readonly ascensions: readonly GangAscendAction[];
  readonly warfare: GangWarfareAction | null;
  readonly reason: string;
  readonly nextGoal: string;
}

export interface GangBudget {
  readonly reserve: number;
  readonly cap: number;
  readonly spent: number;
}

export interface GangExecutionResult {
  readonly kind: "recruit" | "task" | "warfare" | "ascend" | "equipment";
  readonly member: string | null;
  readonly what: string;
  readonly ok: boolean;
  readonly cost?: number;
  readonly detail: string;
}

export interface GangExecution {
  readonly results: readonly GangExecutionResult[];
  readonly purchases: readonly GangExecutionResult[];
  readonly budget: GangBudget;
  readonly spendStop: string | null;
  readonly warrior: number;
}

export interface GangStatus {
  readonly at: number;
  readonly state: "running" | "disabled" | "unavailable";
  readonly reason: string;
  readonly faction: string | null;
  readonly aggressiveness: GangAggressiveness;
  readonly respect: number;
  readonly wanted: number;
  readonly territory: number;
  readonly power: number;
  readonly territoryWarfareEngaged: boolean;
  readonly members: readonly { readonly name: string; readonly task: string }[];
  readonly budget: GangBudget;
  readonly nextEvalAt: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}

export const GANG_CONSTANTS = {
  /** `Gang/data/Constants.ts`: free starting members, recruitment base and cap. */
  numFreeMembers: 3,
  recruitThresholdBase: 5,
  maxMembers: 12,
  /** `Gang/formulas/formulas.ts`: respect/wanted/money formula divisors. */
  wantedPenaltyDifficulty: 4,
  wantedDifficulty: 3.5,
  moneyDifficulty: 3.2,
  respectBaseMultiplier: 11,
  moneyBaseMultiplier: 5,
  respectStatDivisor: 100,
  minTerritoryMultiplier: 0.005,
  territoryScale: 100,
  softcapTerritoryScale: 0.2,
  softcapBase: 0.8,
  wantedCap: 100,
  wantedDivisor: 3,
  wantedExponent: 0.8,
  negativeWantedFactor: 0.4,
  /** `GangMember.ts`: skill curve and ascension curve. */
  skillLogFactor: 32,
  skillLogOffset: 534.5,
  skillLogSubtract: 200,
  ascensionPointsThreshold: 1000,
  ascensionPointsDivisor: 2000,
  ascensionExponent: 0.5,
  /** `Gang/GangMember.ts`: exp divisor. */
  expWeightDivisor: 1500,
  expDifficultyExponent: 0.9,
  /** `Gang/Gang.ts`: upgrade-cost discount formula and power. */
  discountRespectExponent: 0.01,
  discountRespectLinear: 5e6,
  discountPowerExponent: 0.01,
  discountPowerLinear: 1e6,
  powerSkillDivisor: 95,
  powerGainFactor: 0.015,
  powerTerritoryFloor: 0.002,
  /** `Gang/Gang.ts`: territory/power update cadence. */
  cyclesPerTerritoryUpdate: 100,
  cyclesPerSecond: 5,
  /** `Gang/Gang.ts`: recruit formula base. */
  recruitBase: 5,
  /** `Gang/GangMember.ts`: default starting skill. */
  minimumSkill: 1,
} as const;

export const GANG_TASK_ORDER = [
  "Unassigned",
  "Ransomware",
  "Phishing",
  "Identity Theft",
  "DDoS Attacks",
  "Plant Virus",
  "Fraud & Counterfeiting",
  "Money Laundering",
  "Cyberterrorism",
  "Ethical Hacking",
  "Mug People",
  "Deal Drugs",
  "Strongarm Civilians",
  "Run a Con",
  "Armed Robbery",
  "Traffick Illegal Arms",
  "Threaten & Blackmail",
  "Human Trafficking",
  "Terrorism",
  "Vigilante Justice",
  "Train Combat",
  "Train Hacking",
  "Train Charisma",
  "Territory Warfare"
] as const;

export const GANG_TASK_STATS: Readonly<Record<string, GangTaskStats>> = {
  "Unassigned": {
    "name": "Unassigned",
    "desc": "This gang member is currently idle",
    "isHacking": true,
    "isCombat": true,
    "baseRespect": 0,
    "baseWanted": 0,
    "baseMoney": 0,
    "hackWeight": 100,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 0,
    "difficulty": 1,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Ransomware": {
    "name": "Ransomware",
    "desc": "Assign this gang member to create and distribute ransomware<br><br>Earns money - Slightly increases respect - Slightly increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.00005,
    "baseWanted": 0.0001,
    "baseMoney": 3,
    "hackWeight": 100,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 0,
    "difficulty": 1,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Phishing": {
    "name": "Phishing",
    "desc": "Assign this gang member to attempt phishing scams and attacks<br><br>Earns money - Slightly increases respect - Slightly increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.00008,
    "baseWanted": 0.003,
    "baseMoney": 7.5,
    "hackWeight": 85,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 15,
    "difficulty": 3.5,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Identity Theft": {
    "name": "Identity Theft",
    "desc": "Assign this gang member to attempt identity theft<br><br>Earns money - Increases respect - Increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.0001,
    "baseWanted": 0.075,
    "baseMoney": 18,
    "hackWeight": 80,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 20,
    "difficulty": 5,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "DDoS Attacks": {
    "name": "DDoS Attacks",
    "desc": "Assign this gang member to carry out DDoS attacks<br><br>Increases respect - Increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.0004,
    "baseWanted": 0.2,
    "baseMoney": 0,
    "hackWeight": 100,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 0,
    "difficulty": 8,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Plant Virus": {
    "name": "Plant Virus",
    "desc": "Assign this gang member to create and distribute malicious viruses<br><br>Increases respect - Increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.0006,
    "baseWanted": 0.4,
    "baseMoney": 0,
    "hackWeight": 100,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 0,
    "difficulty": 12,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Fraud & Counterfeiting": {
    "name": "Fraud & Counterfeiting",
    "desc": "Assign this gang member to commit financial fraud and digital counterfeiting<br><br>Earns money - Slightly increases respect - Slightly increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.0004,
    "baseWanted": 0.3,
    "baseMoney": 45,
    "hackWeight": 80,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 20,
    "difficulty": 20,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Money Laundering": {
    "name": "Money Laundering",
    "desc": "Assign this gang member to launder money<br><br>Earns money - Increases respect - Increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.001,
    "baseWanted": 1.25,
    "baseMoney": 360,
    "hackWeight": 75,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 25,
    "difficulty": 25,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Cyberterrorism": {
    "name": "Cyberterrorism",
    "desc": "Assign this gang member to commit acts of cyberterrorism<br><br>Greatly increases respect - Greatly increases wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0.01,
    "baseWanted": 6,
    "baseMoney": 0,
    "hackWeight": 80,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 20,
    "difficulty": 36,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Ethical Hacking": {
    "name": "Ethical Hacking",
    "desc": "Assign this gang member to be an ethical hacker for corporations<br><br>Earns money - Lowers wanted level",
    "isHacking": true,
    "isCombat": false,
    "baseRespect": 0,
    "baseWanted": -0.001,
    "baseMoney": 3,
    "hackWeight": 90,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 10,
    "difficulty": 1,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Mug People": {
    "name": "Mug People",
    "desc": "Assign this gang member to mug random people on the streets<br><br>Earns money - Slightly increases respect - Very slightly increases wanted level",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.00005,
    "baseWanted": 0.00005,
    "baseMoney": 3.6,
    "hackWeight": 0,
    "strWeight": 25,
    "defWeight": 25,
    "dexWeight": 25,
    "agiWeight": 10,
    "chaWeight": 15,
    "difficulty": 1,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Deal Drugs": {
    "name": "Deal Drugs",
    "desc": "Assign this gang member to sell drugs<br><br>Earns money - Slightly increases respect - Slightly increases wanted level - Scales slightly with territory",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.00006,
    "baseWanted": 0.002,
    "baseMoney": 15,
    "hackWeight": 0,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 20,
    "agiWeight": 20,
    "chaWeight": 60,
    "difficulty": 3.5,
    "territory": {
      "money": 1.2,
      "respect": 1,
      "wanted": 1.15
    }
  },
  "Strongarm Civilians": {
    "name": "Strongarm Civilians",
    "desc": "Assign this gang member to extort civilians in your territory<br><br>Earns money - Slightly increases respect - Increases wanted - Scales heavily with territory",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.00004,
    "baseWanted": 0.02,
    "baseMoney": 7.5,
    "hackWeight": 10,
    "strWeight": 25,
    "defWeight": 25,
    "dexWeight": 20,
    "agiWeight": 10,
    "chaWeight": 10,
    "difficulty": 5,
    "territory": {
      "money": 1.6,
      "respect": 1.1,
      "wanted": 1.5
    }
  },
  "Run a Con": {
    "name": "Run a Con",
    "desc": "Assign this gang member to run cons<br><br>Earns money - Increases respect - Increases wanted level",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.00012,
    "baseWanted": 0.05,
    "baseMoney": 45,
    "hackWeight": 0,
    "strWeight": 5,
    "defWeight": 5,
    "dexWeight": 25,
    "agiWeight": 25,
    "chaWeight": 40,
    "difficulty": 14,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Armed Robbery": {
    "name": "Armed Robbery",
    "desc": "Assign this gang member to commit armed robbery on stores, banks and armored cars<br><br>Earns money - Increases respect - Increases wanted level",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.00014,
    "baseWanted": 0.1,
    "baseMoney": 114,
    "hackWeight": 20,
    "strWeight": 15,
    "defWeight": 15,
    "dexWeight": 20,
    "agiWeight": 10,
    "chaWeight": 20,
    "difficulty": 20,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Traffick Illegal Arms": {
    "name": "Traffick Illegal Arms",
    "desc": "Assign this gang member to traffick illegal arms<br><br>Earns money - Increases respect - Increases wanted level - Scales heavily with territory",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.0002,
    "baseWanted": 0.24,
    "baseMoney": 174,
    "hackWeight": 15,
    "strWeight": 20,
    "defWeight": 20,
    "dexWeight": 20,
    "agiWeight": 0,
    "chaWeight": 25,
    "difficulty": 32,
    "territory": {
      "money": 1.4,
      "respect": 1.3,
      "wanted": 1.25
    }
  },
  "Threaten & Blackmail": {
    "name": "Threaten & Blackmail",
    "desc": "Assign this gang member to threaten and blackmail high-profile targets<br><br>Earns money - Slightly increases respect - Slightly increases wanted level",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.0002,
    "baseWanted": 0.125,
    "baseMoney": 72,
    "hackWeight": 25,
    "strWeight": 25,
    "defWeight": 0,
    "dexWeight": 25,
    "agiWeight": 0,
    "chaWeight": 25,
    "difficulty": 28,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Human Trafficking": {
    "name": "Human Trafficking",
    "desc": "Assign this gang member to engage in human trafficking operations<br><br>Earns money - Increases respect - Increases wanted level - Scales heavily with territory",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.004,
    "baseWanted": 1.25,
    "baseMoney": 360,
    "hackWeight": 30,
    "strWeight": 5,
    "defWeight": 5,
    "dexWeight": 30,
    "agiWeight": 0,
    "chaWeight": 30,
    "difficulty": 36,
    "territory": {
      "money": 1.5,
      "respect": 1.5,
      "wanted": 1.6
    }
  },
  "Terrorism": {
    "name": "Terrorism",
    "desc": "Assign this gang member to commit acts of terrorism<br><br>Greatly increases respect - Greatly increases wanted level - Scales heavily with territory",
    "isHacking": false,
    "isCombat": true,
    "baseRespect": 0.01,
    "baseWanted": 6,
    "baseMoney": 0,
    "hackWeight": 20,
    "strWeight": 20,
    "defWeight": 20,
    "dexWeight": 20,
    "agiWeight": 0,
    "chaWeight": 20,
    "difficulty": 36,
    "territory": {
      "money": 1,
      "respect": 2,
      "wanted": 2
    }
  },
  "Vigilante Justice": {
    "name": "Vigilante Justice",
    "desc": "Assign this gang member to be a vigilante and protect the city from criminals<br><br>Decreases wanted level",
    "isHacking": true,
    "isCombat": true,
    "baseRespect": 0,
    "baseWanted": -0.001,
    "baseMoney": 0,
    "hackWeight": 20,
    "strWeight": 20,
    "defWeight": 20,
    "dexWeight": 20,
    "agiWeight": 20,
    "chaWeight": 0,
    "difficulty": 1,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 0.9
    }
  },
  "Train Combat": {
    "name": "Train Combat",
    "desc": "Assign this gang member to increase their combat stats (str, def, dex, agi)",
    "isHacking": true,
    "isCombat": true,
    "baseRespect": 0,
    "baseWanted": 0,
    "baseMoney": 0,
    "hackWeight": 0,
    "strWeight": 25,
    "defWeight": 25,
    "dexWeight": 25,
    "agiWeight": 25,
    "chaWeight": 0,
    "difficulty": 100,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Train Hacking": {
    "name": "Train Hacking",
    "desc": "Assign this gang member to train their hacking skills",
    "isHacking": true,
    "isCombat": true,
    "baseRespect": 0,
    "baseWanted": 0,
    "baseMoney": 0,
    "hackWeight": 100,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 0,
    "difficulty": 45,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Train Charisma": {
    "name": "Train Charisma",
    "desc": "Assign this gang member to train their charisma",
    "isHacking": true,
    "isCombat": true,
    "baseRespect": 0,
    "baseWanted": 0,
    "baseMoney": 0,
    "hackWeight": 0,
    "strWeight": 0,
    "defWeight": 0,
    "dexWeight": 0,
    "agiWeight": 0,
    "chaWeight": 100,
    "difficulty": 8,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  },
  "Territory Warfare": {
    "name": "Territory Warfare",
    "desc": "Members assigned to this task increase your gang's power. They will also fight for territory if 'Territory Clashes' are enabled.<br /><br />Gang members performing this task can be killed during clashes.",
    "isHacking": true,
    "isCombat": true,
    "baseRespect": 0,
    "baseWanted": 0,
    "baseMoney": 0,
    "hackWeight": 15,
    "strWeight": 20,
    "defWeight": 20,
    "dexWeight": 20,
    "agiWeight": 20,
    "chaWeight": 5,
    "difficulty": 5,
    "territory": {
      "money": 1,
      "respect": 1,
      "wanted": 1
    }
  }
};

export const GANG_EQUIPMENT: Readonly<Record<string, GangEquipmentDef>> = {
  "Baseball Bat": {
    "name": "Baseball Bat",
    "cost": 1000000,
    "type": "Weapon",
    "stats": {
      "str": 1.04,
      "def": 1.04
    }
  },
  "Katana": {
    "name": "Katana",
    "cost": 12000000,
    "type": "Weapon",
    "stats": {
      "str": 1.08,
      "def": 1.08,
      "dex": 1.08
    }
  },
  "Malorian-3516": {
    "name": "Malorian-3516",
    "cost": 25000000,
    "type": "Weapon",
    "stats": {
      "str": 1.1,
      "def": 1.1,
      "dex": 1.1,
      "agi": 1.1
    }
  },
  "Hansen-HA7": {
    "name": "Hansen-HA7",
    "cost": 50000000,
    "type": "Weapon",
    "stats": {
      "str": 1.12,
      "def": 1.1,
      "agi": 1.1
    }
  },
  "Arasaka-HJSH18": {
    "name": "Arasaka-HJSH18",
    "cost": 60000000,
    "type": "Weapon",
    "stats": {
      "str": 1.2,
      "def": 1.15
    }
  },
  "Militech-M251s": {
    "name": "Militech-M251s",
    "cost": 100000000,
    "type": "Weapon",
    "stats": {
      "str": 1.25,
      "def": 1.2
    }
  },
  "Nokota-D5": {
    "name": "Nokota-D5",
    "cost": 150000000,
    "type": "Weapon",
    "stats": {
      "str": 1.3,
      "def": 1.25
    }
  },
  "Techtronika-SPT32": {
    "name": "Techtronika-SPT32",
    "cost": 225000000,
    "type": "Weapon",
    "stats": {
      "str": 1.3,
      "dex": 1.25,
      "agi": 1.3
    }
  },
  "Bulletproof Vest": {
    "name": "Bulletproof Vest",
    "cost": 2000000,
    "type": "Armor",
    "stats": {
      "def": 1.04
    }
  },
  "Full Body Armor": {
    "name": "Full Body Armor",
    "cost": 5000000,
    "type": "Armor",
    "stats": {
      "def": 1.08
    }
  },
  "Liquid Body Armor": {
    "name": "Liquid Body Armor",
    "cost": 25000000,
    "type": "Armor",
    "stats": {
      "def": 1.15,
      "agi": 1.15
    }
  },
  "Graphene Plating Armor": {
    "name": "Graphene Plating Armor",
    "cost": 40000000,
    "type": "Armor",
    "stats": {
      "def": 1.2
    }
  },
  "Herrera Outlaw GTS": {
    "name": "Herrera Outlaw GTS",
    "cost": 3000000,
    "type": "Vehicle",
    "stats": {
      "agi": 1.04,
      "cha": 1.04
    }
  },
  "Yaiba ASM-R250 Muramasa": {
    "name": "Yaiba ASM-R250 Muramasa",
    "cost": 9000000,
    "type": "Vehicle",
    "stats": {
      "agi": 1.08,
      "cha": 1.08
    }
  },
  "Rayfield Caliburn": {
    "name": "Rayfield Caliburn",
    "cost": 18000000,
    "type": "Vehicle",
    "stats": {
      "agi": 1.12,
      "cha": 1.12
    }
  },
  "Quadra Sport R-7": {
    "name": "Quadra Sport R-7",
    "cost": 30000000,
    "type": "Vehicle",
    "stats": {
      "agi": 1.16,
      "cha": 1.16
    }
  },
  "NUKE Rootkit": {
    "name": "NUKE Rootkit",
    "cost": 5000000,
    "type": "Rootkit",
    "stats": {
      "hack": 1.05
    }
  },
  "Soulstealer Rootkit": {
    "name": "Soulstealer Rootkit",
    "cost": 25000000,
    "type": "Rootkit",
    "stats": {
      "hack": 1.1
    }
  },
  "Demon Rootkit": {
    "name": "Demon Rootkit",
    "cost": 75000000,
    "type": "Rootkit",
    "stats": {
      "hack": 1.15
    }
  },
  "Hmap Node": {
    "name": "Hmap Node",
    "cost": 40000000,
    "type": "Rootkit",
    "stats": {
      "hack": 1.12
    }
  },
  "Jack the Ripper": {
    "name": "Jack the Ripper",
    "cost": 75000000,
    "type": "Rootkit",
    "stats": {
      "hack": 1.15
    }
  },
  "Bionic Arms": {
    "name": "Bionic Arms",
    "cost": 10000000000,
    "type": "Augmentation",
    "stats": {
      "str": 1.3,
      "dex": 1.3
    }
  },
  "Bionic Legs": {
    "name": "Bionic Legs",
    "cost": 10000000000,
    "type": "Augmentation",
    "stats": {
      "agi": 1.6
    }
  },
  "Bionic Spine": {
    "name": "Bionic Spine",
    "cost": 15000000000,
    "type": "Augmentation",
    "stats": {
      "str": 1.15,
      "def": 1.15,
      "dex": 1.15,
      "agi": 1.15
    }
  },
  "BrachiBlades": {
    "name": "BrachiBlades",
    "cost": 20000000000,
    "type": "Augmentation",
    "stats": {
      "str": 1.4,
      "def": 1.4
    }
  },
  "Nanofiber Weave": {
    "name": "Nanofiber Weave",
    "cost": 12000000000,
    "type": "Augmentation",
    "stats": {
      "str": 1.2,
      "def": 1.2
    }
  },
  "Synthetic Heart": {
    "name": "Synthetic Heart",
    "cost": 25000000000,
    "type": "Augmentation",
    "stats": {
      "str": 1.5,
      "agi": 1.5
    }
  },
  "Synfibril Muscle": {
    "name": "Synfibril Muscle",
    "cost": 15000000000,
    "type": "Augmentation",
    "stats": {
      "str": 1.3,
      "def": 1.3
    }
  },
  "BitWire": {
    "name": "BitWire",
    "cost": 5000000000,
    "type": "Augmentation",
    "stats": {
      "hack": 1.05
    }
  },
  "Neuralstimulator": {
    "name": "Neuralstimulator",
    "cost": 10000000000,
    "type": "Augmentation",
    "stats": {
      "hack": 1.15
    }
  },
  "DataJack": {
    "name": "DataJack",
    "cost": 7500000000,
    "type": "Augmentation",
    "stats": {
      "hack": 1.1
    }
  },
  "Graphene Bone Lacings": {
    "name": "Graphene Bone Lacings",
    "cost": 50000000000,
    "type": "Augmentation",
    "stats": {
      "str": 1.7,
      "def": 1.7
    }
  }
};

/** Tasks that are not valid work assignments (`GangMemberTasks` lookups). */
export const GANG_UNASSIGNED = "Unassigned";

export interface GangAggressivenessProfile {
  readonly moneyWeight: number;
  readonly respectWeight: number;
  readonly wantedReductionWeight: number;
  readonly wantedPenaltyWeight: number;
  readonly territoryShare: number;
}

/**
 * Per-aggressiveness task scoring weights and the share of members assigned to
 * Territory Warfare while below `territoryTarget`. These are strategy policy
 * constants selected by the configured aggressiveness, not operator tunables.
 */
export const GANG_AGGRESSIVENESS_PROFILES: Readonly<
  Record<GangAggressiveness, GangAggressivenessProfile>
> = {
  conservative: {
    moneyWeight: 1,
    respectWeight: 0.2,
    wantedReductionWeight: 0.7,
    wantedPenaltyWeight: 0.8,
    territoryShare: 0.25,
  },
  balanced: {
    moneyWeight: 1,
    respectWeight: 0.8,
    wantedReductionWeight: 0.5,
    wantedPenaltyWeight: 0.5,
    territoryShare: 0.5,
  },
  aggressive: {
    moneyWeight: 0.4,
    respectWeight: 1.2,
    wantedReductionWeight: 0.2,
    wantedPenaltyWeight: 0.2,
    territoryShare: 0.7,
  },
};
