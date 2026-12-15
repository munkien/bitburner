/**
 * Executor for a `GangDecision`: the only writer to `ns.gang`.
 *
 * Every write is defensive: a game refusal or throw becomes a result, never a
 * worker crash. Equipment spending re-reads live money and the live price,
 * calls the shared `evaluateSpend` reserve gate, and enforces the evaluation
 * cap and `maxBuysPerCycle`. A $0 purchase is allowed because it cannot breach
 * a reserve or cap.
 */
import { evaluateSpend } from "../orchestrator/budget.ts";
import type { GangDecision, GangExecution, GangExecutionResult, GangObservation, GangWorkerPort } from "./types.ts";

export interface GangExecutionContext {
  readonly obs: Extract<GangObservation, { kind: "available" }>;
  readonly log: (line: string) => void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function executeGang(
  decision: GangDecision,
  ns: GangWorkerPort,
  config: {
    readonly reserve: number;
    readonly maxSpendShare: number;
    readonly maxBuysPerCycle: number;
  },
  context: GangExecutionContext,
): GangExecution {
  const { obs, log } = context;
  const results: GangExecutionResult[] = [];
  const purchases: GangExecutionResult[] = [];
  const reserve = config.reserve;
  const spare = obs.money - reserve;
  const cap = spare > 0 ? config.maxSpendShare * spare : 0;
  let spent = 0;
  let spendStop: string | null = null;

  const push = (result: GangExecutionResult): void => {
    results.push(result);
    const target = result.member === null ? "" : ` member=${result.member}`;
    log(
      `gang: ${result.kind}${target} ${result.what} ${result.ok ? "ok" : "refused"} (${result.detail})`,
    );
  };

  // Recruit first so new members are seen by the next evaluation.
  for (const action of decision.recruit) {
    try {
      const ok = ns.gang.recruitMember(action.name);
      push({
        kind: "recruit",
        member: action.name,
        what: action.name,
        ok,
        detail: ok ? action.reason : `recruitMember(${action.name}) refused`,
      });
    } catch (error) {
      push({
        kind: "recruit",
        member: action.name,
        what: action.name,
        ok: false,
        detail: `recruitMember threw: ${messageOf(error)}`,
      });
    }
  }

  if (decision.warfare !== null) {
    try {
      ns.gang.setTerritoryWarfare(decision.warfare.engage);
      push({
        kind: "warfare",
        member: null,
        what: decision.warfare.engage ? "engage" : "disengage",
        ok: true,
        detail: decision.warfare.reason,
      });
    } catch (error) {
      push({
        kind: "warfare",
        member: null,
        what: decision.warfare.engage ? "engage" : "disengage",
        ok: false,
        detail: `setTerritoryWarfare threw: ${messageOf(error)}`,
      });
    }
  }

  for (const action of decision.taskChanges) {
    try {
      const ok = ns.gang.setMemberTask(action.member, action.task);
      push({
        kind: "task",
        member: action.member,
        what: action.task,
        ok,
        detail: ok ? action.reason : `setMemberTask(${action.member}, ${action.task}) refused`,
      });
    } catch (error) {
      push({
        kind: "task",
        member: action.member,
        what: action.task,
        ok: false,
        detail: `setMemberTask threw: ${messageOf(error)}`,
      });
    }
  }

  for (const action of decision.ascensions) {
    try {
      const ascended = ns.gang.ascendMember(action.member);
      push({
        kind: "ascend",
        member: action.member,
        what: "ascend",
        ok: ascended !== undefined,
        detail: ascended === undefined ? "ascendMember returned undefined" : action.reason,
      });
    } catch (error) {
      push({
        kind: "ascend",
        member: action.member,
        what: "ascend",
        ok: false,
        detail: `ascendMember threw: ${messageOf(error)}`,
      });
    }
  }

  let buys = 0;
  for (const action of decision.equipmentPurchases) {
    if (buys >= config.maxBuysPerCycle) {
      spendStop = `maxBuysPerCycle ${config.maxBuysPerCycle}`;
      break;
    }
    if (spendStop !== null) {
      break;
    }
    let liveCost: number;
    let liveMoney: number;
    try {
      liveCost = ns.gang.getEquipmentCost(action.equipment);
      liveMoney = ns.getPlayer().money;
    } catch (error) {
      spendStop = `equipment read failed: ${messageOf(error)}`;
      break;
    }
    if (!Number.isFinite(liveCost) || liveCost < 0) {
      spendStop = `invalid live cost ${String(liveCost)} for ${action.equipment}`;
      break;
    }
    if (spent + liveCost > cap && liveCost > 0) {
      spendStop = `cap ${cap}: spent ${spent} + cost ${liveCost}`;
      break;
    }
    const spend = evaluateSpend({
      label: `${action.equipment} for ${action.member}`,
      balance: liveMoney,
      cost: liveCost,
      reserve,
    });
    if (!spend.allowed) {
      spendStop = spend.reason;
      break;
    }
    try {
      const ok = ns.gang.purchaseEquipment(action.member, action.equipment);
      const result: GangExecutionResult = {
        kind: "equipment",
        member: action.member,
        what: action.equipment,
        ok,
        cost: liveCost,
        detail: ok ? action.reason : `purchaseEquipment(${action.member}, ${action.equipment}) refused`,
      };
      push(result);
      purchases.push(result);
      if (!ok) {
        spendStop = `purchase refused for ${action.equipment}`;
        break;
      }
      spent += liveCost;
      buys += 1;
    } catch (error) {
      const result: GangExecutionResult = {
        kind: "equipment",
        member: action.member,
        what: action.equipment,
        ok: false,
        cost: liveCost,
        detail: `purchaseEquipment threw: ${messageOf(error)}`,
      };
      push(result);
      purchases.push(result);
      spendStop = result.detail;
      break;
    }
  }

  return {
    results,
    purchases,
    budget: { reserve, cap, spent },
    spendStop,
    warrior: 0,
  };
}
