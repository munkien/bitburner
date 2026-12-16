/**
 * The `ns.hacknet` write executor (spec § 4.1, § 7.2–7.4, § 7.6).
 *
 * Hash spends run first (they spend hashes, never money): the overflow sell is
 * one `spendHashes("Sell for Money", "", n)` call; list entries are spent one
 * level per call so a refusal stops the rest of that entry at once. A refused
 * or unavailable list effect is reported once and execution continues with
 * lower-priority resolved entries using live hash reads (`numHashes`,
 * `hashCost`, `getHashUpgradeLevel`), while an unaffordable head still stops
 * the list for the tick (strict priority) and `maxBuysPerCycle` still caps the
 * total calls.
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
  const resolvedList = decision.hashList ?? [];
  const capReachedLine = (): void => {
    log(`hacknet: hash spend list stopped: maxBuysPerCycle=${config.hacknet.maxBuysPerCycle} reached`);
  };
  const targetNoteOf = (target: string | undefined): string =>
    target === undefined ? "" : ` target=${target}`;

  // Fallback after a refused/unavailable entry: continue with the lower-priority
  // resolved entries using live hash state. The failed entry is skipped as a
  // whole; unaffordability of the new head still stops the list for this tick
  // (strict priority), and the global maxBuysPerCycle cap still holds.
  const runFallback = (startIndex: number): void => {
    for (let index = startIndex; index < resolvedList.length; index += 1) {
      const entry = resolvedList[index]!;
      const targetNote = targetNoteOf(entry.target);
      let level: number;
      try {
        level = hacknet.getHashUpgradeLevel(entry.upgrade);
      } catch (error) {
        log(
          `hacknet: hash spend "${entry.upgrade}"${targetNote} unavailable: ${messageOf(error)}; skipping to lower-priority entries`,
        );
        continue;
      }
      if (entry.maxLevel !== undefined && level >= entry.maxLevel) {
        continue;
      }
      let spent = 0;
      let failure: string | undefined;
      let stop: "max" | "unaffordable" | undefined;
      while (failure === undefined && stop === undefined) {
        if (listCalls >= config.hacknet.maxBuysPerCycle) {
          stop = "max";
          break;
        }
        let hashes: number;
        let cost: number;
        try {
          hashes = hacknet.numHashes();
          cost = hacknet.hashCost(entry.upgrade, 1);
        } catch (error) {
          failure = messageOf(error);
          break;
        }
        if (!Number.isFinite(cost) || !(cost > 0)) {
          failure = `invalid hash cost ${fmt(cost)}`;
          break;
        }
        if (cost > hashes) {
          stop = "unaffordable";
          break;
        }
        listCalls += 1;
        try {
          if (hacknet.spendHashes(entry.upgrade, entry.target ?? "", 1)) {
            spent += 1;
            level += 1;
            done.push({
              source: "list",
              upgrade: entry.upgrade,
              ...(entry.target === undefined ? {} : { target: entry.target }),
              count: 1,
            });
            if (entry.maxLevel !== undefined && level >= entry.maxLevel) {
              break;
            }
          } else {
            failure = "spendHashes returned false";
          }
        } catch (error) {
          failure = messageOf(error);
        }
      }
      if (spent > 0) {
        const capNote = entry.maxLevel === undefined ? "" : ` maxLevel=${entry.maxLevel}`;
        log(
          `hacknet: hash spend list "${entry.upgrade}"${targetNote} count=${spent}${capNote} (strict priority)`,
        );
      }
      if (failure !== undefined) {
        log(
          `hacknet: hash spend "${entry.upgrade}"${targetNote} failed: ${failure}; skipping to lower-priority entries`,
        );
        continue;
      }
      if (stop === "max") {
        capReachedLine();
        return;
      }
      if (stop === "unaffordable") {
        return;
      }
    }
  };

  let searchFrom = 0;
  for (const spend of decision.hashSpends) {
    const target = spend.target ?? "";
    const targetNote = targetNoteOf(spend.target);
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
    const resolvedIndex = resolvedList.findIndex(
      (entry, index) =>
        index >= searchFrom && entry.upgrade === spend.upgrade && entry.target === spend.target,
    );
    if (resolvedIndex >= 0) {
      searchFrom = resolvedIndex + 1;
    }
    // One level per call, so a refusal skips the rest of this entry at once;
    // one line per entry.
    const resolvedEntry = resolvedIndex >= 0 ? resolvedList[resolvedIndex] : undefined;
    const configEntry = config.hacknet.hashSpend.find(
      (candidate) => candidate.upgrade === spend.upgrade && candidate.target === spend.target,
    );
    const maxLevel = resolvedEntry?.maxLevel ?? configEntry?.maxLevel;
    const capNote = maxLevel === undefined ? "" : ` maxLevel=${maxLevel}`;
    let spent = 0;
    let failure: string | undefined;
    let maxReached = false;
    while (spent < spend.count && failure === undefined && !maxReached) {
      if (listCalls >= config.hacknet.maxBuysPerCycle) {
        maxReached = true;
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
        `hacknet: hash spend "${spend.upgrade}"${targetNote} failed: ${failure}; skipping to lower-priority entries`,
      );
      if (resolvedIndex >= 0) {
        runFallback(resolvedIndex + 1);
        return done;
      }
      continue;
    }
    if (maxReached) {
      capReachedLine();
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
