/**
 * BitNode profiles for all fifteen valid BitNodes (A13/K7).
 *
 * BitNodes 2-11 transcribe the v3.0.1 `BitNodeMultipliers`
 * (`BitNode/BitNode.tsx:570-923`), BN12 uses its level-scaled case
 * (`:924-995`), and BN1 uses the default multiplier table.
 * BitNodes 13-15 come from v3.0.1 `BitNode/BitNode.tsx` cases 13-15
 * (`:996-1121`) and use the v3.0.1 BitNode names from that same file.
 *
 * @c1-allow-thresholds — these are v3.0.1 game rules, not config tunables.
 */
import type {
  BitNodeMultiplierValues,
  BitNodeProfile,
  CampaignFocus,
  CampaignModule,
} from "./types.ts";

type PartialMultipliers = Partial<BitNodeMultiplierValues>;

const BASE_MULTIPLIERS: BitNodeMultiplierValues = {
  HackingLevelMultiplier: 1,
  HackExpGain: 1,
  ServerMaxMoney: 1,
  ServerGrowthRate: 1,
  ServerStartingMoney: 1,
  ServerStartingSecurity: 1,
  ScriptHackMoney: 1,
  ScriptHackMoneyGain: 1,
  CrimeMoney: 1,
  FactionWorkRepGain: 1,
  FactionPassiveRepGain: 1,
  FavorToDonateToFaction: 1,
  GangSoftcap: 1,
  GangUniqueAugs: 1,
  CorporationValuation: 1,
  CorporationSoftcap: 1,
  CorporationDivisions: 1,
  BladeburnerRank: 1,
  BladeburnerSkillCost: 1,
  HacknetNodeMoney: 1,
  CodingContractMoney: 1,
  AugmentationMoneyCost: 1,
  AugmentationRepCost: 1,
  DaedalusAugsRequirement: 30,
  WorldDaemonDifficulty: 1,
  CloudServerCost: 1,
  CloudServerSoftcap: 1,
  CloudServerLimit: 1,
  CloudServerMaxRam: 1,
  HomeComputerRamCost: 1,
  FourSigmaMarketDataCost: 1,
  FourSigmaMarketDataApiCost: 1,
};

const OVERRIDES: Readonly<Record<number, PartialMultipliers>> = {
  1: {},
  2: {
    HackingLevelMultiplier: 0.8,
    ServerGrowthRate: 0.8,
    ServerMaxMoney: 0.08,
    ServerStartingMoney: 0.4,
    CloudServerSoftcap: 1.3,
    CrimeMoney: 3,
    FactionPassiveRepGain: 0,
    FactionWorkRepGain: 0.5,
    CorporationSoftcap: 0.9,
    CorporationDivisions: 0.9,
    WorldDaemonDifficulty: 5,
  },
  3: {
    HackingLevelMultiplier: 0.8,
    ServerGrowthRate: 0.2,
    ServerMaxMoney: 0.04,
    ServerStartingMoney: 0.2,
    HomeComputerRamCost: 1.5,
    CloudServerCost: 2,
    CloudServerSoftcap: 1.3,
    CrimeMoney: 0.25,
    HacknetNodeMoney: 0.25,
    ScriptHackMoney: 0.2,
    FavorToDonateToFaction: 0.5,
    AugmentationMoneyCost: 3,
    AugmentationRepCost: 3,
    GangSoftcap: 0.9,
    GangUniqueAugs: 0.5,
    WorldDaemonDifficulty: 2,
  },
  4: {
    ServerMaxMoney: 0.1125,
    ServerStartingMoney: 0.75,
    CloudServerSoftcap: 1.2,
    CrimeMoney: 0.2,
    HacknetNodeMoney: 0.05,
    ScriptHackMoney: 0.2,
    HackExpGain: 0.4,
    FactionWorkRepGain: 0.75,
    GangUniqueAugs: 0.5,
    WorldDaemonDifficulty: 3,
  },
  5: {
    ServerStartingSecurity: 2,
    ServerStartingMoney: 0.5,
    CloudServerSoftcap: 1.2,
    CrimeMoney: 0.5,
    HacknetNodeMoney: 0.2,
    ScriptHackMoney: 0.15,
    HackExpGain: 0.5,
    AugmentationMoneyCost: 2,
    CorporationValuation: 0.75,
    CorporationDivisions: 0.75,
    GangUniqueAugs: 0.5,
    WorldDaemonDifficulty: 1.5,
  },
  6: {
    HackingLevelMultiplier: 0.35,
    ServerMaxMoney: 0.2,
    ServerStartingMoney: 0.5,
    ServerStartingSecurity: 1.5,
    CloudServerSoftcap: 2,
    CrimeMoney: 0.75,
    HacknetNodeMoney: 0.2,
    ScriptHackMoney: 0.75,
    HackExpGain: 0.25,
    CorporationValuation: 0.2,
    CorporationSoftcap: 0.9,
    CorporationDivisions: 0.8,
    GangSoftcap: 0.7,
    GangUniqueAugs: 0.2,
    DaedalusAugsRequirement: 35,
    WorldDaemonDifficulty: 2,
  },
  7: {
    HackingLevelMultiplier: 0.35,
    ServerMaxMoney: 0.2,
    ServerStartingMoney: 0.5,
    ServerStartingSecurity: 1.5,
    CloudServerSoftcap: 2,
    CrimeMoney: 0.75,
    HacknetNodeMoney: 0.2,
    ScriptHackMoney: 0.5,
    HackExpGain: 0.25,
    AugmentationMoneyCost: 3,
    FourSigmaMarketDataCost: 2,
    FourSigmaMarketDataApiCost: 2,
    CorporationValuation: 0.2,
    CorporationSoftcap: 0.9,
    CorporationDivisions: 0.8,
    BladeburnerRank: 0.6,
    BladeburnerSkillCost: 2,
    GangSoftcap: 0.7,
    GangUniqueAugs: 0.2,
    DaedalusAugsRequirement: 35,
    WorldDaemonDifficulty: 2,
  },
  8: {
    CloudServerSoftcap: 4,
    CrimeMoney: 0,
    HacknetNodeMoney: 0,
    ScriptHackMoney: 0.3,
    ScriptHackMoneyGain: 0,
    CodingContractMoney: 0,
    FavorToDonateToFaction: 0,
    CorporationValuation: 0,
    CorporationSoftcap: 0,
    CorporationDivisions: 0,
    BladeburnerRank: 0,
    GangSoftcap: 0,
    GangUniqueAugs: 0,
  },
  9: {
    HackingLevelMultiplier: 0.5,
    ServerMaxMoney: 0.01,
    ServerStartingMoney: 0.1,
    ServerStartingSecurity: 2.5,
    HomeComputerRamCost: 5,
    CloudServerLimit: 0,
    CrimeMoney: 0.5,
    ScriptHackMoney: 0.1,
    HackExpGain: 0.05,
    FourSigmaMarketDataCost: 5,
    FourSigmaMarketDataApiCost: 4,
    CorporationValuation: 0.5,
    CorporationSoftcap: 0.75,
    CorporationDivisions: 0.8,
    BladeburnerRank: 0.9,
    BladeburnerSkillCost: 1.2,
    GangSoftcap: 0.8,
    GangUniqueAugs: 0.25,
    WorldDaemonDifficulty: 2,
  },
  10: {
    HackingLevelMultiplier: 0.35,
    HomeComputerRamCost: 1.5,
    CloudServerCost: 5,
    CloudServerSoftcap: 1.1,
    CloudServerLimit: 0.6,
    CloudServerMaxRam: 0.5,
    CrimeMoney: 0.5,
    HacknetNodeMoney: 0.5,
    ScriptHackMoney: 0.5,
    CodingContractMoney: 0.5,
    AugmentationMoneyCost: 5,
    AugmentationRepCost: 2,
    CorporationValuation: 0.5,
    CorporationSoftcap: 0.9,
    CorporationDivisions: 0.9,
    BladeburnerRank: 0.8,
    GangSoftcap: 0.9,
    GangUniqueAugs: 0.25,
    WorldDaemonDifficulty: 2,
  },
  11: {
    HackingLevelMultiplier: 0.6,
    ServerGrowthRate: 0.2,
    ServerMaxMoney: 0.01,
    ServerStartingMoney: 0.1,
    CrimeMoney: 3,
    HacknetNodeMoney: 0.1,
    CodingContractMoney: 0.25,
    HackExpGain: 0.5,
    AugmentationMoneyCost: 2,
    FourSigmaMarketDataCost: 4,
    FourSigmaMarketDataApiCost: 4,
    CorporationValuation: 0.1,
    CorporationSoftcap: 0.9,
    CorporationDivisions: 0.9,
    GangUniqueAugs: 0.75,
    WorldDaemonDifficulty: 1.5,
  },
  // v3.0.1 BitNode/BitNode.tsx:996-1043 (They're lunatics).
  13: {
    HackingLevelMultiplier: 0.25,
    CloudServerSoftcap: 1.6,
    ServerMaxMoney: 0.3375,
    ServerStartingMoney: 0.75,
    ServerStartingSecurity: 3,
    CrimeMoney: 0.4,
    HacknetNodeMoney: 0.4,
    ScriptHackMoney: 0.2,
    CodingContractMoney: 0.4,
    HackExpGain: 0.1,
    FactionWorkRepGain: 0.6,
    FourSigmaMarketDataCost: 10,
    FourSigmaMarketDataApiCost: 10,
    CorporationValuation: 0.001,
    CorporationSoftcap: 0.4,
    CorporationDivisions: 0.4,
    BladeburnerRank: 0.45,
    BladeburnerSkillCost: 2,
    GangSoftcap: 0.3,
    GangUniqueAugs: 0.1,
    WorldDaemonDifficulty: 3,
  },
  // v3.0.1 BitNode/BitNode.tsx:1044-1087 (IPvGO Subnet Takeover).
  14: {
    HackingLevelMultiplier: 0.4,
    ServerMaxMoney: 0.7,
    ServerStartingMoney: 0.5,
    ServerStartingSecurity: 1.5,
    CrimeMoney: 0.75,
    HacknetNodeMoney: 0.25,
    ScriptHackMoney: 0.3,
    AugmentationMoneyCost: 1.5,
    FactionWorkRepGain: 0.2,
    CorporationValuation: 0.4,
    CorporationSoftcap: 0.9,
    CorporationDivisions: 0.8,
    BladeburnerRank: 0.6,
    BladeburnerSkillCost: 2,
    GangSoftcap: 0.7,
    GangUniqueAugs: 0.4,
    WorldDaemonDifficulty: 5,
  },
  // v3.0.1 BitNode/BitNode.tsx:1089-1121 (The Secrets of the Dark Net).
  15: {
    HackingLevelMultiplier: 0.6,
    ServerMaxMoney: 0.8,
    ServerStartingMoney: 0.5,
    ServerStartingSecurity: 1.5,
    AugmentationMoneyCost: 3,
    CorporationValuation: 0.2,
    CorporationSoftcap: 0.4,
    CorporationDivisions: 0.4,
    DaedalusAugsRequirement: 20,
    BladeburnerRank: 0.2,
    BladeburnerSkillCost: 3,
    GangUniqueAugs: 0.3,
    WorldDaemonDifficulty: 2,
  },
};

/** Every BitNode valid in v3.0.1 (`BitNode/Constants.ts:1`). */
export const VALID_BITNODES: readonly number[] = Object.freeze([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
]);

/** Default campaign order (config can select any unique BitNodes 1-15). */
export const CAMPAIGN_SEQUENCE: readonly number[] = Object.freeze([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
]);

export const BITNODE_NAMES: Readonly<Record<number, string>> = {
  1: "Source Genesis",
  2: "Rise of the Underworld",
  3: "Corporatocracy",
  4: "The Singularity",
  5: "Artificial Intelligence",
  6: "Bladeburners",
  7: "Bladeburners 2079",
  8: "Ghost of Wall Street",
  9: "Hacktocracy",
  10: "Digital Carbon",
  11: "The Big Crash",
  12: "The Recursion",
  13: "They're lunatics",
  14: "IPvGO Subnet Takeover",
  15: "The Secrets of the Dark Net",
};

const STRATEGY: Readonly<
  Record<number, { focus: CampaignFocus; modules: readonly CampaignModule[] }>
> = {
  1: { focus: "hacking", modules: ["hacking", "contracts", "hacknet"] },
  2: { focus: "gang", modules: ["gang", "hacking", "contracts"] },
  3: { focus: "corporation", modules: ["corporation", "hacking", "contracts"] },
  4: { focus: "progression", modules: ["hacking", "contracts", "hacknet", "stocks"] },
  5: { focus: "progression", modules: ["hacking", "contracts", "stocks"] },
  6: { focus: "bladeburner", modules: ["bladeburner", "hacking", "contracts"] },
  7: { focus: "bladeburner", modules: ["bladeburner", "hacking", "contracts"] },
  8: { focus: "stocks", modules: ["stocks", "hacking", "contracts"] },
  9: { focus: "hacknet", modules: ["hacknet", "hacking", "contracts"] },
  10: { focus: "sleeves", modules: ["sleeves", "hacking", "contracts"] },
  11: { focus: "hacking", modules: ["hacking", "contracts", "stocks"] },
  12: {
    focus: "progression",
    modules: [
      "hacking",
      "contracts",
      "hacknet",
      "stocks",
      "sleeves",
      "gang",
      "corporation",
      "bladeburner",
    ],
  },
  // BN13-15 focuses name their v3.0.1 BitNode theme. The theme-specific
  // Stanek's Gift, IPvGO and darknet mechanics have no suite module yet, so
  // recommendedModules stay limited to implemented modules.
  13: { focus: "stanek", modules: ["hacking", "contracts", "hacknet"] },
  14: { focus: "go", modules: ["stocks", "hacking", "contracts"] },
  15: { focus: "darknet", modules: ["hacking", "contracts", "hacknet"] },
};

const BN12_SCALE = 1.02;
const BN12_LEVEL_MIN = 1;
const BN12_LEVEL_MAX = 4;

/** Resolve the multiplier table for a BitNode at a Source-File level. */
export function bitNodeProfileMultipliers(node: number, level = 1): BitNodeMultiplierValues {
  if (node === 12) {
    const lvl = Math.min(BN12_LEVEL_MAX, Math.max(BN12_LEVEL_MIN, Math.trunc(level)));
    const inc = Math.pow(BN12_SCALE, lvl);
    const dec = 1 / inc;
    return {
      ...BASE_MULTIPLIERS,
      DaedalusAugsRequirement: Math.floor(Math.min(BASE_MULTIPLIERS.DaedalusAugsRequirement + inc, 40)),
      HackingLevelMultiplier: dec,
      HackExpGain: dec,
      ServerMaxMoney: dec * dec,
      ServerGrowthRate: dec,
      ServerStartingMoney: dec,
      ServerStartingSecurity: 1.5,
      ScriptHackMoney: dec,
      CrimeMoney: dec,
      FactionWorkRepGain: dec,
      FactionPassiveRepGain: dec,
      FavorToDonateToFaction: inc,
      GangSoftcap: 0.8,
      GangUniqueAugs: dec,
      CorporationValuation: dec,
      CorporationSoftcap: 0.8,
      CorporationDivisions: 0.5,
      BladeburnerRank: dec,
      BladeburnerSkillCost: inc,
      HacknetNodeMoney: dec,
      CodingContractMoney: dec,
      AugmentationMoneyCost: inc,
      AugmentationRepCost: inc,
      WorldDaemonDifficulty: inc,
      CloudServerCost: inc,
      CloudServerSoftcap: inc,
      CloudServerLimit: dec,
      CloudServerMaxRam: dec,
      HomeComputerRamCost: inc,
      FourSigmaMarketDataCost: inc,
      FourSigmaMarketDataApiCost: inc,
    };
  }
  const override = OVERRIDES[node] ?? {};
  return { ...BASE_MULTIPLIERS, ...override };
}

export function bitNodeProfile(node: number, level = 1): BitNodeProfile {
  const strategy = STRATEGY[node] ?? STRATEGY[1]!;
  return {
    node,
    name: BITNODE_NAMES[node] ?? `BitNode ${node}`,
    focus: strategy.focus,
    recommendedModules: strategy.modules,
    multipliers: bitNodeProfileMultipliers(node, level),
  };
}

/** Candidate Source-File levels for BN12 (active SF level + 1). */
export const BN12_LEVELS: readonly number[] = Object.freeze([1, 2, 3, 4]);
