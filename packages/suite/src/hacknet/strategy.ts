/**
 * The pure Hacknet strategy (spec § 7.1–7.4): no `ns`, no clock, no module state.
 *
 * Buys: every owned node's level/RAM/core upgrade with a finite cost, plus a
 * new node while `count < max`, is valued in money/s (hashes at the
 * Sell-for-Money rate) and is eligible when its payback is within
 * `hacknet.maxPaybackHours`. The cheapest eligible candidate is bought first
 * (tie → lower payback → lower node index → kind order) until the next one
 * would pass the cycle cap `maxSpendShare × (money − reserve)`, would leave
 * money below `hacknet.reserve`, or `maxBuysPerCycle` is reached. After each
 * simulated buy the node is re-derived from the game's cost formula, so later
 * picks of the same node/kind carry `projected: true` (the executor re-reads
 * the live cost before every write).
 *
 * Only `hacknet.reserve` binds these buys; the global `spending.reserve` is
 * deliberately ignored (interview round 2).
 *
 * Hashes (server mode only): an overflow sell keeps hashes below
 * `min(hashSellThreshold × capacity, capacity − one evaluation interval of
 * production)`, so hashes made before the next evaluation always fit below
 * capacity; then the resolved `hashSpend` list is spent in strict
 * affordability order. `when` conditions choose the campaign branch
 * (Bladeburner Rank/SP while the Bladeburner worker is active, otherwise the
 * target-server economy upgrades on the current rooted economy target).
 * Unavailable or refused entries are reported once and do not block lower
 * entries; `Sell for Money` is overflow-only unless explicitly listed as a
 * cash goal. Both hash steps run even while buys are paused for an
 * augmentation, because neither spends money.
 */

import type { Config, HashSpendEntry } from "../config/types.ts";
import { formatHacknetNumber } from "./status.ts";
import { GAME_CONSTANTS } from "./types.ts";
import type {
  HacknetAction,
  HacknetCandidate,
  HacknetDecision,
  HacknetHashListEntry,
  HacknetHashSpend,
  HacknetObservation,
  HacknetUpgradeKind,
  HashUpgradeName,
} from "./types.ts";

/** The augmentation the suite is saving for (orchestrator `Decision.savingFor`). */
export interface HacknetSavingFor {
  readonly name: string;
  readonly price: number;
}

export interface HacknetContext {
  readonly money: number;
  readonly savingFor: HacknetSavingFor | null;
  /**
   * Game seconds until the next Hacknet evaluation (the loop delay). The
   * overflow guard keeps this much production of headroom below capacity
   * (spec § 7.4 step 1 amendment). Defaults to 0.
   */
  readonly secondsUntilNextEvaluation?: number;
  /**
   * Current best rooted economy target hostname (re-derived every tick from
   * the observation, never a stale or invented hostname). Undefined when no
   * server is farmable.
   */
  readonly target?: string | null;
  /**
   * True when the Bladeburner worker reports a running division session. Used
   * by `when: "bladeburnerActive" | "bladeburnerInactive"` entries. Defaults
   * to false.
   */
  readonly bladeburnerActive?: boolean;
}

type Mode = HacknetObservation["mode"];
type UpgradeKind = Exclude<HacknetUpgradeKind, "node">;

const KIND_ORDER: readonly HacknetUpgradeKind[] = ["level", "ram", "core", "cache", "node"];
const SELL_FOR_MONEY: HashUpgradeName = "Sell for Money";

interface SimNode {
  readonly index: number;
  level: number;
  ram: number;
  cores: number;
  cache: number;
  /** Share of RAM used by scripts (server mode); unchanged by upgrades. */
  readonly usedFraction: number;
  /** Raw production: money/s (nodes) or hashes/s (servers). */
  production: number;
  readonly costs: Record<UpgradeKind, number>;
  readonly projected: Record<UpgradeKind, boolean>;
}

interface NodeShape {
  readonly level: number;
  readonly ram: number;
  readonly cores: number;
  readonly cache: number;
  readonly usedFraction: number;
}

function finitePositive(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** `calculateMoneyGainRate` / `calculateHashGainRate` without the player multiplier. */
export function baseProduction(mode: Mode, shape: NodeShape): number {
  if (mode === "nodes") {
    const production = GAME_CONSTANTS.nodeProduction;
    return (
      shape.level *
      GAME_CONSTANTS.node.moneyGainPerLevel *
      Math.pow(production.ramGainBase, shape.ram - 1) *
      ((shape.cores + production.coreOffset) / production.coreDivisor)
    );
  }
  const production = GAME_CONSTANTS.serverProduction;
  return (
    GAME_CONSTANTS.server.hashesPerLevel *
    shape.level *
    Math.pow(production.ramGainBase, Math.log2(shape.ram)) *
    (1 + (shape.cores - 1) / production.coreDivisor) *
    (1 - shape.usedFraction)
  );
}

/** The single-step upgrade cost formula (no player cost multiplier); `Infinity` at max. */
export function baseUpgradeCost(mode: Mode, kind: UpgradeKind, shape: NodeShape): number {
  const doubled = shape.ram * GAME_CONSTANTS.ramUpgradeFactor;
  if (mode === "nodes") {
    const node = GAME_CONSTANTS.node;
    switch (kind) {
      case "level":
        return shape.level + 1 > node.maxLevel
          ? Number.POSITIVE_INFINITY
          : node.levelBaseCost * Math.pow(node.upgradeLevelMult, shape.level - 1);
      case "ram":
        return doubled > node.maxRam
          ? Number.POSITIVE_INFINITY
          : shape.ram *
              node.ramBaseCost *
              Math.pow(node.upgradeRamMult, Math.round(Math.log2(shape.ram)));
      case "core":
        return shape.cores + 1 > node.maxCores
          ? Number.POSITIVE_INFINITY
          : node.coreBaseCost * Math.pow(node.upgradeCoreMult, shape.cores - 1);
      case "cache":
        return Number.POSITIVE_INFINITY;
    }
  }
  const server = GAME_CONSTANTS.server;
  switch (kind) {
    case "level":
      return shape.level + 1 > server.maxLevel
        ? Number.POSITIVE_INFINITY
        : server.levelBaseFactor * server.baseCost * Math.pow(server.upgradeLevelMult, shape.level);
    case "ram":
      return doubled > server.maxRam
        ? Number.POSITIVE_INFINITY
        : shape.ram *
            server.ramBaseCost *
            Math.pow(server.upgradeRamMult, Math.round(Math.log2(shape.ram)));
    case "core":
      return shape.cores + 1 > server.maxCores
        ? Number.POSITIVE_INFINITY
        : server.coreBaseCost * Math.pow(server.upgradeCoreMult, shape.cores - 1);
    case "cache":
      return shape.cache + 1 > server.maxCache
        ? Number.POSITIVE_INFINITY
        : server.cacheBaseCost * Math.pow(server.upgradeCacheMult, shape.cache - 1);
  }
}

/** `getCostOfNextHacknetNode` / `HacknetServer` purchase cost for owning `count`. */
export function basePurchaseCost(mode: Mode, count: number): number {
  if (mode === "nodes") {
    return GAME_CONSTANTS.node.baseCost * Math.pow(GAME_CONSTANTS.node.purchaseNextMult, count);
  }
  const server = GAME_CONSTANTS.server;
  return count >= server.maxServers
    ? Number.POSITIVE_INFINITY
    : server.baseCost * Math.pow(server.purchaseMult, count);
}

function applyUpgrade(shape: NodeShape, kind: UpgradeKind): NodeShape {
  switch (kind) {
    case "level":
      return { ...shape, level: shape.level + 1 };
    case "ram":
      return { ...shape, ram: shape.ram * GAME_CONSTANTS.ramUpgradeFactor };
    case "core":
      return { ...shape, cores: shape.cores + 1 };
    case "cache":
      return { ...shape, cache: shape.cache + 1 };
  }
}

/**
 * Candidate ordering (spec § 7.2): cheapest first; ties go to the lower payback,
 * then the lower node index, then level < ram < core < cache < node.
 */
export function compareCandidates(left: HacknetCandidate, right: HacknetCandidate): number {
  return (
    left.cost - right.cost ||
    left.paybackHours - right.paybackHours ||
    left.node - right.node ||
    KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind)
  );
}

function paybackHours(cost: number, gainPerSec: number): number {
  return gainPerSec > 0
    ? cost / gainPerSec / GAME_CONSTANTS.secondsPerHour
    : Number.POSITIVE_INFINITY;
}

/** One levelled hash-upgrade purchase: `costPerLevel × (level + 1)`; Sell for Money is flat. */
export function baseHashCost(upgrade: HashUpgradeName, level: number): number {
  const meta = GAME_CONSTANTS.hashUpgrades[upgrade];
  return "cost" in meta ? meta.cost : meta.costPerLevel * (level + 1);
}

interface HashPlan {
  readonly spends: readonly HacknetHashSpend[];
  readonly lines: readonly string[];
  /** Hash conditions the overflow guard cannot cure (logged as `hacknet: hashes: …`). */
  readonly warnings: readonly string[];
  /** Resolved ordered list (conditions applied, dynamic targets resolved). */
  readonly list: readonly HacknetHashListEntry[];
  /** Set when the cache rule (§ 7.4 step 3) applies: the head entry's hash cost. */
  readonly cacheHeadCost?: number;
}

/** Observed hashes/s across all servers (non-finite readings count as 0). */
function hashRate(obs: HacknetObservation): number {
  return obs.nodes.reduce(
    (total, node) => total + (finitePositive(node.production) ? node.production : 0),
    0,
  );
}

/** § 7.4: overflow guard, then the strict-priority list. Server mode only. */
function planHashes(
  obs: HacknetObservation,
  hacknet: Config["hacknet"],
  secondsUntilNextEvaluation: number,
  context: HacknetContext,
): HashPlan {
  if (obs.mode !== "servers") {
    return { spends: [], lines: [], warnings: [], list: [] };
  }
  const spends: HacknetHashSpend[] = [];
  const lines: string[] = [];
  const costs = obs.hashCosts ?? {};
  const levels: Partial<Record<HashUpgradeName, number>> = { ...obs.hashUpgradeLevels };
  const observedLevels = obs.hashUpgradeLevels;
  const hashCost = (upgrade: HashUpgradeName): number => {
    const level = levels[upgrade] ?? 0;
    const observed = costs[upgrade];
    const base = baseHashCost(upgrade, level);
    const baseAtObserved = baseHashCost(upgrade, observedLevels[upgrade] ?? 0);
    // Scale the formula by the observed/formula ratio so a game-side multiplier carries over.
    return finitePositive(observed) ? (observed * base) / baseAtObserved : base;
  };

  let hashes = obs.hashes;
  const capacity = obs.hashCapacity;
  const warnings: string[] = [];

  // Resolve the configured policy for this tick: campaign conditions and the
  // current economy target are evaluated fresh from the context. A condition
  // that does not hold is simply not part of this goal; a target-required
  // entry with no current target is reported once and skipped.
  const list: HacknetHashListEntry[] = [];
  for (const entry of hacknet.hashSpend as readonly HashSpendEntry[]) {
    const conditionHolds =
      entry.when === undefined ||
      (entry.when === "bladeburnerActive" && context.bladeburnerActive === true) ||
      (entry.when === "bladeburnerInactive" && context.bladeburnerActive !== true);
    if (!conditionHolds) {
      continue;
    }
    let target = entry.target;
    if (entry.targetFrom === "currentTarget") {
      const current =
        typeof context.target === "string" && context.target.length > 0
          ? context.target
          : undefined;
      if (current === undefined) {
        const line = `unavailable "${entry.upgrade}": no current economy target`;
        if (!warnings.includes(line)) {
          warnings.push(line);
        }
        continue;
      }
      target = current;
    }
    list.push({
      upgrade: entry.upgrade,
      ...(target === undefined ? {} : { target }),
      ...(entry.maxLevel === undefined ? {} : { maxLevel: entry.maxLevel }),
    });
  }

  // § 7.4 step 1 (amended): leave one evaluation interval of production below
  // capacity, so hashes made before the next evaluation are never lost.
  const intervalProduction = hashRate(obs) * Math.max(0, secondsUntilNextEvaluation);
  const threshold = hacknet.hashSellThreshold * capacity;
  const target = Math.max(0, Math.min(threshold, capacity - intervalProduction));
  if (capacity > 0 && intervalProduction >= capacity) {
    warnings.push(
      `capacity < one interval of production (capacity ${formatHacknetNumber(capacity)}, ${formatHacknetNumber(intervalProduction)} hashes per ${formatHacknetNumber(secondsUntilNextEvaluation)}s)`,
    );
  }
  if (capacity > 0 && hashes >= target) {
    const sellCost = hashCost(SELL_FOR_MONEY);
    const needed = Math.floor((hashes - target) / sellCost) + 1;
    const count = Math.min(needed, Math.floor(hashes / sellCost));
    if (count >= 1) {
      hashes -= count * sellCost;
      spends.push({ source: "overflow", upgrade: SELL_FOR_MONEY, count });
      lines.push(
        `overflow: sell ${count}×${formatHacknetNumber(sellCost)} hashes; hashes ${formatHacknetNumber(obs.hashes)}≥target ${formatHacknetNumber(target)} = min(${hacknet.hashSellThreshold}×capacity ${formatHacknetNumber(capacity)}, capacity − ${formatHacknetNumber(intervalProduction)} per interval)`,
      );
    }
  }

  // `Sell for Money` is overflow-only unless the operator explicitly puts it in
  // the ordered list as a cash goal; it is then handled like any other entry.
  let listSpends = 0;
  const capped = (entry: HacknetHashListEntry): boolean =>
    entry.maxLevel !== undefined && (levels[entry.upgrade] ?? 0) >= entry.maxLevel;
  entries: for (const entry of list) {
    for (;;) {
      const level = levels[entry.upgrade] ?? 0;
      if (capped(entry)) {
        continue entries;
      }
      if (listSpends >= hacknet.maxBuysPerCycle) {
        lines.push(`list: maxBuysPerCycle=${hacknet.maxBuysPerCycle} hash spends reached`);
        break entries;
      }
      const cost = hashCost(entry.upgrade);
      if (!Number.isFinite(cost) || cost > hashes) {
        lines.push(
          `list: stop at "${entry.upgrade}" cost ${formatHacknetNumber(cost)} > hashes ${formatHacknetNumber(hashes)} (strict priority)`,
        );
        break entries;
      }
      hashes -= cost;
      levels[entry.upgrade] = level + 1;
      listSpends += 1;
      const last = spends.at(-1);
      if (
        last !== undefined &&
        last.source === "list" &&
        last.upgrade === entry.upgrade &&
        last.target === entry.target
      ) {
        spends[spends.length - 1] = { ...last, count: last.count + 1 };
      } else {
        spends.push({
          source: "list",
          upgrade: entry.upgrade,
          ...(entry.target === undefined ? {} : { target: entry.target }),
          count: 1,
        });
      }
    }
  }

  // The head is the first entry still uncapped after steps 1–2 (an entry capped
  // by this tick's spending no longer blocks the list).
  const head = list.find((entry) => !capped(entry))?.upgrade;
  if (head !== undefined) {
    const headCost = hashCost(head);
    if (capacity > 0 && capacity < headCost) {
      lines.push(
        `cache: capacity ${formatHacknetNumber(capacity)} < "${head}" cost ${formatHacknetNumber(headCost)}`,
      );
      return { spends, lines, warnings, list, cacheHeadCost: headCost };
    }
  }
  return { spends, lines, warnings, list };
}

function summary(
  obs: HacknetObservation,
  actions: readonly HacknetAction[],
  hashSpends: readonly HacknetHashSpend[],
  stopReason: string,
): string {
  const spend = actions.reduce((total, action) => total + action.cost, 0);
  const hashCount = hashSpends.reduce((total, entry) => total + entry.count, 0);
  const estimateNote = actions.some((action) => action.estimated === true)
    ? " estimate: true (new-node gain from formula × hacknet money mult; no node to measure)"
    : "";
  return `mode=${obs.mode} nodes=${obs.count}/${obs.max} buys=${actions.length} spend=${formatHacknetNumber(spend)} hashSpends=${hashCount}${estimateNote} — ${stopReason}`;
}

export function decideHacknet(
  obs: HacknetObservation,
  config: Pick<Config, "hacknet">,
  context: HacknetContext,
): HacknetDecision {
  const hacknet = config.hacknet;
  if (obs.unavailable !== undefined) {
    const stopReason = `hold: hacknet unavailable (${obs.unavailable})`;
    return { actions: [], hashSpends: [], reason: summary(obs, [], [], stopReason), stopReason };
  }

  const hashPlan = planHashes(
    obs,
    hacknet,
    context.secondsUntilNextEvaluation ?? 0,
    context,
  );
  const hashSpends = hashPlan.spends;
  const decided = (
    actions: readonly HacknetAction[],
    stopReason: string,
    budget?: HacknetDecision["budget"],
  ): HacknetDecision => {
    const hashNote = hashPlan.lines.length === 0 ? "" : `; hashes: ${hashPlan.lines.join("; ")}`;
    return {
      actions,
      hashSpends,
      reason: summary(obs, actions, hashSpends, stopReason) + hashNote,
      stopReason,
      ...(hashPlan.warnings.length === 0 ? {} : { hashWarnings: hashPlan.warnings }),
      ...(hashPlan.list.length === 0 ? {} : { hashList: hashPlan.list }),
      ...(budget === undefined ? {} : { budget }),
    };
  };

  if (context.savingFor !== null) {
    return decided(
      [],
      `paused: saving for ${context.savingFor.name} at ${formatHacknetNumber(context.savingFor.price)}`,
    );
  }
  const reserve = hacknet.reserve;
  const spare = context.money - reserve;
  if (!(spare > 0)) {
    return decided(
      [],
      `hold: money ${formatHacknetNumber(context.money)} below hacknet reserve ${formatHacknetNumber(reserve)}`,
    );
  }
  const cap = hacknet.maxSpendShare * spare;
  const budget = { money: context.money, reserve, cap };
  const maxHours = hacknet.maxPaybackHours;
  const moneyPerUnit = obs.mode === "servers" ? GAME_CONSTANTS.hashMoney.valuePerHash : 1;

  const shapeOf = (node: HacknetObservation["nodes"][number]): NodeShape => ({
    level: node.level,
    ram: node.ram,
    cores: node.cores,
    cache: node.cache ?? 1,
    usedFraction: obs.mode === "servers" && node.ram > 0 ? (node.ramUsed ?? 0) / node.ram : 0,
  });

  // Per-kind cost multiplier inferred from the observed costs (player cost mults).
  const costMult = (kind: UpgradeKind): number => {
    for (const node of obs.nodes) {
      const observed = node.costs[kind];
      const base = baseUpgradeCost(obs.mode, kind, shapeOf(node));
      if (finitePositive(observed) && finitePositive(base)) {
        return observed / base;
      }
    }
    return 1;
  };
  const mults: Record<UpgradeKind, number> = {
    level: costMult("level"),
    ram: costMult("ram"),
    core: costMult("core"),
    cache: costMult("cache"),
  };
  const purchaseBase = basePurchaseCost(obs.mode, obs.count);
  const purchaseMult =
    finitePositive(obs.purchaseCost) && finitePositive(purchaseBase)
      ? obs.purchaseCost / purchaseBase
      : 1;

  // Production multiplier from node 0 (spec § 7.1); the player multiplier otherwise.
  const first = obs.nodes[0];
  const firstBase = first === undefined ? 0 : baseProduction(obs.mode, shapeOf(first));
  const observedMult =
    first !== undefined && firstBase > 0 && Number.isFinite(first.production)
      ? first.production / firstBase
      : undefined;
  const productionMult = observedMult ?? obs.moneyMultiplier;
  const estimated = observedMult === undefined;

  const sim: SimNode[] = obs.nodes.map((node) => ({
    index: node.index,
    ...shapeOf(node),
    production: Number.isFinite(node.production) ? node.production : 0,
    costs: {
      level: node.costs.level,
      ram: node.costs.ram,
      core: node.costs.core,
      cache:
        obs.mode === "servers"
          ? (node.costs.cache ?? Number.POSITIVE_INFINITY)
          : Number.POSITIVE_INFINITY,
    },
    projected: { level: false, ram: false, core: false, cache: false },
  }));
  let count = obs.count;
  let purchaseCost = count < obs.max ? obs.purchaseCost : Number.POSITIVE_INFINITY;
  let purchaseProjected = false;
  let cacheAvailable = hashPlan.cacheHeadCost !== undefined;
  const cacheGain =
    hashPlan.cacheHeadCost === undefined
      ? 0
      : (hashPlan.cacheHeadCost * GAME_CONSTANTS.hashMoney.valuePerHash) /
        GAME_CONSTANTS.secondsPerHour;

  const upgradeGain = (node: SimNode, kind: UpgradeKind): number => {
    const before = baseProduction(obs.mode, node);
    if (!(before > 0) || node.production <= 0) {
      return 0;
    }
    const after = baseProduction(obs.mode, applyUpgrade(node, kind));
    return (node.production * (after / before) - node.production) * moneyPerUnit;
  };

  const candidates = (): HacknetCandidate[] => {
    const out: HacknetCandidate[] = [];
    for (const node of sim) {
      for (const kind of ["level", "ram", "core"] as const) {
        const cost = node.costs[kind];
        if (!finitePositive(cost)) {
          continue;
        }
        const gainPerSec = upgradeGain(node, kind);
        out.push({
          kind,
          node: node.index,
          cost,
          gainPerSec,
          paybackHours: paybackHours(cost, gainPerSec),
          projected: node.projected[kind],
        });
      }
    }
    if (cacheAvailable) {
      let best: HacknetCandidate | undefined;
      for (const node of sim) {
        const cost = node.costs.cache;
        if (finitePositive(cost) && (best === undefined || cost < best.cost)) {
          best = {
            kind: "cache",
            node: node.index,
            cost,
            gainPerSec: cacheGain,
            paybackHours: paybackHours(cost, cacheGain),
            projected: node.projected.cache,
          };
        }
      }
      if (best !== undefined) {
        out.push(best);
      }
    }
    if (count < obs.max && finitePositive(purchaseCost)) {
      const gainPerSec =
        baseProduction(obs.mode, { level: 1, ram: 1, cores: 1, cache: 1, usedFraction: 0 }) *
        productionMult *
        moneyPerUnit;
      out.push({
        kind: "node",
        node: count,
        cost: purchaseCost,
        gainPerSec,
        paybackHours: paybackHours(purchaseCost, gainPerSec),
        projected: purchaseProjected,
        ...(estimated ? { estimated: true } : {}),
      });
    }
    return out;
  };

  const actions: HacknetAction[] = [];
  let spent = 0;
  let stopReason = "";
  const budgetNote = (): string =>
    `spent=${formatHacknetNumber(spent)}/cap=${formatHacknetNumber(cap)} reserve=${formatHacknetNumber(reserve)}`;

  while (stopReason === "") {
    if (actions.length >= hacknet.maxBuysPerCycle) {
      stopReason = `limit: maxBuysPerCycle=${hacknet.maxBuysPerCycle} reached ${budgetNote()}`;
      break;
    }
    const eligible = candidates().filter(
      (candidate) => candidate.gainPerSec > 0 && candidate.paybackHours <= maxHours,
    );
    if (eligible.length === 0) {
      stopReason =
        actions.length === 0
          ? `hold: no candidate with payback ≤ ${maxHours}h ${budgetNote()}`
          : `done: no further candidate with payback ≤ ${maxHours}h ${budgetNote()}`;
      break;
    }
    const best = eligible.reduce((left, right) =>
      compareCandidates(right, left) < 0 ? right : left,
    );
    const label = `${best.kind} node=${best.node} cost=${formatHacknetNumber(best.cost)}`;
    if (spent + best.cost > cap) {
      stopReason = `cap: next ${label} would exceed ${budgetNote()}`;
      break;
    }
    if (context.money - spent - best.cost < reserve) {
      stopReason = `reserve: next ${label} would leave money below ${budgetNote()}`;
      break;
    }
    actions.push({
      kind: best.kind,
      node: best.node,
      cost: best.cost,
      paybackHours: best.paybackHours,
      projected: best.projected,
      gainPerSec: best.gainPerSec,
      ...(best.estimated === true ? { estimated: true } : {}),
    });
    spent += best.cost;

    if (best.kind === "node") {
      const shape: NodeShape = { level: 1, ram: 1, cores: 1, cache: 1, usedFraction: 0 };
      const costs = {} as Record<UpgradeKind, number>;
      for (const kind of ["level", "ram", "core", "cache"] as const) {
        costs[kind] =
          kind === "cache" && obs.mode !== "servers"
            ? Number.POSITIVE_INFINITY
            : baseUpgradeCost(obs.mode, kind, shape) * mults[kind];
      }
      sim.push({
        index: count,
        ...shape,
        production: baseProduction(obs.mode, shape) * productionMult,
        costs,
        projected: { level: true, ram: true, core: true, cache: true },
      });
      count += 1;
      purchaseCost =
        count < obs.max
          ? basePurchaseCost(obs.mode, count) * purchaseMult
          : Number.POSITIVE_INFINITY;
      purchaseProjected = true;
      continue;
    }
    const node = sim.find((candidate) => candidate.index === best.node);
    if (node === undefined) {
      break;
    }
    if (best.kind === "cache") {
      cacheAvailable = false;
    }
    const kind = best.kind;
    const before = baseProduction(obs.mode, node);
    const next = applyUpgrade(node, kind);
    const after = baseProduction(obs.mode, next);
    node.production = before > 0 ? node.production * (after / before) : node.production;
    node.level = next.level;
    node.ram = next.ram;
    node.cores = next.cores;
    node.cache = next.cache;
    node.costs[kind] = baseUpgradeCost(obs.mode, kind, next) * mults[kind];
    node.projected[kind] = true;
  }

  return decided(actions, stopReason, budget);
}
