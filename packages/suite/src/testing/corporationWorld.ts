/**
 * Deterministic fake corporation world for A7 tests and simulations.
 * Models the subset of v3.0.1 `ns.corporation` used by the core worker:
 * creation, divisions, unlocks, offices/employees, warehouses/materials and a
 * compact STEADY-STATE market process (START → PURCHASE → PRODUCTION → EXPORT →
 * SALE) so a division can become profitable in simulation.
 */
import {
  CORP_CONSTANTS,
  CORP_INDUSTRIES,
  CORP_MATERIALS,
  CORP_UNLOCK_COSTS,
  type CorpCityName,
  type CorpCorporationInfo,
  type CorpDivision,
  type CorpIndustryName,
  type CorpInvestmentOffer,
  type CorpJob,
  type CorpMaterial,
  type CorpMaterialDef,
  type CorpOffice,
  type CorpUnlockName,
  type CorpWarehouse,
  type CorporationPort,
} from "../corporation/types.ts";
import {
  emptyJobs,
  employeeProductionByJob,
  hasCorporationAccess,
  investmentOffer,
  materialSize,
  officeProductivity,
  officeSizeUpgradeCost,
  privateValuation,
} from "../corporation/rules.ts";
import type {
  FixtureCorporationWorld,
  FixtureCorpDivision,
} from "./fixtures.ts";
import type { ResetInfoView } from "../orchestrator/ns.ts";

interface MaterialState {
  name: string;
  stored: number;
  quality: number;
  marketPrice: number;
  averagePrice: number;
  buyAmount: number;
  actualSellAmount: number;
  productionAmount: number;
  importAmount: number;
  desiredSellAmount: string | number;
  desiredSellPrice: string | number;
  productionLimit: number | null;
}

interface OfficeState {
  city: CorpCityName;
  size: number;
  numEmployees: number;
  employeeJobs: Record<CorpJob, number>;
  employeeNextJobs: Record<CorpJob, number>;
  totalExperience: number;
  avgEnergy: number;
  avgMorale: number;
  avgIntelligence: number;
  avgCharisma: number;
  avgCreativity: number;
  avgEfficiency: number;
  employeeProductionByJob: Record<CorpJob, number>;
}

interface WarehouseState {
  city: CorpCityName;
  level: number;
  size: number;
  materials: Record<string, MaterialState>;
  smartSupplyEnabled: boolean;
}

interface DivisionState {
  name: string;
  industry: CorpIndustryName;
  awareness: number;
  popularity: number;
  productionMult: number;
  researchPoints: number;
  lastCycleRevenue: number;
  lastCycleExpenses: number;
  thisCycleRevenue: number;
  thisCycleExpenses: number;
  numAdVerts: number;
  products: string[];
  makesProducts: boolean;
  maxProducts: number;
  offices: Map<CorpCityName, OfficeState>;
  warehouses: Map<CorpCityName, WarehouseState>;
}

interface CorpState {
  name: string;
  funds: number;
  revenue: number;
  expenses: number;
  public: boolean;
  totalShares: number;
  numShares: number;
  issuedShares: number;
  investorShares: number;
  sharePrice: number;
  dividendRate: number;
  fundingRound: number;
  unlocks: Set<CorpUnlockName>;
  upgrades: Record<string, number>;
  divisions: Map<string, DivisionState>;
  numberOfOfficesAndWarehouses: number;
}

export interface CorporationWorldDeps {
  now(): number;
  money(): number;
  lose(amount: number): void;
  gain(amount: number): void;
  recordPurchase(method: string, what: string, cost: number): void;
  getResetInfo(): ResetInfoView;
}

const ALL_MATERIALS = Object.keys(CORP_MATERIALS);

function newMaterial(def: CorpMaterialDef): MaterialState {
  return {
    name: def.name,
    stored: 0,
    quality: 1,
    marketPrice: def.baseCost,
    averagePrice: def.baseCost,
    buyAmount: 0,
    actualSellAmount: 0,
    productionAmount: 0,
    importAmount: 0,
    desiredSellAmount: 0,
    desiredSellPrice: "",
    productionLimit: null,
  };
}

function newOffice(city: CorpCityName, size: number): OfficeState {
  return {
    city,
    size,
    numEmployees: 0,
    employeeJobs: emptyJobs(),
    employeeNextJobs: emptyJobs(),
    totalExperience: 0,
    avgEnergy: CORP_CONSTANTS.employeeDefaultStat,
    avgMorale: CORP_CONSTANTS.employeeDefaultStat,
    avgIntelligence: CORP_CONSTANTS.employeeDefaultStat,
    avgCharisma: CORP_CONSTANTS.employeeDefaultStat,
    avgCreativity: CORP_CONSTANTS.employeeDefaultStat,
    avgEfficiency: CORP_CONSTANTS.employeeDefaultStat,
    employeeProductionByJob: emptyJobs(),
  };
}

function newWarehouse(city: CorpCityName, level = 1): WarehouseState {
  const materials: Record<string, MaterialState> = {};
  for (const name of ALL_MATERIALS) {
    materials[name] = newMaterial(CORP_MATERIALS[name]!);
  }
  return {
    city,
    level,
    size: CORP_CONSTANTS.warehouseInitialSize * level,
    materials,
    smartSupplyEnabled: false,
  };
}

function newDivision(
  name: string,
  industry: CorpIndustryName,
  city: CorpCityName,
  spec?: FixtureCorpDivision,
): DivisionState {
  const def = CORP_INDUSTRIES[industry];
  const office = newOffice(city, spec?.officeSize ?? CORP_CONSTANTS.officeInitialSize);
  if (spec?.employees !== undefined) {
    for (const [job, amount] of Object.entries(spec.employees) as [CorpJob, number][]) {
      office.employeeJobs[job] += amount;
      office.employeeNextJobs[job] += amount;
      office.numEmployees += amount;
    }
  }
  const warehouse = newWarehouse(city);
  if (spec?.warehouseSize !== undefined) {
    warehouse.size = spec.warehouseSize;
  }
  for (const [materialName, materialSpec] of Object.entries(spec?.materials ?? {})) {
    const target = warehouse.materials[materialName];
    if (target === undefined) continue;
    if (materialSpec.stored !== undefined) target.stored = materialSpec.stored;
    if (materialSpec.desiredSellAmount !== undefined) target.desiredSellAmount = materialSpec.desiredSellAmount;
    if (materialSpec.desiredSellPrice !== undefined) target.desiredSellPrice = materialSpec.desiredSellPrice;
    if (materialSpec.buyAmount !== undefined) target.buyAmount = materialSpec.buyAmount;
  }
  return {
    name,
    industry,
    awareness: 0,
    popularity: 0,
    productionMult: 1,
    researchPoints: 0,
    lastCycleRevenue: 0,
    lastCycleExpenses: 0,
    thisCycleRevenue: 0,
    thisCycleExpenses: 0,
    numAdVerts: 0,
    products: [],
    makesProducts: def?.makesProducts ?? false,
    maxProducts: CORP_CONSTANTS.maxProductsBase,
    offices: new Map([[city, office]]),
    warehouses: new Map([[city, warehouse]]),
  };
}

export function createCorporationWorld(
  seed: FixtureCorporationWorld | undefined,
  deps: CorporationWorldDeps,
) {
  let corp: CorpState | null = null;
  if (seed?.corporation) {
    const spec = seed.corporation;
    corp = {
      name: spec.name ?? "The Corporation",
      funds: spec.funds ?? CORP_CONSTANTS.createCost,
      revenue: 0,
      expenses: 0,
      public: spec.public ?? false,
      totalShares: CORP_CONSTANTS.initialShares,
      numShares: CORP_CONSTANTS.initialShares,
      issuedShares: 0,
      investorShares: 0,
      sharePrice: 0,
      dividendRate: 0,
      fundingRound: spec.fundingRound ?? 0,
      unlocks: new Set(spec.unlocks ?? []),
      upgrades: {},
      divisions: new Map(),
      numberOfOfficesAndWarehouses: 0,
    };
    for (const divSpec of spec.divisions ?? []) {
      const city = divSpec.city ?? "Sector-12";
      const division = newDivision(divSpec.name, divSpec.industry, city, divSpec);
      corp.divisions.set(divSpec.name, division);
    }
  }

  const calls: { method: string; args: unknown[] }[] = [];
  const writes: { method: string; args: unknown[]; result: unknown }[] = [];

  const assertCorp = (method: string): CorpState => {
    if (corp === null) {
      throw new Error(`corporation.${method}: Must own a corporation.`);
    }
    return corp;
  };
  const assertUnlock = (method: string, unlock?: CorpUnlockName): CorpState => {
    const current = assertCorp(method);
    if (unlock !== undefined && !current.unlocks.has(unlock)) {
      throw new Error(`corporation.${method}: You do not have access to this API.`);
    }
    return current;
  };
  const findDivision = (method: string, name: string): DivisionState => {
    const current = assertCorp(method);
    const division = current.divisions.get(name);
    if (division === undefined) {
      throw new Error(`corporation.${method}: No division named '${name}'`);
    }
    return division;
  };
  const findOffice = (method: string, divisionName: string, city: CorpCityName): OfficeState => {
    const division = findDivision(method, divisionName);
    const office = division.offices.get(city);
    if (office === undefined) {
      throw new Error(`corporation.${method}: ${division.name} has not expanded to '${city}'`);
    }
    return office;
  };
  const findWarehouse = (
    method: string,
    divisionName: string,
    city: CorpCityName,
  ): WarehouseState => {
    const division = findDivision(method, divisionName);
    const warehouse = division.warehouses.get(city);
    if (warehouse === undefined) {
      throw new Error(`corporation.${method}: ${division.name} does not have a warehouse in '${city}'`);
    }
    return warehouse;
  };
  const sizeUsed = (warehouse: WarehouseState): number => {
    let used = 0;
    for (const [name, material] of Object.entries(warehouse.materials)) {
      used += material.stored * materialSize(name);
    }
    return used;
  };
  const divisionInfo = (division: DivisionState): CorpDivision => ({
    name: division.name,
    industry: division.industry,
    awareness: division.awareness,
    popularity: division.popularity,
    productionMult: division.productionMult,
    researchPoints: division.researchPoints,
    lastCycleRevenue: division.lastCycleRevenue,
    lastCycleExpenses: division.lastCycleExpenses,
    thisCycleRevenue: division.thisCycleRevenue,
    thisCycleExpenses: division.thisCycleExpenses,
    numAdVerts: division.numAdVerts,
    cities: [...division.offices.keys()],
    products: [...division.products],
    makesProducts: division.makesProducts,
    maxProducts: division.maxProducts,
  });
  const officeInfo = (office: OfficeState): CorpOffice => ({
    city: office.city,
    size: office.size,
    maxEnergy: 100,
    maxMorale: 100,
    numEmployees: office.numEmployees,
    avgEnergy: office.avgEnergy,
    avgMorale: office.avgMorale,
    totalExperience: office.totalExperience,
    employeeProductionByJob: { ...office.employeeProductionByJob },
    employeeJobs: { ...office.employeeJobs },
  });
  const materialInfo = (material: MaterialState): CorpMaterial => ({
    name: material.name,
    stored: material.stored,
    quality: material.quality,
    marketPrice: material.marketPrice,
    desiredSellPrice: material.desiredSellPrice,
    desiredSellAmount: material.desiredSellAmount,
    buyAmount: material.buyAmount,
    productionAmount: material.productionAmount,
    importAmount: material.importAmount,
    actualSellAmount: material.actualSellAmount,
    productionLimit: material.productionLimit,
  });
  const warehouseInfo = (warehouse: WarehouseState): CorpWarehouse => ({
    level: warehouse.level,
    city: warehouse.city,
    size: warehouse.size,
    sizeUsed: sizeUsed(warehouse),
    smartSupplyEnabled: warehouse.smartSupplyEnabled,
  });
  const valuation = (current: CorpState): number =>
    privateValuation(current.funds, current.revenue, current.expenses, current.numberOfOfficesAndWarehouses);

  const corporation: CorporationPort = {
    hasCorporation: (): boolean => {
      calls.push({ method: "hasCorporation", args: [] });
      return corp !== null;
    },
    canCreateCorporation: (selfFund: boolean): string => {
      calls.push({ method: "canCreateCorporation", args: [selfFund] });
      const info = deps.getResetInfo();
      if (!hasCorporationAccess(info)) return "NoSf3OrDisabled";
      if (corp !== null) return "CorporationExists";
      if (info.currentNode !== 3 && !selfFund) return "UseSeedMoneyOutsideBN3";
      return "Success";
    },
    createCorporation: (name: string, selfFund = true): boolean => {
      calls.push({ method: "createCorporation", args: [name, selfFund] });
      if (name === "") return false;
      const info = deps.getResetInfo();
      if (!hasCorporationAccess(info) || corp !== null) return false;
      if (info.currentNode !== 3 && !selfFund) return false;
      if (selfFund) {
        const cost = CORP_CONSTANTS.createCost;
        if (deps.money() < cost) return false;
        deps.lose(cost);
        deps.recordPurchase("corporation.createCorporation", name, cost);
      }
      corp = {
        name,
        funds: CORP_CONSTANTS.createCost,
        revenue: 0,
        expenses: 0,
        public: false,
        totalShares: CORP_CONSTANTS.initialShares,
        numShares: CORP_CONSTANTS.initialShares,
        issuedShares: 0,
        investorShares: 0,
        sharePrice: 0,
        dividendRate: 0,
        fundingRound: 0,
        unlocks: new Set(),
        upgrades: {},
        divisions: new Map(),
        numberOfOfficesAndWarehouses: 0,
      };
      writes.push({ method: "createCorporation", args: [name, selfFund], result: true });
      return true;
    },
    getCorporation: (): CorpCorporationInfo => {
      const current = assertCorp("getCorporation");
      calls.push({ method: "getCorporation", args: [] });
      return {
        name: current.name,
        funds: current.funds,
        revenue: current.revenue,
        expenses: current.expenses,
        public: current.public,
        totalShares: current.totalShares,
        numShares: current.numShares,
        issuedShares: current.issuedShares,
        investorShares: current.investorShares,
        sharePrice: current.sharePrice,
        dividendRate: current.dividendRate,
        nextState: "START",
        prevState: "SALE",
        divisions: [...current.divisions.keys()],
        valuation: valuation(current),
      };
    },
    getInvestmentOffer: (): CorpInvestmentOffer => {
      const current = assertCorp("getInvestmentOffer");
      calls.push({ method: "getInvestmentOffer", args: [] });
      if (current.public || current.fundingRound >= CORP_CONSTANTS.fundingRoundShares.length) {
        return { funds: 0, shares: 0, round: current.fundingRound + 1 };
      }
      return investmentOffer(current.fundingRound + 1, valuation(current));
    },
    acceptInvestmentOffer: (): boolean => {
      calls.push({ method: "acceptInvestmentOffer", args: [] });
      if (corp === null) return false;
      if (corp.public || corp.fundingRound >= CORP_CONSTANTS.fundingRoundShares.length) return false;
      const offer = investmentOffer(corp.fundingRound + 1, valuation(corp));
      if (offer.funds <= 0) return false;
      corp.fundingRound += 1;
      corp.funds += offer.funds;
      corp.numShares -= offer.shares;
      corp.investorShares += offer.shares;
      writes.push({ method: "acceptInvestmentOffer", args: [], result: true });
      return true;
    },
    expandIndustry: (industry: CorpIndustryName, divisionName: string): void => {
      const current = assertCorp("expandIndustry");
      calls.push({ method: "expandIndustry", args: [industry, divisionName] });
      const def = CORP_INDUSTRIES[industry];
      if (def === undefined) throw new Error(`Invalid industry: '${industry}'`);
      if (divisionName === "" || divisionName === "Overview" || current.divisions.has(divisionName)) {
        throw new Error(`Division name ${divisionName} is invalid or already in use`);
      }
      if (current.funds < def.startingCost) {
        throw new Error("Not enough money to create a new division in this industry");
      }
      current.funds -= def.startingCost;
      current.divisions.set(divisionName, newDivision(divisionName, industry, "Sector-12"));
      current.numberOfOfficesAndWarehouses += 2;
      writes.push({ method: "expandIndustry", args: [industry, divisionName], result: true });
    },
    expandCity: (divisionName: string, city: CorpCityName): void => {
      const current = assertCorp("expandCity");
      calls.push({ method: "expandCity", args: [divisionName, city] });
      const division = findDivision("expandCity", divisionName);
      if (division.offices.has(city)) {
        throw new Error(`You have already expanded into ${city} for ${division.name}`);
      }
      if (current.funds < CORP_CONSTANTS.officeInitialCost) {
        throw new Error("You don't have enough company funds to open a new office!");
      }
      current.funds -= CORP_CONSTANTS.officeInitialCost;
      division.offices.set(city, newOffice(city, CORP_CONSTANTS.officeInitialSize));
      current.numberOfOfficesAndWarehouses += 1;
      writes.push({ method: "expandCity", args: [divisionName, city], result: true });
    },
    purchaseWarehouse: (divisionName: string, city: CorpCityName): void => {
      const current = assertUnlock("purchaseWarehouse", "Warehouse API");
      calls.push({ method: "purchaseWarehouse", args: [divisionName, city] });
      const division = findDivision("purchaseWarehouse", divisionName);
      if (division.warehouses.has(city) || current.funds < CORP_CONSTANTS.warehouseInitialCost) {
        return;
      }
      current.funds -= CORP_CONSTANTS.warehouseInitialCost;
      division.warehouses.set(city, newWarehouse(city));
      current.numberOfOfficesAndWarehouses += 1;
      writes.push({ method: "purchaseWarehouse", args: [divisionName, city], result: true });
    },
    getDivision: (divisionName: string): CorpDivision => {
      assertCorp("getDivision");
      calls.push({ method: "getDivision", args: [divisionName] });
      return divisionInfo(findDivision("getDivision", divisionName));
    },
    hasUnlock: (unlockName: CorpUnlockName): boolean => {
      const current = assertCorp("hasUnlock");
      calls.push({ method: "hasUnlock", args: [unlockName] });
      return current.unlocks.has(unlockName);
    },
    getUnlockCost: (unlockName: CorpUnlockName): number => {
      assertCorp("getUnlockCost");
      calls.push({ method: "getUnlockCost", args: [unlockName] });
      return CORP_UNLOCK_COSTS[unlockName] ?? Number.POSITIVE_INFINITY;
    },
    purchaseUnlock: (unlockName: CorpUnlockName): void => {
      const current = assertCorp("purchaseUnlock");
      calls.push({ method: "purchaseUnlock", args: [unlockName] });
      const cost = CORP_UNLOCK_COSTS[unlockName];
      if (cost === undefined) throw new Error(`Invalid unlock ${unlockName}`);
      if (current.unlocks.has(unlockName)) throw new Error(`Already unlocked ${unlockName}`);
      if (current.funds < cost) throw new Error(`Not enough funds to purchase ${unlockName}`);
      current.funds -= cost;
      current.unlocks.add(unlockName);
      writes.push({ method: "purchaseUnlock", args: [unlockName], result: true });
    },
    getOffice: (divisionName: string, city: CorpCityName): CorpOffice => {
      assertUnlock("getOffice", "Office API");
      calls.push({ method: "getOffice", args: [divisionName, city] });
      return officeInfo(findOffice("getOffice", divisionName, city));
    },
    getOfficeSizeUpgradeCost: (
      divisionName: string,
      city: CorpCityName,
      size: number,
    ): number => {
      assertUnlock("getOfficeSizeUpgradeCost", "Office API");
      calls.push({ method: "getOfficeSizeUpgradeCost", args: [divisionName, city, size] });
      const office = findOffice("getOfficeSizeUpgradeCost", divisionName, city);
      return officeSizeUpgradeCost(office.size, size);
    },
    upgradeOfficeSize: (divisionName: string, city: CorpCityName, size: number): void => {
      const current = assertUnlock("upgradeOfficeSize", "Office API");
      calls.push({ method: "upgradeOfficeSize", args: [divisionName, city, size] });
      const office = findOffice("upgradeOfficeSize", divisionName, city);
      if (!Number.isInteger(size) || size < 1) throw new Error("Invalid office size upgrade");
      const cost = officeSizeUpgradeCost(office.size, size);
      if (current.funds < cost) return;
      current.funds -= cost;
      office.size += size;
      writes.push({ method: "upgradeOfficeSize", args: [divisionName, city, size], result: true });
    },
    hireEmployee: (divisionName: string, city: CorpCityName, position: CorpJob = "Unassigned"): boolean => {
      assertUnlock("hireEmployee", "Office API");
      calls.push({ method: "hireEmployee", args: [divisionName, city, position] });
      const office = findOffice("hireEmployee", divisionName, city);
      if (office.numEmployees >= office.size) {
        writes.push({ method: "hireEmployee", args: [divisionName, city, position], result: false });
        return false;
      }
      office.numEmployees += 1;
      office.employeeJobs[position] += 1;
      office.employeeNextJobs[position] += 1;
      office.totalExperience += CORP_CONSTANTS.employeeDefaultStat;
      writes.push({ method: "hireEmployee", args: [divisionName, city, position], result: true });
      return true;
    },
    setJobAssignment: (
      divisionName: string,
      city: CorpCityName,
      job: Exclude<CorpJob, "Unassigned">,
      amount: number,
    ): boolean => {
      assertUnlock("setJobAssignment", "Office API");
      calls.push({ method: "setJobAssignment", args: [divisionName, city, job, amount] });
      if (!Number.isInteger(amount) || amount < 0) {
        throw new Error(`Invalid value for amount: ${amount}`);
      }
      const office = findOffice("setJobAssignment", divisionName, city);
      const totalNew = amount - office.employeeNextJobs[job];
      if (office.employeeNextJobs.Unassigned < totalNew) {
        throw new Error(`Unable to bring '${job}' employees to ${amount}`);
      }
      office.employeeNextJobs.Unassigned -= totalNew;
      office.employeeNextJobs[job] = amount;
      writes.push({ method: "setJobAssignment", args: [divisionName, city, job, amount], result: true });
      return true;
    },
    getWarehouse: (divisionName: string, city: CorpCityName): CorpWarehouse => {
      assertUnlock("getWarehouse", "Warehouse API");
      calls.push({ method: "getWarehouse", args: [divisionName, city] });
      return warehouseInfo(findWarehouse("getWarehouse", divisionName, city));
    },
    getMaterial: (divisionName: string, city: CorpCityName, materialName: string): CorpMaterial => {
      assertUnlock("getMaterial", "Warehouse API");
      calls.push({ method: "getMaterial", args: [divisionName, city, materialName] });
      const warehouse = findWarehouse("getMaterial", divisionName, city);
      const material = warehouse.materials[materialName];
      if (material === undefined) throw new Error(`Invalid material: ${materialName}`);
      return materialInfo(material);
    },
    buyMaterial: (divisionName: string, city: CorpCityName, materialName: string, amt: number): void => {
      assertUnlock("buyMaterial", "Warehouse API");
      calls.push({ method: "buyMaterial", args: [divisionName, city, materialName, amt] });
      const division = findDivision("buyMaterial", divisionName);
      const required = CORP_INDUSTRIES[division.industry]?.requiredMaterials ?? {};
      const warehouse = findWarehouse("buyMaterial", divisionName, city);
      const material = warehouse.materials[materialName];
      if (material === undefined || !(materialName in required)) {
        throw new Error(`${materialName} is not a relevant material for industry ${division.industry}`);
      }
      if (!Number.isFinite(amt) || amt < 0) throw new Error("Invalid buy amount");
      material.buyAmount = amt;
      writes.push({ method: "buyMaterial", args: [divisionName, city, materialName, amt], result: true });
    },
    bulkPurchase: (divisionName: string, city: CorpCityName, materialName: string, amt: number): void => {
      const current = assertUnlock("bulkPurchase", "Warehouse API");
      calls.push({ method: "bulkPurchase", args: [divisionName, city, materialName, amt] });
      const division = findDivision("bulkPurchase", divisionName);
      const required = CORP_INDUSTRIES[division.industry]?.requiredMaterials ?? {};
      const warehouse = findWarehouse("bulkPurchase", divisionName, city);
      const material = warehouse.materials[materialName];
      if (material === undefined || !(materialName in required)) {
        throw new Error(`${materialName} is not a relevant material for industry ${division.industry}`);
      }
      if (!Number.isFinite(amt) || amt < 0) throw new Error("Invalid bulk purchase amount");
      const maxAmount = (warehouse.size - sizeUsed(warehouse)) / materialSize(materialName);
      if (amt > maxAmount) throw new Error("You do not have enough warehouse size to fit this purchase");
      if (amt === 0) return;
      const cost = amt * material.marketPrice;
      if (current.funds < cost) throw new Error("You cannot afford this purchase.");
      current.funds -= cost;
      material.stored += amt;
      deps.recordPurchase("corporation.bulkPurchase", `${divisionName}:${materialName}`, cost);
      writes.push({ method: "bulkPurchase", args: [divisionName, city, materialName, amt], result: true });
    },
    sellMaterial: (
      divisionName: string,
      city: CorpCityName,
      materialName: string,
      amt: string,
      price: string,
    ): void => {
      assertUnlock("sellMaterial", "Warehouse API");
      calls.push({ method: "sellMaterial", args: [divisionName, city, materialName, amt, price] });
      const warehouse = findWarehouse("sellMaterial", divisionName, city);
      const material = warehouse.materials[materialName];
      if (material === undefined) throw new Error(`Invalid material: ${materialName}`);
      if (amt === "" || price === "") throw new Error("Amount and price cannot be empty");
      material.desiredSellAmount = amt;
      material.desiredSellPrice = price;
      writes.push({ method: "sellMaterial", args: [divisionName, city, materialName, amt, price], result: true });
    },
  };

  let secondsCarry = 0;
  const processMarketCycle = (): void => {
    if (corp === null) return;
    const seconds = CORP_CONSTANTS.secondsPerMarketCycle;
    let totalRevenue = 0;
    let totalExpenses = 0;
    for (const division of corp.divisions.values()) {
      let divisionRevenue = 0;
      let divisionExpenses = 0;
      for (const [city, office] of division.offices) {
        office.employeeJobs = { ...office.employeeNextJobs };
        const exp = office.numEmployees > 0 ? office.totalExperience / office.numEmployees : 0;
        office.totalExperience +=
          CORP_CONSTANTS.employeeExpGainPerCycle *
          (office.numEmployees - office.employeeJobs.Unassigned + office.employeeJobs.Intern * 9);
        office.employeeProductionByJob = employeeProductionByJob(office, {
          avgIntelligence: office.avgIntelligence,
          avgCharisma: office.avgCharisma,
          avgCreativity: office.avgCreativity,
          avgEfficiency: office.avgEfficiency,
          avgMorale: office.avgMorale,
          avgEnergy: office.avgEnergy,
          totalExperience: office.totalExperience,
          numEmployees: office.numEmployees,
        });
        const salary =
          office.numEmployees === 0
            ? 0
            : CORP_CONSTANTS.employeeSalaryMultiplier *
              office.numEmployees *
              (office.avgIntelligence +
                office.avgCharisma +
                exp +
                office.avgCreativity +
                office.avgEfficiency);
        divisionExpenses += salary;
        corp.funds -= salary;
        const warehouse = division.warehouses.get(city);
        if (warehouse !== undefined) {
          // PURCHASE: recurring buyAmount orders.
          for (const [name, material] of Object.entries(warehouse.materials)) {
            material.actualSellAmount = 0;
            material.productionAmount = 0;
            if (material.buyAmount <= 0) continue;
            const space = Math.max(0, warehouse.size - sizeUsed(warehouse));
            const amount = Math.min(
              material.buyAmount * seconds,
              Math.floor(space / Math.max(materialSize(name), Number.EPSILON)),
            );
            if (amount <= 0) continue;
            const cost = amount * material.marketPrice;
            if (corp.funds < cost) continue;
            corp.funds -= cost;
            divisionExpenses += cost;
            material.stored += amount;
          }
          // PRODUCTION of materials.
          const produced = CORP_INDUSTRIES[division.industry]?.producedMaterials ?? [];
          const required = CORP_INDUSTRIES[division.industry]?.requiredMaterials ?? {};
          if (produced.length > 0) {
            const productivity = officeProductivity(office.employeeProductionByJob);
            const maxProd = productivity * division.productionMult * seconds;
            let fraction = 1;
            for (const [reqName, reqQty] of Object.entries(required)) {
              const mat = warehouse.materials[reqName];
              if (mat === undefined) {
                fraction = 0;
                break;
              }
              const need = reqQty * maxProd;
              if (need > 0) fraction = Math.min(fraction, mat.stored / need);
            }
            const prod = maxProd * Math.max(0, fraction);
            if (prod > 0) {
              for (const [reqName, reqQty] of Object.entries(required)) {
                const mat = warehouse.materials[reqName];
                if (mat !== undefined) {
                  mat.stored = Math.max(0, mat.stored - reqQty * prod);
                  mat.productionAmount = 0;
                }
              }
              for (const outName of produced) {
                const mat = warehouse.materials[outName];
                if (mat !== undefined) {
                  mat.stored += prod;
                  mat.productionAmount = prod / seconds;
                }
              }
            }
          }
          // SALE of configured outputs.
          for (const material of Object.values(warehouse.materials)) {
            if (material.desiredSellAmount === 0 || material.desiredSellPrice === "") continue;
            let amount = 0;
            if (material.desiredSellAmount === "MAX") {
              amount = material.stored;
            } else if (typeof material.desiredSellAmount === "number") {
              amount = material.desiredSellAmount;
            } else if (typeof material.desiredSellAmount === "string") {
              const parsed = Number(material.desiredSellAmount);
              if (Number.isFinite(parsed)) amount = parsed;
            }
            amount = Math.max(0, Math.min(material.stored, amount));
            let unitPrice = material.marketPrice;
            if (material.desiredSellPrice === "MP") {
              unitPrice = material.marketPrice;
            } else if (typeof material.desiredSellPrice === "number") {
              unitPrice = material.desiredSellPrice;
            } else if (typeof material.desiredSellPrice === "string") {
              const parsed = Number(material.desiredSellPrice);
              if (Number.isFinite(parsed)) unitPrice = parsed;
            }
            if (amount <= 0) continue;
            material.stored -= amount;
            material.actualSellAmount = amount / seconds;
            const revenue = amount * unitPrice;
            divisionRevenue += revenue;
            corp.funds += revenue;
          }
        }
      }
      division.lastCycleRevenue = divisionRevenue / seconds;
      division.lastCycleExpenses = divisionExpenses / seconds;
      division.thisCycleRevenue = division.lastCycleRevenue;
      division.thisCycleExpenses = division.lastCycleExpenses;
      totalRevenue += division.lastCycleRevenue;
      totalExpenses += division.lastCycleExpenses;
    }
    corp.revenue = totalRevenue;
    corp.expenses = totalExpenses;
  };

  const advanceCorporation = (seconds: number): void => {
    secondsCarry += Math.max(0, seconds);
    while (secondsCarry >= CORP_CONSTANTS.secondsPerMarketCycle) {
      secondsCarry -= CORP_CONSTANTS.secondsPerMarketCycle;
      processMarketCycle();
    }
  };

  const mutate = {
    setCorporationWorld: (patch: FixtureCorporationWorld): void => {
      if ("corporation" in patch) {
        const spec = patch.corporation ?? null;
        if (spec === null) {
          corp = null;
        } else {
          corp = {
            name: spec.name ?? "The Corporation",
            funds: spec.funds ?? CORP_CONSTANTS.createCost,
            revenue: 0,
            expenses: 0,
            public: spec.public ?? false,
            totalShares: CORP_CONSTANTS.initialShares,
            numShares: CORP_CONSTANTS.initialShares,
            issuedShares: 0,
            investorShares: 0,
            sharePrice: 0,
            dividendRate: 0,
            fundingRound: spec.fundingRound ?? 0,
            unlocks: new Set(spec.unlocks ?? []),
            upgrades: {},
            divisions: new Map(),
            numberOfOfficesAndWarehouses: 0,
          };
          for (const divSpec of spec.divisions ?? []) {
            const city = divSpec.city ?? "Sector-12";
            corp.divisions.set(divSpec.name, newDivision(divSpec.name, divSpec.industry, city, divSpec));
          }
        }
      }
    },
    advanceCorporation,
  };

  const inspect = () => ({
    corporation:
      corp === null
        ? null
        : {
            name: corp.name,
            funds: corp.funds,
            revenue: corp.revenue,
            expenses: corp.expenses,
            unlocks: [...corp.unlocks].sort(),
            fundingRound: corp.fundingRound,
            divisions: [...corp.divisions.values()].map((division) => ({
              name: division.name,
              industry: division.industry,
              lastCycleRevenue: division.lastCycleRevenue,
              lastCycleExpenses: division.lastCycleExpenses,
              offices: [...division.offices.values()].map((office) => ({
                city: office.city,
                size: office.size,
                numEmployees: office.numEmployees,
                employeeJobs: { ...office.employeeJobs },
              })),
              warehouses: [...division.warehouses.values()].map((warehouse) => ({
                city: warehouse.city,
                size: warehouse.size,
                sizeUsed: sizeUsed(warehouse),
                materials: Object.fromEntries(
                  Object.entries(warehouse.materials).map(([name, material]) => [
                    name,
                    {
                      stored: material.stored,
                      desiredSellAmount: material.desiredSellAmount,
                      desiredSellPrice: material.desiredSellPrice,
                    },
                  ]),
                ),
              })),
            })),
          },
    writes: writes.map((w) => ({ ...w, args: [...w.args] })),
    calls: calls.map((c) => ({ ...c, args: [...c.args] })),
  });

  return { corporation, mutate, inspect, advanceCorporation };
}
