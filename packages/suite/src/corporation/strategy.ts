/**
 * Pure corporation strategy for the core loop: create the corporation, found
 * the configured division, buy the Office/Warehouse APIs, grow the office,
 * hire/assign employees, keep required inputs stocked, sell produced output and
 * accept configured investment rounds. All spending goes through the module
 * reserve/share/count budget.
 */
import type { Config } from "../config/types.ts";
import {
  corporationCreateCost,
  industryProduces,
  industryRequires,
  jobTargets,
  materialSize,
  officeSizeUpgradeCost,
} from "./rules.ts";
import {
  CORP_CONSTANTS,
  CORP_INDUSTRIES,
  CORP_UNLOCK_COSTS,
  type CorporationAction,
  type CorporationDecision,
  type CorporationObservation,
} from "./types.ts";

const UNLOCK_ORDER: readonly ("Office API" | "Warehouse API")[] = [
  "Office API",
  "Warehouse API",
];

export function decideCorporation(
  obs: CorporationObservation,
  config: Config["corporation"],
): CorporationDecision {
  if (obs.kind === "failed") {
    return { actions: [], reason: obs.reason, nextGoal: "wait for corporation state" };
  }
  if (obs.kind === "no-corporation") {
    if (!config.autoCreate) {
      return {
        actions: [],
        reason: "no corporation; autoCreate is false",
        nextGoal: "create a corporation manually",
      };
    }
    if (!obs.hasAccess) {
      return {
        actions: [],
        reason: `no corporation; no access (BitNode ${obs.bitNode}, requires Source-File 3 or BitNode 3)`,
        nextGoal: "wait for Source-File 3 or BitNode 3",
      };
    }
    if (!config.selfFund && obs.bitNode !== 3) {
      return {
        actions: [],
        reason: "selfFund=false is only legal in BitNode 3",
        nextGoal: "enable selfFund or enter BitNode 3",
      };
    }
    const cost = corporationCreateCost();
    const reserve = config.playerReserve;
    if (obs.playerMoney - cost < reserve) {
      return {
        actions: [],
        reason: `waiting to create corporation: need ${cost} + reserve ${reserve}, balance ${obs.playerMoney}`,
        nextGoal: `save ${cost + reserve} player money for corporation`,
      };
    }
    return {
      actions: [
        {
          type: "createCorporation",
          name: config.name,
          selfFund: config.selfFund,
          cost,
          reason: `create "${config.name}" selfFund=${config.selfFund} cost=${cost} playerReserve=${reserve}`,
        },
      ],
      reason: "no corporation; creating configured corporation",
      nextGoal: `create ${config.name}`,
    };
  }

  const corp = obs.corporation;
  const actions: CorporationAction[] = [];
  let spent = 0;
  let buys = 0;
  const budgetLimit = Math.max(0, corp.funds - config.reserve);
  const cap = budgetLimit * config.maxSpendShare;
  const canSpend = (cost: number): boolean => {
    if (buys >= config.maxBuysPerCycle) return false;
    if (!Number.isFinite(cost) || cost < 0) return false;
    if (cost === 0) return true;
    return spent + cost <= cap && corp.funds - spent - cost >= config.reserve;
  };
  const spend = (cost: number, action: CorporationAction): boolean => {
    if (!canSpend(cost)) return false;
    actions.push(action);
    spent += cost;
    buys += 1;
    return true;
  };

  const offer = obs.investmentOffer;
  if (
    !corp.public &&
    offer.funds > 0 &&
    offer.round <= config.fundingRounds
  ) {
    return {
      actions: [
        {
          type: "acceptInvestmentOffer",
          round: offer.round,
          funds: offer.funds,
          reason: `accept investment round ${offer.round}/${config.fundingRounds}: funds=${offer.funds}`,
        },
      ],
      reason: `investment offer available for round ${offer.round}`,
      nextGoal: `accept investment round ${offer.round}`,
    };
  }

  const division =
    obs.divisions.find((entry) => entry.info.name === config.divisionName) ??
    obs.divisions[0];
  if (division === undefined) {
    const cost = CORP_INDUSTRIES[config.industry]?.startingCost ?? Number.POSITIVE_INFINITY;
    if (
      !spend(cost, {
        type: "expandIndustry",
        industry: config.industry,
        divisionName: config.divisionName,
        cost,
        reason: `found ${config.industry} division "${config.divisionName}" cost=${cost} reserve=${config.reserve}`,
      })
    ) {
      return {
        actions: [],
        reason: `waiting to found ${config.industry}: cost ${cost}, funds ${corp.funds}, reserve ${config.reserve}`,
        nextGoal: `save ${cost} corporation funds to found ${config.industry}`,
      };
    }
    return {
      actions,
      reason: "no division; founding configured industry",
      nextGoal: `found ${config.industry} division`,
    };
  }

  const divisionName = division.info.name;
  const city = config.city;
  if (!division.info.cities.includes(city)) {
    if (
      spend(CORP_CONSTANTS.officeInitialCost, {
        type: "expandCity",
        division: divisionName,
        city,
        reason: `expand ${divisionName} to ${city} cost=${CORP_CONSTANTS.officeInitialCost}`,
      })
    ) {
      return { actions, reason: `expanding ${divisionName} to ${city}`, nextGoal: `expand to ${city}` };
    }
    return {
      actions: [],
      reason: `waiting to expand ${divisionName} to ${city}: cost ${CORP_CONSTANTS.officeInitialCost}, funds ${corp.funds}`,
      nextGoal: `save ${CORP_CONSTANTS.officeInitialCost} to expand to ${city}`,
    };
  }

  for (const unlock of UNLOCK_ORDER) {
    const state = obs.unlocks[unlock];
    if (!state.owned) {
      const cost = CORP_UNLOCK_COSTS[unlock] ?? state.cost;
      if (spend(cost, {
        type: "purchaseUnlock",
        unlock,
        cost,
        reason: `unlock ${unlock} cost=${cost} reserve=${config.reserve}`,
      })) {
        // Keep selecting the next unlock in this same decision if budget allows.
      }
    }
  }

  if (!obs.unlocks["Warehouse API"].owned && division.warehouse === null) {
    if (!obs.unlocks["Office API"].owned && actions.length > 0) {
      return { actions, reason: "buying required corporation APIs", nextGoal: "unlock Office and Warehouse APIs" };
    }
  }
  if (division.warehouse === null && obs.unlocks["Warehouse API"].owned) {
    if (
      spend(CORP_CONSTANTS.warehouseInitialCost, {
        type: "purchaseWarehouse",
        division: divisionName,
        city,
        reason: `buy warehouse in ${city} cost=${CORP_CONSTANTS.warehouseInitialCost}`,
      })
    ) {
      return { actions, reason: `buying warehouse in ${city}`, nextGoal: `warehouse in ${city}` };
    }
  }

  const office = division.office;
  if (office !== null && obs.unlocks["Office API"].owned) {
    if (office.size < config.officeSizeTarget) {
      const increase = config.officeSizeTarget - office.size;
      const cost = officeSizeUpgradeCost(office.size, increase);
      spend(cost, {
        type: "upgradeOfficeSize",
        division: divisionName,
        city,
        increase,
        cost,
        reason: `upgrade office ${office.size}->${config.officeSizeTarget} cost=${cost}`,
      });
    }
    const targetEmployees = Math.max(0, Math.min(office.size, config.maxEmployees));
    if (office.numEmployees < targetEmployees) {
      for (let i = office.numEmployees; i < targetEmployees; i += 1) {
        actions.push({
          type: "hireEmployee",
          division: divisionName,
          city,
          reason: `hire employee ${i + 1}/${targetEmployees} for ${divisionName}/${city}`,
        });
      }
    }
    if (office.numEmployees > 0) {
      const targets = jobTargets(office.numEmployees);
      const productiveJobs = [
        "Operations",
        "Engineer",
        "Business",
        "Management",
        "Research & Development",
      ] as const;
      const jobs = [...productiveJobs].sort((a, b) => {
        const aDelta = targets[a] - office.employeeJobs[a];
        const bDelta = targets[b] - office.employeeJobs[b];
        if (aDelta < 0 && bDelta >= 0) return -1;
        if (bDelta < 0 && aDelta >= 0) return 1;
        return productiveJobs.indexOf(a) - productiveJobs.indexOf(b);
      });
      for (const job of jobs) {
        const amount = targets[job];
        if (office.employeeJobs[job] !== amount) {
          actions.push({
            type: "setJobAssignment",
            division: divisionName,
            city,
            job,
            amount,
            reason: `assign ${amount} ${job} (${config.industry} mix)`,
          });
        }
      }
    }
  }

  const warehouse = division.warehouse;
  if (warehouse !== null && obs.unlocks["Warehouse API"].owned) {
    const required = industryRequires(division.info.industry);
    const produced = industryProduces(division.info.industry);
    for (const [materialName] of Object.entries(required)) {
      const material = division.materials[materialName];
      if (material === undefined) continue;
      const target = config.materialStockTarget;
      const freeSpace = Math.max(0, warehouse.size - warehouse.sizeUsed);
      const maxBySpace = Math.floor(freeSpace / Math.max(materialSize(materialName), Number.EPSILON));
      const need = Math.floor(
        Math.min(Math.max(0, target - material.stored), maxBySpace),
      );
      if (need <= 0) continue;
      const cost = need * material.marketPrice;
      if (!Number.isFinite(cost)) continue;
      if (!spend(cost, {
        type: "bulkPurchase",
        division: divisionName,
        city,
        material: materialName,
        amount: need,
        cost,
        reason: `stock ${materialName} +${need} to ${target} cost=${cost} reserve=${config.reserve}`,
      })) {
        break;
      }
    }
    for (const materialName of produced) {
      const material = division.materials[materialName];
      if (material === undefined) continue;
      if (material.desiredSellAmount === "MAX" && material.desiredSellPrice === "MP") {
        continue;
      }
      actions.push({
        type: "sellMaterial",
        division: divisionName,
        city,
        material: materialName,
        amount: "MAX",
        price: "MP",
        reason: `sell produced ${materialName} at MAX/MP`,
      });
    }
  }

  const profit = division.info.lastCycleRevenue - division.info.lastCycleExpenses;
  const nextGoal =
    division.info.lastCycleRevenue > 0 && profit > 0
      ? `keep ${divisionName} profitable (profit ${profit}/s)`
      : `make ${divisionName} profitable`;
  const reason = `corp ${corp.name}: funds ${corp.funds}; division ${divisionName} (${division.info.industry}); last profit ${profit}/s; buys ${buys}/${config.maxBuysPerCycle}`;
  return { actions, reason, nextGoal };
}

export function corporationDecisionLine(decision: CorporationDecision): string {
  return `corporation: decision actions=${decision.actions.length} reason=${decision.reason}`;
}
