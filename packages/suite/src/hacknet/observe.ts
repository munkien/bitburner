/**
 * The only `ns.hacknet` reader (spec § 4.1, harness Architecture Rules).
 *
 * `observeHacknet` builds the tick-local view the pure strategy decides from.
 * It never throws: a failed read becomes an observation carrying `unavailable`
 * (Iron Law 8), which the strategy turns into a hold with that reason.
 *
 * Node mode makes zero hash calls (spec § 14.3): `maxNumNodes()` is read
 * first, and only when it is finite (server mode) are `numHashes`,
 * `hashCapacity`, `getHashUpgradeLevel`, `hashCost` and the cache costs read.
 */

import type { Config } from "../config/types.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import type {
  HacknetNodeCosts,
  HacknetNodeObservation,
  HacknetObservation,
  HashUpgradeName,
} from "./types.ts";

const SELL_FOR_MONEY: HashUpgradeName = "Sell for Money";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function moneyMultiplier(ns: Pick<NsPort, "getPlayer">): number {
  try {
    const value = ns.getPlayer().mults?.["hacknet_node_money"];
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
  } catch {
    // The multiplier only feeds the zero-node estimate; 1 is the documented fallback.
    return 1;
  }
}

/** The hash upgrades whose level and cost the strategy needs this tick. */
export function observedHashUpgrades(config: Pick<Config, "hacknet">): readonly HashUpgradeName[] {
  const names: HashUpgradeName[] = [SELL_FOR_MONEY];
  for (const entry of config.hacknet.hashSpend) {
    if (!names.includes(entry.upgrade)) {
      names.push(entry.upgrade);
    }
  }
  return names;
}

function unavailable(reason: string): HacknetObservation {
  return {
    mode: "nodes",
    count: 0,
    max: 0,
    nodes: [],
    purchaseCost: Number.POSITIVE_INFINITY,
    hashes: 0,
    hashCapacity: 0,
    hashUpgradeLevels: {},
    hashCosts: {},
    moneyMultiplier: 1,
    unavailable: reason,
  };
}

export function observeHacknet(
  ns: Pick<NsPort, "hacknet" | "getPlayer">,
  config: Pick<Config, "hacknet">,
): HacknetObservation {
  try {
    const hacknet = ns.hacknet;
    const max = hacknet.maxNumNodes();
    const mode = Number.isFinite(max) ? "servers" : "nodes";
    const count = hacknet.numNodes();
    const nodes: HacknetNodeObservation[] = [];
    for (let index = 0; index < count; index += 1) {
      const stats = hacknet.getNodeStats(index);
      const costs: HacknetNodeCosts = {
        level: hacknet.getLevelUpgradeCost(index),
        ram: hacknet.getRamUpgradeCost(index),
        core: hacknet.getCoreUpgradeCost(index),
        ...(mode === "servers" ? { cache: hacknet.getCacheUpgradeCost(index) } : {}),
      };
      nodes.push({ ...stats, index, costs });
    }
    const purchaseCost = count < max ? hacknet.getPurchaseNodeCost() : Number.POSITIVE_INFINITY;

    if (mode === "nodes") {
      return {
        mode,
        count,
        max,
        nodes,
        purchaseCost,
        hashes: 0,
        hashCapacity: 0,
        hashUpgradeLevels: {},
        hashCosts: {},
        moneyMultiplier: moneyMultiplier(ns),
      };
    }

    const hashUpgradeLevels: Partial<Record<HashUpgradeName, number>> = {};
    const hashCosts: Partial<Record<HashUpgradeName, number>> = {};
    for (const upgrade of observedHashUpgrades(config)) {
      const level = hacknet.getHashUpgradeLevel(upgrade);
      if (level !== 0) {
        hashUpgradeLevels[upgrade] = level;
      }
      hashCosts[upgrade] = hacknet.hashCost(upgrade, 1);
    }
    return {
      mode,
      count,
      max,
      nodes,
      purchaseCost,
      hashes: hacknet.numHashes(),
      hashCapacity: hacknet.hashCapacity(),
      hashUpgradeLevels,
      hashCosts,
      moneyMultiplier: moneyMultiplier(ns),
    };
  } catch (error) {
    return unavailable(`hacknet read failed: ${messageOf(error)}`);
  }
}
