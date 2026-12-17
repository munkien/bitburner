/**
 * BitNode campaign types (A13/K7).
 *
 * Multipliers are the subset of v3.0.1 `BitNodeMultipliers` the suite uses to
 * identify the active BitNode and adapt its strategy. The values are game
 * rules, transcribed in `profiles.ts`.
 */
export type CampaignModule =
  | "hacking"
  | "contracts"
  | "hacknet"
  | "stocks"
  | "sleeves"
  | "gang"
  | "corporation"
  | "bladeburner";

export type CampaignFocus =
  | "progression"
  | "hacking"
  | "gang"
  | "corporation"
  | "bladeburner"
  | "stocks"
  | "hacknet"
  | "sleeves"
  | "stanek"
  | "go"
  | "darknet";

export interface BitNodeMultiplierValues {
  readonly HackingLevelMultiplier: number;
  readonly HackExpGain: number;
  readonly ServerMaxMoney: number;
  readonly ServerGrowthRate: number;
  readonly ServerStartingMoney: number;
  readonly ServerStartingSecurity: number;
  readonly ScriptHackMoney: number;
  readonly ScriptHackMoneyGain: number;
  readonly CrimeMoney: number;
  readonly FactionWorkRepGain: number;
  readonly FactionPassiveRepGain: number;
  readonly FavorToDonateToFaction: number;
  readonly GangSoftcap: number;
  readonly GangUniqueAugs: number;
  readonly CorporationValuation: number;
  readonly CorporationSoftcap: number;
  readonly CorporationDivisions: number;
  readonly BladeburnerRank: number;
  readonly BladeburnerSkillCost: number;
  readonly HacknetNodeMoney: number;
  readonly CodingContractMoney: number;
  readonly AugmentationMoneyCost: number;
  readonly AugmentationRepCost: number;
  readonly DaedalusAugsRequirement: number;
  readonly WorldDaemonDifficulty: number;
  readonly CloudServerCost: number;
  readonly CloudServerSoftcap: number;
  readonly CloudServerLimit: number;
  readonly CloudServerMaxRam: number;
  readonly HomeComputerRamCost: number;
  readonly FourSigmaMarketDataCost: number;
  readonly FourSigmaMarketDataApiCost: number;
}

export interface BitNodeProfile {
  readonly node: number;
  readonly name: string;
  readonly focus: CampaignFocus;
  readonly recommendedModules: readonly CampaignModule[];
  readonly multipliers: BitNodeMultiplierValues;
}

export interface BitNodeStrategy extends BitNodeProfile {
  /** Whether the multipliers came from `getBitNodeMultipliers()` or the profile table. */
  readonly multiplierSource: "api" | "profile";
  readonly level: number;
}

/** Observation slice the orchestrator stores for the current BitNode. */
export interface BitNodeObservation {
  readonly node: number;
  readonly level: number;
  readonly multipliers: BitNodeMultiplierValues;
  readonly multiplierSource: "api" | "profile";
  readonly strategy: BitNodeStrategy;
}
