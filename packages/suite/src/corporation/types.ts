/**
 * Corporation (A7) types and v3.0.1 rule tables.
 *
 * Game constants are transcribed from
 * `/home/munkien/.local/share/bitburner-src-3.0.1/src/Corporation/`.
 * Operator tunables live in `config.corporation`.
 *
 * @c1-allow-thresholds — this file is the cited game-rule table; module logic
 * reads these names instead of repeating literals.
 */
import type { Corporation as CorporationConfig, CorpCityName, CorpIndustryName } from "../config/types.ts";

export type { CorporationConfig, CorpCityName, CorpIndustryName };

export type CorpStateName = "START" | "PURCHASE" | "PRODUCTION" | "EXPORT" | "SALE";

export type CorpUnlockName =
  | "Export"
  | "Smart Supply"
  | "Market Research - Demand"
  | "Market Data - Competition"
  | "Shady Accounting"
  | "Government Partnership"
  | "Warehouse API"
  | "Office API";

export type CorpJob =
  | "Operations"
  | "Engineer"
  | "Business"
  | "Management"
  | "Research & Development"
  | "Intern"
  | "Unassigned";

export interface CorpIndustryDef {
  readonly startingCost: number;
  readonly requiredMaterials: Readonly<Record<string, number>>;
  readonly producedMaterials: readonly string[];
  readonly makesProducts: boolean;
  readonly realEstateFactor: number;
  readonly scienceFactor: number;
  readonly hardwareFactor: number;
  readonly robotFactor: number;
  readonly aiCoreFactor: number;
  readonly advertisingFactor: number;
}

export interface CorpMaterialDef {
  readonly name: string;
  readonly size: number;
  readonly demandBase: number;
  readonly demandRange: readonly [number, number];
  readonly competitionBase: number;
  readonly competitionRange: readonly [number, number];
  readonly baseCost: number;
  readonly maxVolatility: number;
  readonly baseMarkup: number;
}

export interface CorpCorporationInfo {
  readonly name: string;
  readonly funds: number;
  readonly revenue: number;
  readonly expenses: number;
  readonly public: boolean;
  readonly totalShares: number;
  readonly numShares: number;
  readonly issuedShares: number;
  readonly investorShares: number;
  readonly sharePrice: number;
  readonly dividendRate: number;
  readonly nextState: CorpStateName;
  readonly prevState: CorpStateName;
  readonly divisions: readonly string[];
  readonly valuation: number;
}

export interface CorpInvestmentOffer {
  readonly funds: number;
  readonly shares: number;
  readonly round: number;
}

export interface CorpDivision {
  readonly name: string;
  readonly industry: CorpIndustryName;
  readonly awareness: number;
  readonly popularity: number;
  readonly productionMult: number;
  readonly researchPoints: number;
  readonly lastCycleRevenue: number;
  readonly lastCycleExpenses: number;
  readonly thisCycleRevenue: number;
  readonly thisCycleExpenses: number;
  readonly numAdVerts: number;
  readonly cities: readonly CorpCityName[];
  readonly products: readonly string[];
  readonly makesProducts: boolean;
  readonly maxProducts: number;
}

export interface CorpOffice {
  readonly city: CorpCityName;
  readonly size: number;
  readonly maxEnergy: number;
  readonly maxMorale: number;
  readonly numEmployees: number;
  readonly avgEnergy: number;
  readonly avgMorale: number;
  readonly totalExperience: number;
  readonly employeeProductionByJob: Readonly<Record<CorpJob, number>>;
  readonly employeeJobs: Readonly<Record<CorpJob, number>>;
}

export interface CorpWarehouse {
  readonly level: number;
  readonly city: CorpCityName;
  readonly size: number;
  readonly sizeUsed: number;
  readonly smartSupplyEnabled: boolean;
}

export interface CorpMaterial {
  readonly name: string;
  readonly stored: number;
  readonly quality: number;
  readonly marketPrice: number;
  readonly desiredSellPrice: string | number;
  readonly desiredSellAmount: string | number;
  readonly buyAmount: number;
  readonly productionAmount: number;
  readonly importAmount: number;
  readonly actualSellAmount: number;
  readonly productionLimit: number | null;
}

/** The exact `ns.corporation` subset the worker and fake may call. */
export interface CorporationPort {
  hasCorporation(): boolean;
  canCreateCorporation(selfFund: boolean): string;
  createCorporation(name: string, selfFund?: boolean): boolean;
  getCorporation(): CorpCorporationInfo;
  getInvestmentOffer(): CorpInvestmentOffer;
  acceptInvestmentOffer(): boolean;
  expandIndustry(industry: CorpIndustryName, divisionName: string): void;
  expandCity(divisionName: string, city: CorpCityName): void;
  getDivision(divisionName: string): CorpDivision;
  hasUnlock(unlockName: CorpUnlockName): boolean;
  getUnlockCost(unlockName: CorpUnlockName): number;
  purchaseUnlock(unlockName: CorpUnlockName): void;
  getOffice(divisionName: string, city: CorpCityName): CorpOffice;
  getOfficeSizeUpgradeCost(divisionName: string, city: CorpCityName, size: number): number;
  upgradeOfficeSize(divisionName: string, city: CorpCityName, size: number): void;
  hireEmployee(divisionName: string, city: CorpCityName, position?: CorpJob): boolean;
  setJobAssignment(divisionName: string, city: CorpCityName, job: Exclude<CorpJob, "Unassigned">, amount: number): boolean;
  getWarehouse(divisionName: string, city: CorpCityName): CorpWarehouse;
  purchaseWarehouse(divisionName: string, city: CorpCityName): void;
  getMaterial(divisionName: string, city: CorpCityName, materialName: string): CorpMaterial;
  buyMaterial(divisionName: string, city: CorpCityName, materialName: string, amt: number): void;
  bulkPurchase(divisionName: string, city: CorpCityName, materialName: string, amt: number): void;
  sellMaterial(divisionName: string, city: CorpCityName, materialName: string, amt: string, price: string): void;
}

export interface CorporationWorkerPort {
  readonly corporation: CorporationPort;
  getPlayer(): { readonly money: number };
  getResetInfo(): import("../orchestrator/ns.ts").ResetInfoView;
  read(path: string): string;
  write(path: string, data: string, mode?: "w" | "a"): void;
  fileExists(path: string, host?: string): boolean;
  sleep(ms: number): Promise<unknown>;
  print(...args: unknown[]): void;
  tprint(...args: unknown[]): void;
}

export interface CorporationDivisionObservation {
  readonly info: CorpDivision;
  readonly office: CorpOffice | null;
  readonly warehouse: CorpWarehouse | null;
  readonly materials: Readonly<Record<string, CorpMaterial>>;
}

export interface CorporationUnlockObservation {
  readonly owned: boolean;
  readonly cost: number;
}

export type CorporationObservation =
  | {
      readonly kind: "no-corporation";
      readonly at: number;
      readonly playerMoney: number;
      readonly bitNode: number;
      readonly hasAccess: boolean;
    }
  | {
      readonly kind: "available";
      readonly at: number;
      readonly playerMoney: number;
      readonly bitNode: number;
      readonly hasAccess: boolean;
      readonly corporation: CorpCorporationInfo;
      readonly investmentOffer: CorpInvestmentOffer;
      readonly unlocks: Readonly<Record<"Office API" | "Warehouse API", CorporationUnlockObservation>>;
      readonly divisions: readonly CorporationDivisionObservation[];
    }
  | { readonly kind: "failed"; readonly at: number; readonly reason: string };

export type CorporationAction =
  | { readonly type: "createCorporation"; readonly name: string; readonly selfFund: boolean; readonly cost: number; readonly reason: string }
  | { readonly type: "expandIndustry"; readonly industry: CorpIndustryName; readonly divisionName: string; readonly cost: number; readonly reason: string }
  | { readonly type: "acceptInvestmentOffer"; readonly round: number; readonly funds: number; readonly reason: string }
  | { readonly type: "purchaseUnlock"; readonly unlock: CorpUnlockName; readonly cost: number; readonly reason: string }
  | { readonly type: "expandCity"; readonly division: string; readonly city: CorpCityName; readonly reason: string }
  | { readonly type: "purchaseWarehouse"; readonly division: string; readonly city: CorpCityName; readonly reason: string }
  | { readonly type: "upgradeOfficeSize"; readonly division: string; readonly city: CorpCityName; readonly increase: number; readonly cost: number; readonly reason: string }
  | { readonly type: "hireEmployee"; readonly division: string; readonly city: CorpCityName; readonly reason: string }
  | { readonly type: "setJobAssignment"; readonly division: string; readonly city: CorpCityName; readonly job: Exclude<CorpJob, "Unassigned">; readonly amount: number; readonly reason: string }
  | { readonly type: "bulkPurchase"; readonly division: string; readonly city: CorpCityName; readonly material: string; readonly amount: number; readonly cost: number; readonly reason: string }
  | { readonly type: "sellMaterial"; readonly division: string; readonly city: CorpCityName; readonly material: string; readonly amount: string; readonly price: string; readonly reason: string };

export interface CorporationDecision {
  readonly actions: readonly CorporationAction[];
  readonly reason: string;
  readonly nextGoal: string;
}

export interface CorporationExecutionResult {
  readonly action: CorporationAction["type"];
  readonly ok: boolean;
  readonly detail: string;
  readonly cost?: number;
  readonly warning?: string;
}

export interface CorporationBudget {
  readonly reserve: number;
  readonly cap: number;
  readonly spent: number;
}

export interface CorporationExecution {
  readonly results: readonly CorporationExecutionResult[];
  readonly budget: CorporationBudget;
  readonly spendStop: string | null;
}

export interface CorporationStatus {
  readonly at: number;
  readonly state: "running" | "disabled" | "unavailable";
  readonly reason: string;
  readonly corporation: string | null;
  readonly funds: number;
  readonly revenue: number;
  readonly expenses: number;
  readonly division: string | null;
  readonly industry: CorpIndustryName | null;
  readonly divisionProfit: number;
  readonly budget: CorporationBudget;
  readonly nextEvalAt: number;
  readonly configWarnings: readonly string[];
  readonly lastError: string | null;
}

export const CORP_CONSTANTS = {
  /** `Corporation/data/Constants.ts` and helpers.ts. */
  createCost: 150e9,
  initialShares: 1e9,
  warehouseInitialCost: 5e9,
  warehouseInitialSize: 100,
  warehouseSizeUpgradeCostBase: 1e9,
  warehouseSizeUpgradeGrowth: 1.07,
  officeInitialCost: 4e9,
  officeInitialSize: 3,
  officeSizeUpgradeBaseDivisor: 0.09,
  officeSizeUpgradeMultiplier: 1.09,
  secondsPerMarketCycle: 10,
  gameCyclesPerCorpStateCycle: 10,
  cyclesPerSecond: 5,
  baseProductProfitMult: 5,
  maxProductsBase: 3,
  fundingRoundShares: [0.1, 0.35, 0.25, 0.2],
  fundingRoundMultiplier: [3, 2, 2, 1.5],
  valuationBase: 10e9,
  valuationFundsDivisor: 3,
  websiteValuationFactor: 315e3,
  numberOfOfficesGrowth: 1.0079741404289038,
  employeeSalaryMultiplier: 3,
  employeeDefaultStat: 75,
  employeeExpGainPerCycle: 0.0015,
  jobWeights: {
    Operations: 0.5,
    Engineer: 0.2,
    Business: 0.1,
    Management: 0.1,
    "Research & Development": 0.1,
  },
} as const;

export const CORP_UNLOCK_COSTS: Readonly<Record<CorpUnlockName, number>> = {
  "Export": 20000000000,
  "Smart Supply": 25000000000,
  "Market Research - Demand": 5000000000,
  "Market Data - Competition": 5000000000,
  "Shady Accounting": 500000000000000,
  "Government Partnership": 2000000000000000,
  "Warehouse API": 50000000000,
  "Office API": 50000000000
};

export const CORP_INDUSTRIES: Readonly<Record<CorpIndustryName, CorpIndustryDef>> = {
  "Water Utilities": {
    "startingCost": 150000000000,
    "requiredMaterials": {
      "Hardware": 0.1
    },
    "producedMaterials": [
      "Water"
    ],
    "makesProducts": false,
    "realEstateFactor": 0.5,
    "scienceFactor": 0.6,
    "hardwareFactor": 0,
    "robotFactor": 0.4,
    "aiCoreFactor": 0.4,
    "advertisingFactor": 0.08
  },
  "Agriculture": {
    "startingCost": 40000000000,
    "requiredMaterials": {
      "Water": 0.5,
      "Chemicals": 0.2
    },
    "producedMaterials": [
      "Plants",
      "Food"
    ],
    "makesProducts": false,
    "realEstateFactor": 0.72,
    "scienceFactor": 0.5,
    "hardwareFactor": 0.2,
    "robotFactor": 0.3,
    "aiCoreFactor": 0.3,
    "advertisingFactor": 0.04
  },
  "Fishing": {
    "startingCost": 80000000000,
    "requiredMaterials": {
      "Plants": 0.5
    },
    "producedMaterials": [
      "Food"
    ],
    "makesProducts": false,
    "realEstateFactor": 0.15,
    "scienceFactor": 0.35,
    "hardwareFactor": 0.35,
    "robotFactor": 0.5,
    "aiCoreFactor": 0.2,
    "advertisingFactor": 0.08
  },
  "Mining": {
    "startingCost": 300000000000,
    "requiredMaterials": {
      "Hardware": 0.1
    },
    "producedMaterials": [
      "Ore",
      "Minerals"
    ],
    "makesProducts": false,
    "realEstateFactor": 0.3,
    "scienceFactor": 0.26,
    "hardwareFactor": 0.4,
    "robotFactor": 0.45,
    "aiCoreFactor": 0.45,
    "advertisingFactor": 0.06
  },
  "Refinery": {
    "startingCost": 50000000000,
    "requiredMaterials": {
      "Ore": 1
    },
    "producedMaterials": [
      "Metal"
    ],
    "makesProducts": false,
    "realEstateFactor": 0.3,
    "scienceFactor": 0.5,
    "hardwareFactor": 0.5,
    "robotFactor": 0.4,
    "aiCoreFactor": 0.3,
    "advertisingFactor": 0.04
  },
  "Restaurant": {
    "startingCost": 10000000000,
    "requiredMaterials": {
      "Food": 0.5,
      "Water": 0.5
    },
    "producedMaterials": [],
    "makesProducts": true,
    "realEstateFactor": 0.05,
    "scienceFactor": 0.12,
    "hardwareFactor": 0.15,
    "robotFactor": 0.3,
    "aiCoreFactor": 0.25,
    "advertisingFactor": 0.25
  },
  "Tobacco": {
    "startingCost": 20000000000,
    "requiredMaterials": {
      "Plants": 1
    },
    "producedMaterials": [],
    "makesProducts": true,
    "realEstateFactor": 0.15,
    "scienceFactor": 0.75,
    "hardwareFactor": 0.15,
    "robotFactor": 0.2,
    "aiCoreFactor": 0.15,
    "advertisingFactor": 0.2
  },
  "Chemical": {
    "startingCost": 70000000000,
    "requiredMaterials": {
      "Plants": 1,
      "Water": 0.5
    },
    "producedMaterials": [
      "Chemicals"
    ],
    "makesProducts": false,
    "realEstateFactor": 0.25,
    "scienceFactor": 0.75,
    "hardwareFactor": 0.2,
    "robotFactor": 0.25,
    "aiCoreFactor": 0.2,
    "advertisingFactor": 0.07
  },
  "Pharmaceutical": {
    "startingCost": 200000000000,
    "requiredMaterials": {
      "Chemicals": 2,
      "Water": 0.5
    },
    "producedMaterials": [
      "Drugs"
    ],
    "makesProducts": true,
    "realEstateFactor": 0.05,
    "scienceFactor": 0.8,
    "hardwareFactor": 0.15,
    "robotFactor": 0.25,
    "aiCoreFactor": 0.2,
    "advertisingFactor": 0.16
  },
  "Computer Hardware": {
    "startingCost": 500000000000,
    "requiredMaterials": {
      "Metal": 2
    },
    "producedMaterials": [
      "Hardware"
    ],
    "makesProducts": true,
    "realEstateFactor": 0.2,
    "scienceFactor": 0.62,
    "hardwareFactor": 0.36,
    "robotFactor": 0.36,
    "aiCoreFactor": 0.19,
    "advertisingFactor": 0.17
  },
  "Robotics": {
    "startingCost": 1000000000000,
    "requiredMaterials": {
      "Hardware": 5,
      "AI Cores": 3
    },
    "producedMaterials": [
      "Robots"
    ],
    "makesProducts": true,
    "realEstateFactor": 0.32,
    "scienceFactor": 0.65,
    "hardwareFactor": 0.19,
    "robotFactor": 0,
    "aiCoreFactor": 0.36,
    "advertisingFactor": 0.18
  },
  "Software": {
    "startingCost": 25000000000,
    "requiredMaterials": {
      "Hardware": 0.5
    },
    "producedMaterials": [
      "AI Cores"
    ],
    "makesProducts": true,
    "realEstateFactor": 0.15,
    "scienceFactor": 0.62,
    "hardwareFactor": 0.25,
    "robotFactor": 0.05,
    "aiCoreFactor": 0.18,
    "advertisingFactor": 0.16
  },
  "Healthcare": {
    "startingCost": 750000000000,
    "requiredMaterials": {
      "Robots": 10,
      "AI Cores": 5,
      "Drugs": 5,
      "Food": 5
    },
    "producedMaterials": [],
    "makesProducts": true,
    "realEstateFactor": 0.1,
    "scienceFactor": 0.75,
    "hardwareFactor": 0.1,
    "robotFactor": 0.1,
    "aiCoreFactor": 0.1,
    "advertisingFactor": 0.11
  },
  "Real Estate": {
    "startingCost": 600000000000,
    "requiredMaterials": {
      "Metal": 5,
      "Plants": 1,
      "Water": 2,
      "Hardware": 4
    },
    "producedMaterials": [
      "Real Estate"
    ],
    "makesProducts": true,
    "realEstateFactor": 0,
    "scienceFactor": 0.05,
    "hardwareFactor": 0.05,
    "robotFactor": 0.6,
    "aiCoreFactor": 0.6,
    "advertisingFactor": 0.25
  }
};

export const CORP_MATERIALS: Readonly<Record<string, CorpMaterialDef>> = {
  "Water": {
    "name": "Water",
    "size": 0.05,
    "demandBase": 75,
    "demandRange": [
      65,
      85
    ],
    "competitionBase": 50,
    "competitionRange": [
      40,
      60
    ],
    "baseCost": 1500,
    "maxVolatility": 0.2,
    "baseMarkup": 6
  },
  "Ore": {
    "name": "Ore",
    "size": 0.01,
    "demandBase": 50,
    "demandRange": [
      40,
      60
    ],
    "competitionBase": 80,
    "competitionRange": [
      65,
      95
    ],
    "baseCost": 500,
    "maxVolatility": 0.2,
    "baseMarkup": 6
  },
  "Minerals": {
    "name": "Minerals",
    "size": 0.04,
    "demandBase": 75,
    "demandRange": [
      60,
      90
    ],
    "competitionBase": 80,
    "competitionRange": [
      65,
      95
    ],
    "baseCost": 500,
    "maxVolatility": 0.2,
    "baseMarkup": 6
  },
  "Food": {
    "name": "Food",
    "size": 0.03,
    "demandBase": 80,
    "demandRange": [
      70,
      90
    ],
    "competitionBase": 60,
    "competitionRange": [
      35,
      85
    ],
    "baseCost": 5000,
    "maxVolatility": 1,
    "baseMarkup": 3
  },
  "Plants": {
    "name": "Plants",
    "size": 0.05,
    "demandBase": 70,
    "demandRange": [
      20,
      90
    ],
    "competitionBase": 50,
    "competitionRange": [
      30,
      70
    ],
    "baseCost": 3000,
    "maxVolatility": 0.6,
    "baseMarkup": 3.75
  },
  "Metal": {
    "name": "Metal",
    "size": 0.1,
    "demandBase": 80,
    "demandRange": [
      75,
      85
    ],
    "competitionBase": 70,
    "competitionRange": [
      60,
      80
    ],
    "baseCost": 2650,
    "maxVolatility": 1,
    "baseMarkup": 6
  },
  "Hardware": {
    "name": "Hardware",
    "size": 0.06,
    "demandBase": 85,
    "demandRange": [
      80,
      90
    ],
    "competitionBase": 80,
    "competitionRange": [
      65,
      95
    ],
    "baseCost": 8000,
    "maxVolatility": 0.5,
    "baseMarkup": 1
  },
  "Chemicals": {
    "name": "Chemicals",
    "size": 0.05,
    "demandBase": 55,
    "demandRange": [
      40,
      70
    ],
    "competitionBase": 60,
    "competitionRange": [
      40,
      80
    ],
    "baseCost": 9000,
    "maxVolatility": 1.2,
    "baseMarkup": 2
  },
  "Drugs": {
    "name": "Drugs",
    "size": 0.02,
    "demandBase": 60,
    "demandRange": [
      45,
      75
    ],
    "competitionBase": 70,
    "competitionRange": [
      40,
      99
    ],
    "baseCost": 40000,
    "maxVolatility": 1.6,
    "baseMarkup": 1
  },
  "Robots": {
    "name": "Robots",
    "size": 0.5,
    "demandBase": 90,
    "demandRange": [
      80,
      99
    ],
    "competitionBase": 90,
    "competitionRange": [
      80,
      99
    ],
    "baseCost": 75000,
    "maxVolatility": 0.5,
    "baseMarkup": 1
  },
  "AI Cores": {
    "name": "AI Cores",
    "size": 0.1,
    "demandBase": 90,
    "demandRange": [
      80,
      99
    ],
    "competitionBase": 90,
    "competitionRange": [
      80,
      99
    ],
    "baseCost": 15000,
    "maxVolatility": 0.8,
    "baseMarkup": 0.5
  },
  "Real Estate": {
    "name": "Real Estate",
    "size": 0.005,
    "demandBase": 50,
    "demandRange": [
      5,
      99
    ],
    "competitionBase": 50,
    "competitionRange": [
      25,
      75
    ],
    "baseCost": 80000,
    "maxVolatility": 1.5,
    "baseMarkup": 1.5
  }
};

export const CORP_JOBS: readonly CorpJob[] = ["Operations", "Engineer", "Business", "Management", "Research & Development", "Intern", "Unassigned"];
