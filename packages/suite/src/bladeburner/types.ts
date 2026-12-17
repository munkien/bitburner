/**
 * Bladeburner (A11) types and v3.0.1 rule tables transcribed from
 * `/home/munkien/.local/share/bitburner-src-3.0.1/src/Bladeburner/`.
 *
 * @c1-allow-thresholds — this file is the cited game-rule table; module logic
 * reads these names instead of repeating literals.
 */
import type {
  Bladeburner as BladeburnerConfig,
  BladeburnerActionType,
  BladeburnerRecoveryAction,
  BladeburnerSkillName,
} from "../config/types.ts";

export type { BladeburnerActionType, BladeburnerConfig, BladeburnerRecoveryAction, BladeburnerSkillName };

export interface BladeburnerWeights {
  readonly hacking: number;
  readonly strength: number;
  readonly defense: number;
  readonly dexterity: number;
  readonly agility: number;
  readonly charisma: number;
  readonly intelligence: number;
}

export interface BladeburnerActionDef {
  readonly name: string;
  readonly type: BladeburnerActionType;
  readonly desc: string;
  readonly baseDifficulty: number;
  readonly difficultyFac?: number;
  readonly rewardFac?: number;
  readonly rankGain: number;
  readonly rankLoss: number;
  readonly hpLoss: number;
  readonly isStealth: boolean;
  readonly isKill: boolean;
  readonly weights: BladeburnerWeights;
  readonly decays: BladeburnerWeights;
  readonly minCount?: number;
  readonly maxCount?: number;
  readonly reqdRank?: number;
  readonly n?: number;
}

export interface BladeburnerSkillDef {
  readonly name: BladeburnerSkillName;
  readonly baseCost: number;
  readonly costInc: number;
  readonly maxLvl: number;
  readonly mults: Readonly<Record<string, number>>;
}

export interface BladeburnerMultState {
  readonly totalSuccess: number;
  readonly stealth: number;
  readonly kill: number;
  readonly contract: number;
  readonly operation: number;
  readonly estimate: number;
  readonly actionTime: number;
  readonly effStr: number;
  readonly effDef: number;
  readonly effDex: number;
  readonly effAgi: number;
  readonly effCha: number;
  readonly stamina: number;
  readonly money: number;
  readonly expGain: number;
}

export interface BladeburnerPlayerSkills {
  readonly hacking: number;
  readonly strength: number;
  readonly defense: number;
  readonly dexterity: number;
  readonly agility: number;
  readonly charisma: number;
  readonly intelligence: number;
}

export interface BladeburnerCurrentAction {
  readonly type: string;
  readonly name: string;
}

export interface BladeburnerActionObservation {
  readonly type: BladeburnerActionType;
  readonly name: string;
  readonly successMin: number;
  readonly successMax: number;
  readonly successAvg: number;
  readonly timeMs: number;
  readonly countRemaining: number;
  readonly level: number;
  readonly maxLevel: number;
  readonly autoLevel: boolean;
  readonly rankGain: number;
  readonly rankLoss: number;
  readonly repGain: number;
  readonly teamSize: number;
  readonly teamRequired: boolean;
}

export interface BladeburnerSkillObservation {
  readonly level: number;
  readonly upgradeCost: number;
}

export interface BladeburnerCityObservation {
  readonly name: string;
  /** v3.0.1 `getCityEstimatedPopulation`; the game does not expose actual pop. */
  readonly populationEstimate: number;
  readonly communities: number;
  readonly chaos: number;
}

export interface BladeburnerObservationAvailable {
  readonly kind: "available";
  readonly at: number;
  readonly rank: number;
  readonly skillPoints: number;
  readonly city: string;
  readonly cities: readonly BladeburnerCityObservation[];
  readonly stamina: number;
  readonly maxStamina: number;
  readonly staminaPercent: number;
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly hpPercent: number;
  readonly currentAction: BladeburnerCurrentAction | null;
  readonly teamSize: number;
  readonly nextBlackOp: { readonly name: string; readonly rank: number } | null;
  readonly actions: readonly BladeburnerActionObservation[];
  readonly skills: Readonly<Record<string, BladeburnerSkillObservation>>;
  /** True when The Blade's Simulacrum removes Bladeburner/regular-work exclusivity. */
  readonly bladesSimulacrum: boolean;
}

export type BladeburnerObservation =
  | { readonly kind: "no-division"; readonly at: number; readonly hasAccess: boolean; readonly bitNode: number }
  | { readonly kind: "failed"; readonly at: number; readonly reason: string }
  | BladeburnerObservationAvailable;

export interface BladeburnerPort {
  inBladeburner(): boolean;
  joinBladeburnerDivision(): boolean;
  joinBladeburnerFaction(): boolean;
  getContractNames(): readonly string[];
  getOperationNames(): readonly string[];
  getBlackOpNames(): readonly string[];
  getNextBlackOp(): { readonly name: string; readonly rank: number } | null;
  getGeneralActionNames(): readonly string[];
  getSkillNames(): readonly string[];
  startAction(type: BladeburnerActionType, name: string): boolean;
  stopBladeburnerAction(): void;
  getCurrentAction(): BladeburnerCurrentAction | null;
  getActionTime(type: BladeburnerActionType, name: string): number;
  getActionCurrentTime(): number;
  getActionEstimatedSuccessChance(type: BladeburnerActionType, name: string): readonly [number, number];
  getActionRepGain(type: BladeburnerActionType, name: string, level?: number): number;
  getActionRankGain(type: BladeburnerActionType, name: string, level?: number): number;
  getActionRankLoss(type: BladeburnerActionType, name: string, level?: number): number;
  getActionCountRemaining(type: BladeburnerActionType, name: string): number;
  getActionMaxLevel(type: BladeburnerActionType, name: string): number;
  getActionCurrentLevel(type: BladeburnerActionType, name: string): number;
  getActionAutolevel(type: BladeburnerActionType, name: string): boolean;
  setActionAutolevel(type: BladeburnerActionType, name: string, autoLevel: boolean): void;
  setActionLevel(type: BladeburnerActionType, name: string, level: number): void;
  getRank(): number;
  getSkillPoints(): number;
  getSkillLevel(skillName: BladeburnerSkillName): number;
  getSkillUpgradeCost(skillName: BladeburnerSkillName, count?: number): number;
  upgradeSkill(skillName: BladeburnerSkillName, count?: number): boolean;
  getTeamSize(type?: BladeburnerActionType, name?: string): number;
  setTeamSize(type: BladeburnerActionType, name: string, size: number): number;
  getCity(): string;
  switchCity(city: string): boolean;
  getCityEstimatedPopulation(city: string): number;
  getCityCommunities(city: string): number;
  getCityChaos(city: string): number;
  getStamina(): readonly [number, number];
  getBonusTime(): number;
}

export interface BladeburnerWorkerPort {
  readonly bladeburner: BladeburnerPort;
  getPlayer(): {
    readonly money?: number;
    readonly skills?: Partial<BladeburnerPlayerSkills>;
    readonly mults?: Readonly<Record<string, number>>;
    readonly hp?: { readonly current: number; readonly max: number };
  };
  getResetInfo(): import("../orchestrator/ns.ts").ResetInfoView;
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  fileExists(path: string, host?: string): boolean;
  sleep(ms: number): Promise<unknown>;
  print(...args: unknown[]): void;
  tprint(...args: unknown[]): void;
}

export type BladeburnerAction =
  | { readonly type: "joinDivision"; readonly reason: string }
  | {
      readonly type: "startAction";
      readonly actionType: BladeburnerActionType;
      readonly name: string;
      readonly reason: string;
    }
  | { readonly type: "switchCity"; readonly city: string; readonly reason: string }
  | {
      readonly type: "setActionAutolevel";
      readonly actionType: BladeburnerActionType;
      readonly name: string;
      readonly autoLevel: boolean;
      readonly reason: string;
    }
  | {
      readonly type: "setTeamSize";
      readonly actionType: BladeburnerActionType;
      readonly name: string;
      readonly size: number;
      readonly reason: string;
    }
  | {
      readonly type: "upgradeSkill";
      readonly skill: BladeburnerSkillName;
      readonly count: number;
      readonly reason: string;
    };

export interface BladeburnerDecision {
  readonly actions: readonly BladeburnerAction[];
  readonly reason: string;
  readonly nextGoal: string;
}

export interface BladeburnerExecutionResult {
  readonly action: BladeburnerAction["type"];
  readonly ok: boolean;
  readonly detail: string;
}

export interface BladeburnerExecution {
  readonly results: readonly BladeburnerExecutionResult[];
}

export interface BladeburnerStatus {
  readonly at: number;
  readonly state: "running" | "disabled" | "unavailable";
  readonly reason: string;
  readonly inDivision: boolean;
  readonly rank: number;
  readonly skillPoints: number;
  readonly city: string | null;
  readonly stamina: number;
  readonly maxStamina: number;
  readonly staminaPercent: number;
  readonly hp: number;
  readonly hpMax: number;
  readonly hpPercent: number;
  readonly currentAction: BladeburnerCurrentAction | null;
  readonly chosenAction: BladeburnerCurrentAction | null;
  readonly nextEvalAt: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}

export const BLADEBURNER_CONSTANTS = {
  cyclesPerSecond: 5,
  msPerSecond: 1000,
  staminaGainPerSecond: 0.0085,
  baseStaminaLoss: 0.285,
  maxStaminaToGainFactor: 70000,
  difficultyToTimeFactor: 10,
  diffMultExponentialFactor: 0.28,
  diffMultLinearFactor: 650,
  effAgiLinearFactor: 10e3,
  effDexLinearFactor: 10e3,
  effAgiExponentialFactor: 0.04,
  effDexExponentialFactor: 0.035,
  populationThreshold: 1e9,
  populationExponent: 0.7,
  chaosThreshold: 50,
  contractBaseMoneyGain: 250e3,
  hrcHpGain: 2,
  hrcStaminaGain: 1,
  rankToFactionRepFactor: 2,
  ranksPerSkillPoint: 3,
  contractSuccessesPerLevel: 3,
  operationSuccessesPerLevel: 2.5,
  actionCountGrowthPeriod: 480,
  blackOpTimePenalty: 1.5,
  maxStaminaBonus: 0,
  staminaMinPenalty: 0.5,
  // `Person.ts` (max HP), `Bladeburner.ts` (failure damage offset),
  // `City.ts` / `Constants.ts` (population growth), `TeamCasualties.ts`
  // (casualty bounds), and `Hospital/Hospital.ts` + `Constants.ts` (cost).
  baseHp: 10,
  hpPerDefense: 0.1,
  hpLossOffsetFraction: 0.1,
  popGrowthCeiling: 1.5e9,
  basePopGrowth: 100,
  casualtyFactorLow: 0.5,
  casualtyFactorHigh: 1,
  blackOpMinCasualties: 1,
  hospitalCostPerHp: 100e3,
  hospitalMoneyFraction: 0.1,
  chaosPassiveReductionPerSecond: 0.0001,
  // `City.ts` initial population estimate and `Bladeburner.ts` event table.
  defaultCityPopulation: 1.2e9,
  defaultCityPopulationEstimate: 1.1e9,
  defaultCityCommunities: 30,
  defaultRandomEventCounter: 300,
  eventCommunityChance: 0.05,
  eventCommunityMigrationChance: 0.1,
  eventNewSynthoidsChance: 0.3,
  eventMigrationChance: 0.5,
  eventRiotsChance: 0.7,
  eventLessSynthoidsChance: 0.9,
  eventMigrationCommunityChance: 0.05,
  eventDelayMinSeconds: 240,
  eventDelayMaxSeconds: 600,
  // `Bladeburner.ts` getDiplomacyPercentage and contract/operation chaos effects.
  diplomacyCharismaLinearFactor: 1e3,
  diplomacyCharismaExponentialFactor: 0.045,
  stingOperationChaosGain: 0.1,
  bountyHunterChaosGain: 0.02,
  retirementChaosGain: 0.04,
} as const;

export const BLADEBURNER_CONTRACTS: Readonly<Record<string, BladeburnerActionDef>> = {
  "Tracking": {
    "name": "Tracking",
    "type": "Contracts",
    "desc": "Identify and locate Synthoids. This contract involves reconnaissance and information-gathering ONLY. Do NOT engage. Stealth is of the utmost importance.\nSuccessfully completing this contract will slightly improve the Synthoid population estimate of your current city.",
    "baseDifficulty": 125,
    "difficultyFac": 1.02,
    "rewardFac": 1.041,
    "rankGain": 0.3,
    "rankLoss": 0,
    "hpLoss": 0.5,
    "isStealth": true,
    "isKill": false,
    "weights": {
      "hacking": 0,
      "strength": 0.05,
      "defense": 0.05,
      "dexterity": 0.35,
      "agility": 0.35,
      "charisma": 0.1,
      "intelligence": 0.05
    },
    "decays": {
      "hacking": 0,
      "strength": 0.91,
      "defense": 0.91,
      "dexterity": 0.91,
      "agility": 0.91,
      "charisma": 0.9,
      "intelligence": 1
    },
    "minCount": 25,
    "maxCount": 150
  },
  "Bounty Hunter": {
    "name": "Bounty Hunter",
    "type": "Contracts",
    "desc": "Hunt down and capture fugitive Synthoids. These Synthoids are wanted alive.\nSuccessfully completing this contract will decrease the Synthoid population of your current city and increase its chaos level.",
    "baseDifficulty": 250,
    "difficultyFac": 1.04,
    "rewardFac": 1.085,
    "rankGain": 0.9,
    "rankLoss": 0,
    "hpLoss": 1,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.15,
      "defense": 0.15,
      "dexterity": 0.25,
      "agility": 0.25,
      "charisma": 0.1,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0,
      "strength": 0.91,
      "defense": 0.91,
      "dexterity": 0.91,
      "agility": 0.91,
      "charisma": 0.8,
      "intelligence": 0.9
    },
    "minCount": 5,
    "maxCount": 150
  },
  "Retirement": {
    "name": "Retirement",
    "type": "Contracts",
    "desc": "Hunt down and retire (kill) rogue Synthoids.\nSuccessfully completing this contract will decrease the Synthoid population of your current city and increase its chaos level.",
    "baseDifficulty": 200,
    "difficultyFac": 1.03,
    "rewardFac": 1.065,
    "rankGain": 0.6,
    "rankLoss": 0,
    "hpLoss": 1,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0.1,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0,
      "strength": 0.91,
      "defense": 0.91,
      "dexterity": 0.91,
      "agility": 0.91,
      "charisma": 0.8,
      "intelligence": 0.9
    },
    "minCount": 5,
    "maxCount": 150
  }
};

export const BLADEBURNER_OPERATIONS: Readonly<Record<string, BladeburnerActionDef>> = {
  "Investigation": {
    "name": "Investigation",
    "type": "Operations",
    "desc": "As a field agent, investigate and identify Synthoid populations, movements, and operations.\nSuccessful Investigation ops will increase the accuracy of your synthoid data.\nYou will NOT lose HP from failed Investigation ops.",
    "baseDifficulty": 400,
    "difficultyFac": 1.03,
    "rewardFac": 1.07,
    "rankGain": 2.2,
    "rankLoss": 0.2,
    "hpLoss": 0,
    "isStealth": true,
    "isKill": false,
    "weights": {
      "hacking": 0.25,
      "strength": 0.05,
      "defense": 0.05,
      "dexterity": 0.2,
      "agility": 0.1,
      "charisma": 0.25,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.85,
      "strength": 0.9,
      "defense": 0.9,
      "dexterity": 0.9,
      "agility": 0.9,
      "charisma": 0.7,
      "intelligence": 0.9
    },
    "minCount": 1,
    "maxCount": 100
  },
  "Undercover Operation": {
    "name": "Undercover Operation",
    "type": "Operations",
    "desc": "Conduct undercover operations to identify hidden and underground Synthoid communities and organizations.\nSuccessful Undercover ops will increase the accuracy of your synthoid data.",
    "baseDifficulty": 500,
    "difficultyFac": 1.04,
    "rewardFac": 1.09,
    "rankGain": 4.4,
    "rankLoss": 0.4,
    "hpLoss": 2,
    "isStealth": true,
    "isKill": false,
    "weights": {
      "hacking": 0.2,
      "strength": 0.05,
      "defense": 0.05,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0.2,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.8,
      "strength": 0.9,
      "defense": 0.9,
      "dexterity": 0.9,
      "agility": 0.9,
      "charisma": 0.7,
      "intelligence": 0.9
    },
    "minCount": 1,
    "maxCount": 100
  },
  "Sting Operation": {
    "name": "Sting Operation",
    "type": "Operations",
    "desc": "Conduct a sting operation to bait and capture particularly notorious Synthoid criminals.\nCompleting this operation will increase the chaos level of your current city. If you complete it successfully, it will decrease the Synthoid population of your current city.",
    "baseDifficulty": 650,
    "difficultyFac": 1.04,
    "rewardFac": 1.095,
    "rankGain": 5.5,
    "rankLoss": 0.5,
    "hpLoss": 2.5,
    "isStealth": true,
    "isKill": false,
    "weights": {
      "hacking": 0.25,
      "strength": 0.05,
      "defense": 0.05,
      "dexterity": 0.25,
      "agility": 0.1,
      "charisma": 0.2,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.8,
      "strength": 0.85,
      "defense": 0.85,
      "dexterity": 0.85,
      "agility": 0.85,
      "charisma": 0.7,
      "intelligence": 0.9
    },
    "minCount": 1,
    "maxCount": 150
  },
  "Raid": {
    "name": "Raid",
    "type": "Operations",
    "desc": "Lead an assault on a known Synthoid community. Note that there must be an existing Synthoid community in your current city in order for this Operation to be successful.\nCompleting this operation will decrease the Synthoid population of your current city and increase its chaos level.",
    "baseDifficulty": 800,
    "difficultyFac": 1.045,
    "rewardFac": 1.1,
    "rankGain": 55,
    "rankLoss": 2.5,
    "hpLoss": 50,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.7,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.9
    },
    "minCount": 1,
    "maxCount": 150
  },
  "Stealth Retirement Operation": {
    "name": "Stealth Retirement Operation",
    "type": "Operations",
    "desc": "Lead a covert operation to retire Synthoids. The objective is to complete the task without drawing any attention. Stealth and discretion are key.\nCompleting this operation will DECREASE the chaos level of your current city. If you complete it successfully, it will decrease the Synthoid population of your current city.",
    "baseDifficulty": 1000,
    "difficultyFac": 1.05,
    "rewardFac": 1.11,
    "rankGain": 22,
    "rankLoss": 2,
    "hpLoss": 10,
    "isStealth": true,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.1,
      "defense": 0.1,
      "dexterity": 0.3,
      "agility": 0.3,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.7,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.9
    },
    "minCount": 1,
    "maxCount": 150
  },
  "Assassination": {
    "name": "Assassination",
    "type": "Operations",
    "desc": "Assassinate Synthoids that have been identified as important, high-profile social and political leaders in the Synthoid communities.\nCompleting this operation may increase the chaos level of your current city. If you complete it successfully, it will decrease the Synthoid population of your current city.",
    "baseDifficulty": 1500,
    "difficultyFac": 1.06,
    "rewardFac": 1.14,
    "rankGain": 44,
    "rankLoss": 4,
    "hpLoss": 5,
    "isStealth": true,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.1,
      "defense": 0.1,
      "dexterity": 0.3,
      "agility": 0.3,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.8
    },
    "minCount": 1,
    "maxCount": 150
  }
};

export const BLADEBURNER_BLACKOPS: Readonly<Record<string, BladeburnerActionDef>> = {
  "Operation Typhoon": {
    "name": "Operation Typhoon",
    "type": "Black Operations",
    "desc": "Obadiah Zenyatta is the leader of a RedWater PMC. It has long been known among the intelligence community that Zenyatta, along with the rest of the PMC, is a Synthoid.\n\nThe goal of Operation Typhoon is to find and eliminate Zenyatta and RedWater by any means necessary. After the task is completed, the actions must be covered up from the general public.",
    "baseDifficulty": 2000,
    "rankGain": 50,
    "rankLoss": 10,
    "hpLoss": 100,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 2500,
    "n": 0
  },
  "Operation Zero": {
    "name": "Operation Zero",
    "type": "Black Operations",
    "desc": "AeroCorp is one of the world's largest defense contractors. Its leader, Steve Watataki, is thought to be a supporter of Synthoid rights. He must be removed.\n\nThe goal of Operation Zero is to covertly infiltrate AeroCorp and uncover any incriminating evidence or information against Watataki that will cause him to be removed from his position at AeroCorp. Incriminating evidence can be fabricated as a last resort. Be warned that AeroCorp has some of the most advanced security measures in the world.",
    "baseDifficulty": 2500,
    "rankGain": 60,
    "rankLoss": 15,
    "hpLoss": 50,
    "isStealth": true,
    "isKill": false,
    "weights": {
      "hacking": 0.2,
      "strength": 0.15,
      "defense": 0.15,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 5000,
    "n": 1
  },
  "Operation X": {
    "name": "Operation X",
    "type": "Black Operations",
    "desc": "We have recently discovered an underground publication group called Samizdat. Even though most of their publications are nonsensical conspiracy theories, the average human is gullible enough to believe them. Many of their works discuss Synthoids and pose a threat to society. The publications are spreading rapidly in China and other Eastern countries.\n\nSamizdat has done a good job of keeping hidden and anonymous. However, we've just received intelligence that their base of operations is in Ishima's underground sewer systems. Your task is to investigate the sewer systems and eliminate Samizdat. They must never publish anything again.",
    "baseDifficulty": 3000,
    "rankGain": 75,
    "rankLoss": 15,
    "hpLoss": 100,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 7500,
    "n": 2
  },
  "Operation Titan": {
    "name": "Operation Titan",
    "type": "Black Operations",
    "desc": "Several months ago, Titan Laboratories' Bioengineering department was infiltrated by Synthoids. As far as we know, Titan Laboratories' management has no knowledge about this. We don't know what the Synthoids are up to, but the research that they could be conducting using Titan Laboratories' vast resources is potentially very dangerous.\n\nYour goal is to enter and destroy the Bioengineering department's facility in Aevum. The task is not just to retire the Synthoids there, but also to destroy any information or research at the facility that is relevant to the Synthoids and their goals.",
    "baseDifficulty": 4000,
    "rankGain": 100,
    "rankLoss": 20,
    "hpLoss": 100,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 10000,
    "n": 3
  },
  "Operation Ares": {
    "name": "Operation Ares",
    "type": "Black Operations",
    "desc": "One of our undercover agents, Agent Carter, has informed us of a massive weapons deal going down in Dubai between rogue Russian militants and a radical Synthoid community. These weapons are next-gen plasma and energy weapons. It is critical for the safety of humanity that this deal does not happen.\n\nYour task is to intercept the deal. Leave no survivors.",
    "baseDifficulty": 5000,
    "rankGain": 125,
    "rankLoss": 20,
    "hpLoss": 200,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.25,
      "defense": 0.25,
      "dexterity": 0.25,
      "agility": 0.25,
      "charisma": 0,
      "intelligence": 0
    },
    "decays": {
      "hacking": 0,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 12500,
    "n": 4
  },
  "Operation Archangel": {
    "name": "Operation Archangel",
    "type": "Black Operations",
    "desc": "Our analysts have discovered that the popular Red Rabbit brothel in Amsterdam is run and 'staffed' by MK-VI Synthoids. Intelligence suggests that the profit from this brothel is used to fund a large black market arms trafficking operation.\n\nThe goal of this operation is to take out the leaders that are running the Red Rabbit brothel. Try to limit the number of other casualties, but do what you must to complete the mission.",
    "baseDifficulty": 7500,
    "rankGain": 200,
    "rankLoss": 20,
    "hpLoss": 25,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.3,
      "agility": 0.3,
      "charisma": 0,
      "intelligence": 0
    },
    "decays": {
      "hacking": 0,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 15000,
    "n": 5
  },
  "Operation Juggernaut": {
    "name": "Operation Juggernaut",
    "type": "Black Operations",
    "desc": "The CIA has just encountered a new security threat. A new criminal group, led by a shadowy operative who calls himself Juggernaut, has been smuggling drugs and weapons (including suspected bioweapons) into Sector-12. We also have reason to believe they tried to break into one of Universal Energy's facilities in order to cause a city-wide blackout. The CIA suspects that Juggernaut is a heavily augmented Synthoid and has thus enlisted our help.\n\nYour mission is to eradicate Juggernaut and his followers.",
    "baseDifficulty": 10000,
    "rankGain": 300,
    "rankLoss": 40,
    "hpLoss": 300,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.25,
      "defense": 0.25,
      "dexterity": 0.25,
      "agility": 0.25,
      "charisma": 0,
      "intelligence": 0
    },
    "decays": {
      "hacking": 0,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 20000,
    "n": 6
  },
  "Operation Red Dragon": {
    "name": "Operation Red Dragon",
    "type": "Black Operations",
    "desc": "The Tetrads criminal organization is suspected of reverse-engineering the MK-VI Synthoid design. We believe they altered and possibly improved the design and began manufacturing their own Synthoid models in order to bolster their criminal activities.\n\nYour task is to infiltrate and destroy the Tetrads' base of operations in Los Angeles. Intelligence tells us that their base houses one of their Synthoid manufacturing units.",
    "baseDifficulty": 12500,
    "rankGain": 500,
    "rankLoss": 50,
    "hpLoss": 500,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.05,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.25,
      "agility": 0.25,
      "charisma": 0,
      "intelligence": 0.05
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 25000,
    "n": 7
  },
  "Operation K": {
    "name": "Operation K",
    "type": "Black Operations",
    "desc": "CODE RED SITUATION. Our intelligence tells us that VitaLife has discovered a new android cloning technology. This technology is supposedly capable of cloning Synthoids, not only physically but also their advanced AI modules. We do not believe that VitaLife is trying to use this technology illegally or maliciously, but if any Synthoids were able to infiltrate the corporation and take advantage of this technology, then the results would be catastrophic.\n\nWe do not have the power or jurisdiction to shut this down through legal or political means, so we must resort to a covert operation. Your goal is to destroy this technology and eliminate anyone who was involved in its creation.",
    "baseDifficulty": 15000,
    "rankGain": 750,
    "rankLoss": 60,
    "hpLoss": 1000,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.05,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.25,
      "agility": 0.25,
      "charisma": 0,
      "intelligence": 0.05
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 30000,
    "n": 8
  },
  "Operation Deckard": {
    "name": "Operation Deckard",
    "type": "Black Operations",
    "desc": "Despite your success in eliminating VitaLife's new android-replicating technology in Operation K, we've discovered that a small group of MK-VI Synthoids were able to make off with the schematics and design of the technology before the operation. It is almost a certainty that these Synthoids are some of the rogue MK-VI ones from the Synthoid Uprising.\n\nThe goal of Operation Deckard is to hunt down these Synthoids and retire them. I don't need to tell you how critical this mission is.",
    "baseDifficulty": 20000,
    "rankGain": 1000,
    "rankLoss": 75,
    "hpLoss": 200,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.24,
      "defense": 0.24,
      "dexterity": 0.24,
      "agility": 0.24,
      "charisma": 0,
      "intelligence": 0.04
    },
    "decays": {
      "hacking": 0,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 40000,
    "n": 9
  },
  "Operation Tyrell": {
    "name": "Operation Tyrell",
    "type": "Black Operations",
    "desc": "A week ago, Blade Industries reported a small break-in at one of their Aevum Augmentation storage facilities. We figured out that The Dark Army was behind the heist and didn't think any more of it. However, we've just discovered that several known MK-VI Synthoids were part of that break-in group.\n\nWe cannot have Synthoids upgrading their already-enhanced abilities with augmentations. Your task is to hunt down associated members of The Dark Army and eliminate them.",
    "baseDifficulty": 25000,
    "rankGain": 1500,
    "rankLoss": 100,
    "hpLoss": 500,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 50000,
    "n": 10
  },
  "Operation Wallace": {
    "name": "Operation Wallace",
    "type": "Black Operations",
    "desc": "Based on information gathered from Operation Tyrell, we've discovered that The Dark Army was well aware that there were Synthoids amongst their ranks. Even worse, we believe that The Dark Army is working together with other criminal organizations such as The Syndicate and that they are planning some sort of large-scale takeover of multiple major cities, most notably Aevum. We suspect that Synthoids have infiltrated the ranks of these criminal factions and are trying to stage another Synthoid uprising.\n\nThe best way to deal with this is to prevent it before it even happens. The goal of Operation Wallace is to destroy The Dark Army and The Syndicate factions in Aevum immediately. Leave no survivors.",
    "baseDifficulty": 30000,
    "rankGain": 2000,
    "rankLoss": 150,
    "hpLoss": 1500,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.24,
      "defense": 0.24,
      "dexterity": 0.24,
      "agility": 0.24,
      "charisma": 0,
      "intelligence": 0.04
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 75000,
    "n": 11
  },
  "Operation Shoulder of Orion": {
    "name": "Operation Shoulder of Orion",
    "type": "Black Operations",
    "desc": "China's Solaris Space Systems is secretly launching the first manned spacecraft in over a decade using Synthoids. We believe China is trying to establish the first off-world colonies.\n\nThe mission is to prevent this launch without instigating an international conflict. When you accept this mission, you will be officially disavowed by the NSA and the national government until after you successfully return. In the event of failure, all of the operation's team members must not let themselves be captured alive.",
    "baseDifficulty": 35000,
    "rankGain": 2500,
    "rankLoss": 500,
    "hpLoss": 1500,
    "isStealth": true,
    "isKill": false,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 100000,
    "n": 12
  },
  "Operation Hyron": {
    "name": "Operation Hyron",
    "type": "Black Operations",
    "desc": "Our intelligence tells us that Fulcrum Secret Technologies is developing a quantum supercomputer using human brains as core processors. This supercomputer is rumored to be able to store vast amounts of data and perform computations unmatched by any other supercomputer on the planet. But more importantly, the use of organic human brains means that the supercomputer may be able to reason abstractly and become self-aware.\n\nI do not need to remind you why sentient-level AIs pose a serious threat to all of mankind.\n\nThe research for this project is being conducted at one of Fulcrum Secret Technologies secret facilities in Aevum, codenamed 'Alpha Ranch'. Infiltrate the compound, delete and destroy the work, and then find and kill the project lead.",
    "baseDifficulty": 40000,
    "rankGain": 3000,
    "rankLoss": 1000,
    "hpLoss": 500,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 125000,
    "n": 13
  },
  "Operation Morpheus": {
    "name": "Operation Morpheus",
    "type": "Black Operations",
    "desc": "DreamSense Technologies is an advertising company that uses special technology to transmit their ads into the people's dreams and subconscious. They do this using broadcast transmitter towers. Based on information from our agents and informants in Chongqing, we have reason to believe that one of the broadcast towers there has been compromised by Synthoids and is being used to spread pro-Synthoid propaganda.\n\nThe mission is to destroy this broadcast tower. Speed and stealth are of the utmost importance for this.",
    "baseDifficulty": 45000,
    "rankGain": 4000,
    "rankLoss": 1000,
    "hpLoss": 100,
    "isStealth": true,
    "isKill": false,
    "weights": {
      "hacking": 0.05,
      "strength": 0.15,
      "defense": 0.15,
      "dexterity": 0.3,
      "agility": 0.3,
      "charisma": 0,
      "intelligence": 0.05
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 150000,
    "n": 14
  },
  "Operation Ion Storm": {
    "name": "Operation Ion Storm",
    "type": "Black Operations",
    "desc": "Our analysts have uncovered a gathering of MK-VI Synthoids that have taken up residence in the Sector-12 Slums. We don't know if they are rogue Synthoids from the Uprising, but we do know that they have been stockpiling weapons, money, and other resources. This makes them dangerous.\n\nThis is a full-scale assault operation to find and retire all of these Synthoids in the Sector-12 Slums.",
    "baseDifficulty": 50000,
    "rankGain": 5000,
    "rankLoss": 1000,
    "hpLoss": 5000,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.24,
      "defense": 0.24,
      "dexterity": 0.24,
      "agility": 0.24,
      "charisma": 0,
      "intelligence": 0.04
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 175000,
    "n": 15
  },
  "Operation Annihilus": {
    "name": "Operation Annihilus",
    "type": "Black Operations",
    "desc": "Our superiors have ordered us to eradicate everything and everyone in an underground facility located in Aevum. They tell us that the facility houses many dangerous Synthoids and belongs to a terrorist organization called 'The Covenant'. We have no prior intelligence about this organization, so you are going in blind.",
    "baseDifficulty": 55000,
    "rankGain": 7500,
    "rankLoss": 1000,
    "hpLoss": 10000,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0,
      "strength": 0.24,
      "defense": 0.24,
      "dexterity": 0.24,
      "agility": 0.24,
      "charisma": 0,
      "intelligence": 0.04
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 200000,
    "n": 16
  },
  "Operation Ultron": {
    "name": "Operation Ultron",
    "type": "Black Operations",
    "desc": "OmniTek Incorporated, the original designer and manufacturer of Synthoids, has notified us of a malfunction in their AI design. This malfunction, when triggered, causes MK-VI Synthoids to become radicalized and seek out the destruction of humanity. They say that this bug affects all MK-VI Synthoids, not just the rogue ones from the Uprising.\n\nOmniTek Incorporated has also told us they believe someone has triggered this malfunction in a large group of MK-VI Synthoids, and these newly radicalized Synthoids are now amassing in Volhaven to form a terrorist group called Ultron.\n\nIntelligence suggests Ultron is heavily armed and that their members are augmented. We believe Ultron is making moves to take control of and weaponize DeltaOne's Tactical High-Energy Satellite Laser Array (THESLA).\n\nYour task is to find and destroy Ultron.",
    "baseDifficulty": 60000,
    "rankGain": 10000,
    "rankLoss": 2000,
    "hpLoss": 10000,
    "isStealth": false,
    "isKill": true,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 250000,
    "n": 17
  },
  "Operation Centurion": {
    "name": "Operation Centurion",
    "type": "Black Operations",
    "desc": "D)@#)($M)C0293c40($*)@#D0JUMP3Rm0C<*@#)*$)#02c94830c(#$*D)\n\nThroughout all of humanity's history, we have relied on technology to survive, conquer, and progress. Its advancement became our primary goal. And at the peak of human civilization, technology turned into power. Global, absolute power.\n\nIt seems that the universe is not without a sense of irony.\n\nD)@#)($M)C0293c40($*)@#D0JUMP3Rm0C<*@#)*$)#02c94830c(#$*D)",
    "baseDifficulty": 70000,
    "rankGain": 15000,
    "rankLoss": 5000,
    "hpLoss": 10000,
    "isStealth": false,
    "isKill": false,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 300000,
    "n": 18
  },
  "Operation Vindictus": {
    "name": "Operation Vindictus",
    "type": "Black Operations",
    "desc": "D)@#)($M)C0293c40($*)@#D0JUMP3Rm0C<*@#)*$)#02c94830c(#$*D)\n\nThe bits are all around us. The daemons that hold the Node together can manifest themselves in many different ways.\n\nD)@#)($M)C0293c40($*)@#D0JUMP3Rm0C<*@#)*$)#02c94830c(#$*D)",
    "baseDifficulty": 75000,
    "rankGain": 20000,
    "rankLoss": 20000,
    "hpLoss": 20000,
    "isStealth": false,
    "isKill": false,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 350000,
    "n": 19
  },
  "Operation Daedalus": {
    "name": "Operation Daedalus",
    "type": "Black Operations",
    "desc": "Yesterday we obeyed kings and bent our necks to emperors. Today we kneel only to truth.",
    "baseDifficulty": 80000,
    "rankGain": 40000,
    "rankLoss": 10000,
    "hpLoss": 100000,
    "isStealth": false,
    "isKill": false,
    "weights": {
      "hacking": 0.1,
      "strength": 0.2,
      "defense": 0.2,
      "dexterity": 0.2,
      "agility": 0.2,
      "charisma": 0,
      "intelligence": 0.1
    },
    "decays": {
      "hacking": 0.6,
      "strength": 0.8,
      "defense": 0.8,
      "dexterity": 0.8,
      "agility": 0.8,
      "charisma": 0,
      "intelligence": 0.75
    },
    "reqdRank": 400000,
    "n": 20
  }
};

export const BLADEBURNER_SKILLS: Readonly<Record<BladeburnerSkillName, BladeburnerSkillDef>> = {
  "Blade's Intuition": {
    "name": "Blade's Intuition",
    "baseCost": 3,
    "costInc": 2.1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Total Success Chance": 3
    }
  },
  "Cloak": {
    "name": "Cloak",
    "baseCost": 2,
    "costInc": 1.1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Stealth Success Chance": 5.5
    }
  },
  "Short-Circuit": {
    "name": "Short-Circuit",
    "baseCost": 2,
    "costInc": 2.1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Retirement Success Chance": 5.5
    }
  },
  "Digital Observer": {
    "name": "Digital Observer",
    "baseCost": 2,
    "costInc": 2.1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Operation Success Chance": 4
    }
  },
  "Tracer": {
    "name": "Tracer",
    "baseCost": 2,
    "costInc": 2.1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Contract Success Chance": 4
    }
  },
  "Overclock": {
    "name": "Overclock",
    "baseCost": 3,
    "costInc": 1.4,
    "maxLvl": 90,
    "mults": {
      "Action Time": -1
    }
  },
  "Reaper": {
    "name": "Reaper",
    "baseCost": 2,
    "costInc": 2.1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Effective Strength": 2,
      "Effective Defense": 2,
      "Effective Dexterity": 2,
      "Effective Agility": 2
    }
  },
  "Evasive System": {
    "name": "Evasive System",
    "baseCost": 2,
    "costInc": 2.1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Effective Dexterity": 4,
      "Effective Agility": 4
    }
  },
  "Datamancer": {
    "name": "Datamancer",
    "baseCost": 3,
    "costInc": 1,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Synthoid Data Estimate": 5
    }
  },
  "Cyber's Edge": {
    "name": "Cyber's Edge",
    "baseCost": 1,
    "costInc": 3,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Stamina": 2
    }
  },
  "Hands of Midas": {
    "name": "Hands of Midas",
    "baseCost": 2,
    "costInc": 2.5,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Contract Money": 10
    }
  },
  "Hyperdrive": {
    "name": "Hyperdrive",
    "baseCost": 1,
    "costInc": 2.5,
    "maxLvl": 1.7976931348623157e+308,
    "mults": {
      "Experience Gain": 10
    }
  }
} as Readonly<Record<BladeburnerSkillName, BladeburnerSkillDef>>;

export const BLADEBURNER_GENERAL_ACTIONS: Readonly<Record<string, number>> = {
  Training: 30,
  "Field Analysis": 30,
  Recruitment: 60,
  Diplomacy: 60,
  "Hyperbolic Regeneration Chamber": 60,
  "Incite Violence": 60,
};

export const BLADEBURNER_CITIES = ["Aevum", "Chongqing", "Sector-12", "New Tokyo", "Ishima", "Volhaven"] as const;
