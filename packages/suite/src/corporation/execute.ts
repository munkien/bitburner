/**
 * Executor for a `CorporationDecision`. Re-reads live corporation/player money
 * and live costs before every spend; applies the shared reserve gate, the
 * evaluation cap and `maxBuysPerCycle`. Errors and refusals are values.
 */
import { evaluateSpend } from "../orchestrator/budget.ts";
import { corporationCreateCost } from "./rules.ts";
import {
  CORP_CONSTANTS,
  CORP_INDUSTRIES,
  type CorporationAction,
  type CorporationBudget,
  type CorporationExecution,
  type CorporationExecutionResult,
  type CorporationObservation,
  type CorporationWorkerPort,
} from "./types.ts";

export interface CorporationExecutionContext {
  readonly obs: Extract<CorporationObservation, { kind: "available" | "no-corporation" }>;
  readonly log: (line: string) => void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function executeCorporation(
  decision: { readonly actions: readonly CorporationAction[] },
  ns: CorporationWorkerPort,
  config: {
    readonly reserve: number;
    readonly maxSpendShare: number;
    readonly maxBuysPerCycle: number;
    readonly playerReserve?: number;
  },
  context: CorporationExecutionContext,
): CorporationExecution {
  const { observatory, log } = {
    observatory: context.obs,
    log: context.log,
  };
  const results: CorporationExecutionResult[] = [];
  const startingFunds =
    observatory.kind === "available" ? observatory.corporation.funds : 0;
  const reserve = config.reserve;
  const spare = startingFunds - reserve;
  const cap = spare > 0 ? config.maxSpendShare * spare : 0;
  let spent = 0;
  let buys = 0;
  let spendStop: string | null = null;

  const push = (result: CorporationExecutionResult): void => {
    results.push(result);
    log(
      `corporation: ${result.action} ${result.ok ? "ok" : "refused"} (${result.detail})`,
    );
  };

  const liveCorpFunds = (): number => ns.corporation.getCorporation().funds;

  const runSpend = (
    action: CorporationAction,
    liveCost: () => number,
    liveBalance: () => number,
    isPlayerWallet: boolean,
    execute: () => boolean | void,
  ): void => {
    if (spendStop !== null) {
      push({ action: action.type, ok: false, detail: spendStop });
      return;
    }
    if (buys >= config.maxBuysPerCycle) {
      spendStop = `maxBuysPerCycle ${config.maxBuysPerCycle}`;
      push({ action: action.type, ok: false, detail: spendStop });
      return;
    }
    let cost: number;
    let balance: number;
    try {
      cost = liveCost();
      balance = liveBalance();
    } catch (error) {
      spendStop = `live read failed: ${messageOf(error)}`;
      push({ action: action.type, ok: false, detail: spendStop });
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      spendStop = `invalid cost ${String(cost)}`;
      push({ action: action.type, ok: false, detail: spendStop });
      return;
    }
    if (!isPlayerWallet && cost > 0 && spent + cost > cap) {
      spendStop = `cap ${cap}: spent ${spent} + cost ${cost}`;
      push({ action: action.type, ok: false, detail: spendStop });
      return;
    }
    const spend = evaluateSpend({
      label: action.type,
      balance,
      cost,
      reserve: isPlayerWallet ? (config.playerReserve ?? config.reserve) : reserve,
    });
    if (!spend.allowed) {
      spendStop = spend.reason;
      push({ action: action.type, ok: false, detail: spendStop });
      return;
    }
    buys += 1;
    try {
      const outcome = execute();
      const ok = outcome !== false;
      if (ok) {
        spent += cost;
      } else {
        spendStop = `${action.type} refused by game`;
      }
      push({
        action: action.type,
        ok,
        cost,
        detail: ok ? ((action as { readonly reason?: string }).reason ?? action.type) : (spendStop ?? `${action.type} refused`),
      });
    } catch (error) {
      spendStop = `${action.type} threw: ${messageOf(error)}`;
      push({ action: action.type, ok: false, cost, detail: spendStop });
    }
  };

  for (const action of decision.actions) {
    switch (action.type) {
      case "createCorporation": {
        const cost = corporationCreateCost();
        runSpend(
          action,
          () => cost,
          () => ns.getPlayer().money,
          true,
          () => ns.corporation.createCorporation(action.name, action.selfFund),
        );
        break;
      }
      case "expandIndustry": {
        const cost = CORP_INDUSTRIES[action.industry]?.startingCost ?? Number.POSITIVE_INFINITY;
        runSpend(
          action,
          () => cost,
          () => liveCorpFunds(),
          false,
          () => {
            ns.corporation.expandIndustry(action.industry, action.divisionName);
            return true;
          },
        );
        break;
      }
      case "acceptInvestmentOffer": {
        try {
          const ok = ns.corporation.acceptInvestmentOffer();
          push({ action: action.type, ok, detail: ok ? action.reason : "offer refused" });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `acceptInvestmentOffer threw: ${messageOf(error)}` });
        }
        break;
      }
      case "purchaseUnlock": {
        runSpend(
          action,
          () => ns.corporation.getUnlockCost(action.unlock),
          () => liveCorpFunds(),
          false,
          () => {
            ns.corporation.purchaseUnlock(action.unlock);
            return true;
          },
        );
        break;
      }
      case "expandCity": {
        runSpend(
          action,
          () => CORP_CONSTANTS.officeInitialCost,
          () => liveCorpFunds(),
          false,
          () => {
            ns.corporation.expandCity(action.division, action.city);
            return true;
          },
        );
        break;
      }
      case "purchaseWarehouse": {
        runSpend(
          action,
          () => CORP_CONSTANTS.warehouseInitialCost,
          () => liveCorpFunds(),
          false,
          () => {
            ns.corporation.purchaseWarehouse(action.division, action.city);
            return true;
          },
        );
        break;
      }
      case "upgradeOfficeSize": {
        runSpend(
          action,
          () => ns.corporation.getOfficeSizeUpgradeCost(action.division, action.city, action.increase),
          () => liveCorpFunds(),
          false,
          () => {
            ns.corporation.upgradeOfficeSize(action.division, action.city, action.increase);
            return true;
          },
        );
        break;
      }
      case "hireEmployee": {
        try {
          const ok = ns.corporation.hireEmployee(action.division, action.city);
          push({ action: action.type, ok, detail: ok ? action.reason : "hireEmployee refused" });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `hireEmployee threw: ${messageOf(error)}` });
        }
        break;
      }
      case "setJobAssignment": {
        try {
          const ok = ns.corporation.setJobAssignment(
            action.division,
            action.city,
            action.job,
            action.amount,
          );
          push({ action: action.type, ok, detail: ok ? action.reason : "setJobAssignment refused" });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `setJobAssignment threw: ${messageOf(error)}` });
        }
        break;
      }
      case "bulkPurchase": {
        runSpend(
          action,
          () => {
            const material = ns.corporation.getMaterial(
              action.division,
              action.city,
              action.material,
            );
            return action.amount * material.marketPrice;
          },
          () => liveCorpFunds(),
          false,
          () => {
            ns.corporation.bulkPurchase(action.division, action.city, action.material, action.amount);
            return true;
          },
        );
        break;
      }
      case "sellMaterial": {
        try {
          ns.corporation.sellMaterial(
            action.division,
            action.city,
            action.material,
            action.amount,
            action.price,
          );
          push({ action: action.type, ok: true, detail: action.reason });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `sellMaterial threw: ${messageOf(error)}` });
        }
        break;
      }
    }
  }

  const budget: CorporationBudget = { reserve, cap, spent };
  return { results, budget, spendStop };
}
