/**
 * Pure corporation formulas transcribed from Bitburner v3.0.1
 * (`Corporation/helpers.ts`, `Division.ts`, `OfficeSpace.ts`, `Corporation.ts`).
 */
import type { ResetInfoView } from "../orchestrator/ns.ts";
import {
  CORP_CONSTANTS,
  CORP_INDUSTRIES,
  CORP_MATERIALS,
  type CorpIndustryName,
  type CorpJob,
  type CorpOffice,
} from "./types.ts";

const CORPORATION_BITNODE = 3;

export function hasCorporationAccess(view: ResetInfoView): boolean {
  return (
    view.currentNode === CORPORATION_BITNODE ||
    (view.ownedSF.get(CORPORATION_BITNODE) ?? 0) > 0
  );
}

export function corpAccessReason(view: ResetInfoView): string {
  return `no Source-File 3 and not in BitNode 3 (getResetInfo: node=${view.currentNode}, SF3=${view.ownedSF.get(CORPORATION_BITNODE) ?? 0})`;
}

/** `costOfCreatingCorporation(false)` (`Corporation/helpers.ts`). */
export function corporationCreateCost(): number {
  return CORP_CONSTANTS.createCost;
}

/** `calculateOfficeSizeUpgradeCost` (`Corporation/helpers.ts`). */
export function officeSizeUpgradeCost(currentSize: number, increase: number): number {
  if (increase <= 0) {
    return 0;
  }
  const baseCostDivisor = CORP_CONSTANTS.officeSizeUpgradeBaseDivisor;
  const baseCostMultiplier = 1 + baseCostDivisor;
  const currentSizeFactor = Math.pow(baseCostMultiplier, currentSize / CORP_CONSTANTS.officeInitialSize);
  const sizeIncreaseFactor =
    Math.pow(baseCostMultiplier, increase / CORP_CONSTANTS.officeInitialSize) - 1;
  return (CORP_CONSTANTS.officeInitialCost / baseCostDivisor) * currentSizeFactor * sizeIncreaseFactor;
}

/** `upgradeWarehouseCost` (`Corporation/Actions.ts`). */
export function warehouseUpgradeCost(level: number, amount: number): number {
  let total = 0;
  for (let index = 0; index < amount; index += 1) {
    total +=
      CORP_CONSTANTS.warehouseSizeUpgradeCostBase *
      Math.pow(CORP_CONSTANTS.warehouseSizeUpgradeGrowth, level + 1 + index);
  }
  return total;
}

export interface JobTargets {
  readonly Operations: number;
  readonly Engineer: number;
  readonly Business: number;
  readonly Management: number;
  readonly "Research & Development": number;
}

const MIX_JOBS: readonly (keyof JobTargets)[] = [
  "Operations",
  "Engineer",
  "Business",
  "Management",
  "Research & Development",
];

/**
 * Deterministic distribution of `total` employees across the five productive
 * jobs using the configured policy weights. Every employee is assigned.
 */
export function jobTargets(total: number): JobTargets {
  const count = Math.max(0, Math.floor(total));
  const targets: Record<keyof JobTargets, number> = {
    Operations: 0,
    Engineer: 0,
    Business: 0,
    Management: 0,
    "Research & Development": 0,
  };
  if (count === 0) {
    return targets;
  }
  let assigned = 0;
  const fractions: { job: keyof JobTargets; remainder: number }[] = [];
  for (const job of MIX_JOBS) {
    const exact = count * CORP_CONSTANTS.jobWeights[job];
    const whole = Math.floor(exact);
    targets[job] = whole;
    assigned += whole;
    fractions.push({ job, remainder: exact - whole });
  }
  fractions.sort(
    (a, b) =>
      b.remainder - a.remainder || MIX_JOBS.indexOf(a.job) - MIX_JOBS.indexOf(b.job),
  );
  for (let i = 0; assigned < count; i += 1) {
    targets[fractions[i % fractions.length]!.job] += 1;
    assigned += 1;
  }
  return targets;
}

export function materialSize(name: string): number {
  return CORP_MATERIALS[name]?.size ?? 1;
}

export function materialBasePrice(name: string): number {
  return CORP_MATERIALS[name]?.baseCost ?? 0;
}

export function industryRequires(industry: CorpIndustryName): Readonly<Record<string, number>> {
  return CORP_INDUSTRIES[industry]?.requiredMaterials ?? {};
}

export function industryProduces(industry: CorpIndustryName): readonly string[] {
  return CORP_INDUSTRIES[industry]?.producedMaterials ?? [];
}

/** `Corporation.getInvestmentOffer` for a private corporation. */
export function investmentOffer(round: number, valuation: number): {
  readonly funds: number;
  readonly shares: number;
  readonly round: number;
} {
  const index = round - 1;
  if (
    index < 0 ||
    index >= CORP_CONSTANTS.fundingRoundShares.length ||
    index >= CORP_CONSTANTS.fundingRoundMultiplier.length
  ) {
    return { funds: 0, shares: 0, round };
  }
  return {
    funds:
      valuation *
      CORP_CONSTANTS.fundingRoundShares[index]! *
      CORP_CONSTANTS.fundingRoundMultiplier[index]!,
    shares: Math.floor(CORP_CONSTANTS.initialShares * CORP_CONSTANTS.fundingRoundShares[index]!),
    round,
  };
}

/** `Corporation.determineCycleValuation` for a private corporation. */
export function privateValuation(
  funds: number,
  revenue: number,
  expenses: number,
  numberOfOfficesAndWarehouses = 1,
): number {
  let value =
    CORP_CONSTANTS.valuationBase + funds / CORP_CONSTANTS.valuationFundsDivisor;
  const assetDelta = revenue - expenses;
  if (assetDelta > 0) {
    value += assetDelta * CORP_CONSTANTS.websiteValuationFactor;
  }
  value *= Math.pow(
    CORP_CONSTANTS.numberOfOfficesGrowth,
    numberOfOfficesAndWarehouses,
  );
  return Math.max(CORP_CONSTANTS.valuationBase, value);
}

const JOB_NAMES: readonly CorpJob[] = [
  "Operations",
  "Engineer",
  "Business",
  "Management",
  "Research & Development",
  "Intern",
  "Unassigned",
];

export function emptyJobs(): Record<CorpJob, number> {
  return {
    Operations: 0,
    Engineer: 0,
    Business: 0,
    Management: 0,
    "Research & Development": 0,
    Intern: 0,
    Unassigned: 0,
  };
}

/**
 * Employee productivity per job using the v3.0.1 OfficeSpace formula with the
 * fake's deterministic average stats.
 */
export function employeeProductionByJob(
  office: Pick<CorpOffice, "employeeJobs">,
  stats: {
    readonly avgIntelligence: number;
    readonly avgCharisma: number;
    readonly avgCreativity: number;
    readonly avgEfficiency: number;
    readonly avgMorale: number;
    readonly avgEnergy: number;
    readonly totalExperience: number;
    readonly numEmployees: number;
  },
): Record<CorpJob, number> {
  const out = emptyJobs();
  const exp = stats.numEmployees > 0 ? stats.totalExperience / stats.numEmployees : 0;
  const prodBase = (stats.avgMorale * stats.avgEnergy) / 10_000;
  const effInt = stats.avgIntelligence;
  const effCha = stats.avgCharisma;
  const effCre = stats.avgCreativity;
  const effEff = stats.avgEfficiency;
  const multipliers: Record<CorpJob, number> = {
    Operations: 0.6 * effInt + 0.1 * effCha + exp + 0.5 * effCre + effEff,
    Engineer: effInt + 0.1 * effCha + 1.5 * exp + effEff,
    Business: 0.4 * effInt + effCha + 0.5 * exp,
    Management: 2 * effCha + exp + 0.2 * effCre + 0.7 * effEff,
    "Research & Development": 1.5 * effInt + 0.8 * exp + effCre + 0.5 * effEff,
    Intern: 0,
    Unassigned: 0,
  };
  for (const job of JOB_NAMES) {
    out[job] = office.employeeJobs[job] * multipliers[job] * prodBase;
    if (!Number.isFinite(out[job])) {
      out[job] = 0;
    }
  }
  return out;
}

/** `Division.getOfficeProductivity` (`Corporation/Division.ts`). */
export function officeProductivity(production: Readonly<Record<CorpJob, number>>): number {
  const ops = production.Operations;
  const eng = production.Engineer;
  const mgmt = production.Management;
  const total = ops + eng + mgmt;
  if (total <= 0) {
    return 0;
  }
  const mgmtFactor = 1 + mgmt / (1.2 * total);
  return 0.05 * (Math.pow(ops, 0.4) + Math.pow(eng, 0.3)) * mgmtFactor;
}
