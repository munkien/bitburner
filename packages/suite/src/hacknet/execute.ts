/**
 * The only `ns.hacknet` writer (spec § 4.1, § 7.2–7.4, § 7.6).
 *
 * Hash spends run first (they spend hashes, never money): the overflow sell is
 * one `spendHashes("Sell for Money", "", n)` call; list entries are spent one
 * level per call so a refusal stops the list at once. A `false` result stops
 * the list for this tick.
 *
 * Buys then re-check every action against the live game before writing:
 * - the live cost is re-read; `Infinity` (at max) stops the cycle;
 * - a live cost differing from the decided cost by more than
 *   `hacknet.projectionDriftTolerance` stops the cycle (`projection drift`);
 * - the payback is re-scaled to the live cost and must stay within
 *   `hacknet.maxPaybackHours`;
 * - `evaluateSpend` against live money and `hacknet.reserve` (never
 *   `spending.reserve`) must allow it;
 * - the running total must stay within the cycle cap
 *   `maxSpendShare × (startMoney − reserve)`, taking the smaller of the
 *   decision's cap and the cap from live money at execution start;
 * - at most `maxBuysPerCycle` writes per tick.
 * A write that returns `false` / `-1` or throws is logged and stops the cycle;
 * the next tick re-observes (§ 7.3).
 */

import type { Config } from "../config/types.ts";
import { evaluateSpend } from "../orchestrator/budget.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import { formatHacknetNumber as fmt } from "./status.ts";
import type {
  HacknetAction,
  HacknetDecision,
  HacknetHashSpend,
  HacknetPort,
  HacknetUpgradeKind,
} from "./types.ts";

export interface HacknetExecutedBuy {
  readonly kind: HacknetUpgradeKind;
  readonly node: number;
  /** The live cost charged. */
  readonly cost: number;
  readonly paybackHours: number;
}

export interface HacknetExecutedHashSpend {
  readonly source: HacknetHashSpend["source"];
  readonly upgrade: HacknetHashSpend["upgrade"];
  readonly target?: string;
  readonly count: number;
}

export interface HacknetExecution {
  readonly bought: readonly HacknetExecutedBuy[];
  readonly hashSpends: readonly HacknetExecutedHashSpend[];
  readonly spent: number;
  /** Why buying stopped: the decision's reason, or the live re-check that refused. */
  readonly stopReason: string;
  /** Every line printed this cycle, in order. */
  readonly logs: readonly string[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function liveCost(hacknet: HacknetPort, action: HacknetAction): number {
  switch (action.kind) {
    case "node":
      return hacknet.getPurchaseNodeCost();
    case "level":
      return hacknet.getLevelUpgradeCost(action.node);
    case "ram":
      return hacknet.getRamUpgradeCost(action.node);
    case "core":
      return hacknet.getCoreUpgradeCost(action.node);
    case "cache":
      return hacknet.getCacheUpgradeCost(action.node);
  }
}

/** Performs the write; returns a failure detail, or undefined on success. */
function write(hacknet: HacknetPort, action: HacknetAction): string | undefined {
  switch (action.kind) {
    case "node": {
      const index = hacknet.purchaseNode();
      return index < 0 ? `purchaseNode returned ${index}` : undefined;
    }
    case "level":
      return hacknet.upgradeLevel(action.node) ? undefined : "upgradeLevel returned false";
    case "ram":
      return hacknet.upgradeRam(action.node) ? undefined : "upgradeRam returned false";
    case "core":
      return hacknet.upgradeCore(action.node) ? undefined : "upgradeCore returned false";
    case "cache":
      return hacknet.upgradeCache(action.node) ? undefined : "upgradeCache returned false";
  }
}

function executeHashSpends(
  decision: HacknetDecision,
  hacknet: HacknetPort,
  config: Pick<Config, "hacknet">,
  log: (line: string) => void,
): HacknetExecutedHashSpend[] {
  const done: HacknetExecutedHashSpend[] = [];
  let listCalls = 0;
  for (const spend of decision.hashSpends) {
    const target = spend.target ?? "";
    const targetNote = spend.target === undefined ? "" : ` target=${spend.target}`;
    if (spend.source === "overflow") {
      let ok: boolean;
      try {
        ok = hacknet.spendHashes(spend.upgrade, target, spend.count);
      } catch (error) {
        log(`hacknet: hash overflow sell count=${spend.count} failed: ${messageOf(error)}`);
        continue;
      }
      if (!ok) {
        log(`hacknet: hash overflow sell count=${spend.count} failed: spendHashes returned false`);
        continue;
      }
      done.push({ source: spend.source, upgrade: spend.upgrade, count: spend.count });
      log(
        `hacknet: hash sell overflow count=${spend.count} threshold=${config.hacknet.hashSellThreshold}×capacity`,
      );
      continue;
    }
    // One level per call, so a refusal stops the list at once; one line per entry.
    const entry = config.hacknet.hashSpend.find(
      (candidate) => candidate.upgrade === spend.upgrade && candidate.target === spend.target,
    );
    const capNote = entry?.maxLevel === undefined ? "" : ` maxLevel=${entry.maxLevel}`;
    let spent = 0;
    let failure: string | undefined;
    while (spent < spend.count && failure === undefined) {
      if (listCalls >= config.hacknet.maxBuysPerCycle) {
        failure = `maxBuysPerCycle=${config.hacknet.maxBuysPerCycle} reached`;
        break;
      }
      listCalls += 1;
      try {
        if (hacknet.spendHashes(spend.upgrade, target, 1)) {
          spent += 1;
          done.push({
            source: "list",
            upgrade: spend.upgrade,
            ...(spend.target === undefined ? {} : { target: spend.target }),
            count: 1,
          });
        } else {
          failure = "spendHashes returned false";
        }
      } catch (error) {
        failure = messageOf(error);
      }
    }
    if (spent > 0) {
      log(
        `hacknet: hash spend list "${spend.upgrade}"${targetNote} count=${spent}${capNote} (strict priority)`,
      );
    }
    if (failure !== undefined) {
      log(
        `hacknet: hash spend "${spend.upgrade}"${targetNote} failed: ${failure}; list stopped for this tick`,
      );
      return done;
    }
  }
  return done;
}

export interface HacknetExecuteOptions {
  /**
   * The live wallet at the start of the Hacknet step, as the caller refreshed it
   * after the phase actions spent (`act.ts`). The cycle cap is re-derived from
   * it. Absent: read `getPlayer().money` here.
   */
  readonly startMoney?: number;
}

export function executeHacknet(
  decision: HacknetDecision,
  ns: Pick<NsPort, "hacknet" | "getPlayer" | "print">,
  config: Pick<Config, "hacknet">,
  options: HacknetExecuteOptions = {},
): HacknetExecution {
  const logs: string[] = [];
  const log = (line: string): void => {
    logs.push(line);
    ns.print(line);
  };
  const hacknet = ns.hacknet;
  const settings = config.hacknet;
  for (const warning of decision.hashWarnings ?? []) {
    log(`hacknet: hashes: ${warning}`);
  }
  const hashSpends =
    decision.hashSpends.length === 0 ? [] : executeHashSpends(decision, hacknet, config, log);

  const bought: HacknetExecutedBuy[] = [];
  let spent = 0;
  const finish = (stopReason: string): HacknetExecution => {
    log(`hacknet: ${stopReason}`);
    return { bought, hashSpends, spent, stopReason, logs };
  };

  if (decision.actions.length === 0) {
    return finish(decision.stopReason);
  }
  const budget = decision.budget;
  if (budget === undefined) {
    return finish("hold: decision carried actions without a cycle budget");
  }
  const reserve = settings.reserve;
  let startMoney: number;
  try {
    startMoney = options.startMoney ?? ns.getPlayer().money;
  } catch (error) {
    return finish(`hold: live money unreadable (${messageOf(error)})`);
  }
  let cap = Math.min(budget.cap, settings.maxSpendShare * (startMoney - reserve));
  const budgetNote = (): string => `spent=${fmt(spent)}/cap=${fmt(cap)} reserve=${fmt(reserve)}`;

  for (const action of decision.actions) {
    if (bought.length >= settings.maxBuysPerCycle) {
      return finish(`limit: maxBuysPerCycle=${settings.maxBuysPerCycle} reached ${budgetNote()}`);
    }
    const label = `${action.kind} node=${action.node}`;
    let cost: number;
    try {
      cost = liveCost(hacknet, action);
    } catch (error) {
      return finish(`${label} cost=${fmt(action.cost)} failed: ${messageOf(error)}`);
    }
    if (!Number.isFinite(cost) || cost <= 0) {
      return finish(`hold: ${label} live cost ${fmt(cost)} (at max or invalid); stop`);
    }
    const drift = Math.abs(cost - action.cost) / action.cost;
    if (drift > settings.projectionDriftTolerance) {
      return finish(
        `projection drift: ${label} decided=${fmt(action.cost)} live=${fmt(cost)} drift=${fmt(drift)}>${settings.projectionDriftTolerance}; stop`,
      );
    }
    const payback = (action.paybackHours * cost) / action.cost;
    if (!(payback <= settings.maxPaybackHours)) {
      return finish(
        `hold: ${label} live payback ${fmt(payback)}h > ${settings.maxPaybackHours}h; stop`,
      );
    }
    let money: number;
    try {
      money = ns.getPlayer().money;
    } catch (error) {
      return finish(`hold: live money unreadable (${messageOf(error)})`);
    }
    const gate = evaluateSpend({ label: `hacknet ${label}`, balance: money, cost, reserve });
    if (!gate.allowed) {
      return finish(`reserve: ${gate.reason} ${budgetNote()}`);
    }
    // Recompute the cycle cap from live money on every buy: live money plus
    // our own spent restores the execution-start wallet, so a concurrent spend
    // lowers the cap without double-counting our earlier buys.
    cap = Math.min(cap, settings.maxSpendShare * (money + spent - reserve));
    if (spent + cost > cap) {
      return finish(`cap: next ${label} cost=${fmt(cost)} would exceed ${budgetNote()}`);
    }
    let failure: string | undefined;
    try {
      failure = write(hacknet, action);
    } catch (error) {
      failure = messageOf(error);
    }
    if (failure !== undefined) {
      return finish(`${label} cost=${fmt(cost)} failed: ${failure}`);
    }
    spent += cost;
    bought.push({ kind: action.kind, node: action.node, cost, paybackHours: payback });
    const estimateNote = action.estimated === true ? " estimate: true" : "";
    log(
      `hacknet: buy ${label} cost=${fmt(cost)} payback=${fmt(payback)}h≤${settings.maxPaybackHours}h${estimateNote} ${budgetNote()}`,
    );
  }
  return finish(decision.stopReason);
}
