import type { Config } from "../config/types.ts";
import { planRooting, portBudget } from "../economy/rooting.ts";
import { isTargetEligible, securityExcess } from "../economy/scoring.ts";
import { decideHacknet } from "../hacknet/strategy.ts";
import type { HacknetDecision } from "../hacknet/types.ts";
import { capReached, evaluateNextAugmentation } from "../progression/augmentations.ts";
import { planProgression } from "../progression/planner.ts";
import { effectiveMinInstallCount, resolveReputationPolicy } from "../progression/policy.ts";
import { nextAccessPurchase } from "../stocks/access.ts";
import { decideStocks } from "../stocks/strategy.ts";
import { stocksLedgerOrEmpty } from "../stocks/types.ts";
import { effectiveReserve } from "./budget.ts";
import { isBitnodeComplete } from "./ledger.ts";
import { BLADES_SIMULACRUM } from "./simulacrum.ts";
import {
  DAEDALUS,
  RED_PILL,
  evaluateDaedalusGate,
  planRedPill,
  redPillInstalled,
} from "../completion/daedalus.ts";
import { WORLD_DAEMON, evaluateWorldDaemon } from "../completion/worldDaemon.ts";
import type {
  Action,
  Decision,
  FactionObservation,
  Observation,
  Phase,
  SavingFor,
  ServerObservation,
} from "./types.ts";
import type { Ledger } from "./types.ts";
import type { StockDecision } from "../stocks/types.ts";

type Thresholds = Readonly<Record<string, number | string | boolean>>;

interface View {
  readonly config: Config;
  readonly obs: Observation;
  readonly ledger: Ledger;
  readonly thresholds: Thresholds;
  readonly installed: ReadonlySet<string>;
  readonly owned: ReadonlySet<string>;
}

function thresholdsFrom(observation: Observation, config: Config): Thresholds {
  return {
    reserve: config.spending.reserve,
    keepReserve: config.augmentations.keepReserve,
    augmentationCap: config.spending.augmentations.cap,
    minInstallCount: effectiveMinInstallCount(observation, config),
    factionRepMode: resolveReputationPolicy(observation, config).mode,
    minMoneyRatio: config.targeting.minMoneyRatio,
    maxSecurityRatio: config.targeting.maxSecurityRatio,
    maxBatches: config.batching.maxBatches,
  };
}

function decision(
  view: View,
  phase: Phase,
  actions: readonly Action[],
  nextGoal: string,
  reason: string,
  warnings: readonly string[] = [],
  parked = false,
  target: string | null = null,
): Decision {
  return Object.freeze({
    phase,
    target,
    nextGoal,
    reason,
    actions: Object.freeze([...actions]),
    warnings: Object.freeze([...warnings]),
    thresholds: view.thresholds,
    parked,
  });
}

function idle(
  view: View,
  phase: Phase,
  nextGoal: string,
  reason: string,
  warnings: readonly string[] = [],
  parked = false,
): Decision {
  return decision(view, phase, [{ type: "idle", reason }], nextGoal, reason, warnings, parked);
}

function installDecision(view: View, phase: Phase, names: readonly string[]): Decision {
  const reason = `install ${names.length} purchased augmentation(s) before buying more`;
  return decision(
    view,
    phase,
    [{ type: "installAugmentations", names: [...names], reason }],
    "install augmentations",
    reason,
    [],
    false,
    null,
  );
}

/**
 * The configured target score.
 *
 * Value potential (`maxMoney / minSecurity`) carries the ranking, so a drained
 * high-value server still beats a full low-value one: the grow and weaken legs
 * exist to recover it. The live security penalty is bounded
 * (`excess/(1+excess)`), which keeps `scoreWeights.security` live without
 * letting a noisy server starve the best target. `minMoneyRatio` and
 * `maxSecurityRatio` are enforced by the production launcher as grow/weaken
 * preparation steps, so they change behaviour without being applied twice.
 */
function targetingScore(server: ServerObservation, config: Config): number {
  const weights = config.targeting.scoreWeights;
  const hardness = Math.max(1, server.minDifficulty);
  const potentialMoneyTerm = Math.log10(1 + server.moneyMax / hardness);
  const excess = securityExcess(server);
  const boundedNoise = excess / (1 + excess);
  return weights.money * potentialMoneyTerm - weights.security * boundedNoise;
}

function selectTarget(
  rooted: readonly ServerObservation[],
  config: Config,
): ServerObservation | undefined {
  if (rooted.length === 0) {
    return undefined;
  }
  return [...rooted].sort(
    (a, b) =>
      targetingScore(b, config) - targetingScore(a, config) || a.hostname.localeCompare(b.hostname),
  )[0];
}

/**
 * The current best rooted economy target, re-derived from the observation
 * every tick. Hacknet uses this for `targetFrom: "currentTarget"` entries so a
 * hash upgrade can never point at a stale or invented hostname.
 */
export function currentEconomyTarget(
  observation: Observation,
  config: Config,
): ServerObservation | undefined {
  const rooted = observation.servers.filter((server) =>
    isTargetEligible(server, observation.player.hackingLevel),
  );
  return selectTarget(rooted, config);
}

/** C3 line for the capacity step; the caps and reserve are applied by the budget function. */
const capacityReason =
  "buy home RAM or a cloud server when spending.homeRam.cap, spending.cloudServers.cap and the reserve allow";

/**
 * Pick the observation-derived money action. Used by the money phase and by
 * the world-daemon re-climb; it never reads anything but the observation.
 */
function farmingDecision(view: View, phase: Phase, nextGoal: string): Decision {
  const { obs, config } = view;
  // One authority for target eligibility: home and purchased servers are never
  // farmable, and the game throws if a batch targets home.
  const rooted = obs.servers.filter((server) => isTargetEligible(server, obs.player.hackingLevel));
  // Rooting is reachable whenever the target is rootable now *or* becomes
  // rootable by buying missing darkweb programs inside the reserve-derived
  // budget. Requiring the openers to be owned already would deadlock the run.
  // This is evaluated every tick, including while farming: otherwise the suite
  // farms the first server it roots forever and never climbs the network.
  const rootable = obs.servers
    .filter((server) => !server.hasAdminRights)
    .map((server) => ({
      server,
      plan: planRooting({
        target: server,
        hackingLevel: obs.player.hackingLevel,
        owned: obs.player.portOpeners,
        budget: portBudget(config, obs.player.money),
        reserve: effectiveReserve(config),
      }),
    }))
    .filter(({ plan }) => plan.rootable)
    .sort(
      ({ server: a }, { server: b }) =>
        a.requiredHackingSkill - b.requiredHackingSkill ||
        b.moneyMax - a.moneyMax ||
        a.hostname.localeCompare(b.hostname),
    );
  const rootTarget = rootable[0];

  const rootAction: Action | undefined =
    rootTarget === undefined
      ? undefined
      : {
          type: "rootServer",
          target: rootTarget.server.hostname,
          reason: rootTarget.plan.reason,
        };

  if (rooted.length > 0) {
    const target = selectTarget(rooted, config);
    if (target !== undefined) {
      const actions: Action[] = [
        {
          type: "runBatches",
          target: target.hostname,
          reason: `target ${target.hostname} scored highest under targeting weights`,
        },
        ...(rootAction === undefined ? [] : [rootAction]),
        { type: "upgradeCapacity", reason: capacityReason },
      ];
      return decision(
        view,
        phase,
        actions,
        nextGoal,
        `score ${target.hostname} with money weight ${config.targeting.scoreWeights.money} and security weight ${config.targeting.scoreWeights.security}; minMoneyRatio ${config.targeting.minMoneyRatio}, maxSecurityRatio ${config.targeting.maxSecurityRatio}`,
        [],
        false,
        target.hostname,
      );
    }
  }

  if (rootTarget !== undefined) {
    const { server, plan } = rootTarget;
    // `plan.reason` already begins with "root <host>: ..."; emitting it
    // directly keeps the C3 justification free of a duplicated prefix.
    const reason = plan.reason;
    return decision(
      view,
      phase,
      [
        { type: "rootServer", target: server.hostname, reason },
        { type: "upgradeCapacity", reason: capacityReason },
      ],
      nextGoal,
      `root the cheapest in-level server; ${server.hostname} needs ${server.numOpenPortsRequired} port(s)`,
      [],
      false,
      server.hostname,
    );
  }

  return idle(
    view,
    phase,
    nextGoal,
    "no reachable server can be rooted or farmed with the current level and programs",
    [
      "no money target: no rooted server is farmable and no unrooted server meets the level/port gate",
    ],
    true,
  );
}

function joinDecision(
  view: View,
  phase: Phase,
  faction: string,
  nextGoal: string,
  reason: string,
): Decision {
  return decision(
    view,
    phase,
    [{ type: "joinFaction", faction, reason }],
    nextGoal,
    reason,
    [],
    false,
    faction,
  );
}

function repDecision(
  view: View,
  faction: FactionObservation,
  targetRep: number,
  reason: string,
  phase: Phase = "rep",
): Decision {
  if (!faction.isMember) {
    return joinDecision(
      view,
      phase,
      faction.name,
      `join ${faction.name}`,
      `join ${faction.name} before working it: an invitation is not membership`,
    );
  }
  const nextGoal = `reach ${targetRep} reputation with ${faction.name}`;
  return decision(
    view,
    phase,
    [
      {
        type: "workForFaction",
        faction: faction.name,
        workType: "hacking",
        reason,
      },
    ],
    nextGoal,
    reason,
    [],
    false,
    faction.name,
  );
}

function withSavingFor(decision: Decision, savingFor: SavingFor | null): Decision {
  return savingFor === null ? decision : Object.freeze({ ...decision, savingFor });
}

/**
 * The augmentation a farm step is saving for (spec § 4.2 amendment): the
 * planner's own evaluation of the next configured augmentation (spec § 14.1;
 * never parsed from `nextGoal`) when it is rep-ready and its **price** exceeds
 * the money on hand. Affordability is judged against the price only: when the
 * planner holds back merely because of the global `spending.reserve`, Hacknet
 * is not paused (only `hacknet.reserve` binds it, anti-scenario 2). A capped
 * cycle farms without saving: no purchase may happen before the install.
 */
function unaffordableAugmentation(view: View): SavingFor | null {
  if (capReached(view.obs, view.ledger, view.config)) {
    return null;
  }
  const evaluation = evaluateNextAugmentation(view.obs, view.config, view.ledger);
  if (
    evaluation.state !== "unaffordable" ||
    evaluation.name === null ||
    evaluation.augmentation === null
  ) {
    return null;
  }
  const price = evaluation.augmentation.price;
  return view.obs.player.money < price ? { name: evaluation.name, price } : null;
}

/**
 * An augmentation purchase action in this tick's decision is what the suite is
 * saving for: an always-on module must not spend the same money first.
 */
function purchasedThisTick(decision: Decision): SavingFor | null {
  for (const action of decision.actions) {
    if (action.type === "purchaseAugmentation") {
      return { name: action.name, price: action.price };
    }
  }
  return null;
}

/**
 * Without The Blade's Simulacrum an active Bladeburner action owns the action
 * slot: starting faction work would cancel it (and the game would cancel the
 * Bladeburner action in turn). Farm instead and keep the rep goal parked.
 */
function exclusiveBladeburnerDeferral(view: View, phase: Phase, faction: string): Decision | undefined {
  if (view.obs.player.bladeburnerExclusive !== true) {
    return undefined;
  }
  const reason = `Bladeburner action is exclusive without ${BLADES_SIMULACRUM}; deferring faction work for ${faction}`;
  return farmingDecision(view, phase, reason);
}

/** Money, rep and augmentation routing for the pre-Daedalus part of the run. */
function progressionDecision(view: View): Decision {
  const plan = planProgression(view.obs, view.config, view.ledger);
  const intent = plan.intent;

  switch (intent.kind) {
    case "install":
      return installDecision(view, plan.phase, intent.names);
    case "purchase": {
      const seller = view.obs.factions.find((candidate) => candidate.name === intent.faction);
      if (seller !== undefined && !seller.isMember) {
        // Join-then-buy: the purchase follows the join, so its price is spoken for.
        return withSavingFor(
          joinDecision(
            view,
            plan.phase,
            seller.name,
            `join ${seller.name}`,
            `join ${seller.name} before purchasing ${intent.name}: an invitation is not membership`,
          ),
          { name: intent.name, price: intent.price },
        );
      }
      return decision(
        view,
        plan.phase,
        [
          {
            type: "purchaseAugmentation",
            faction: intent.faction,
            name: intent.name,
            price: intent.price,
            reason: intent.reason,
          },
        ],
        plan.nextGoal,
        intent.reason,
        [],
        false,
        intent.name,
      );
    }
    case "donate": {
      const faction = view.obs.factions.find((candidate) => candidate.name === intent.faction);
      if (faction === undefined) {
        const reason = `faction ${intent.faction} was planned for donation but is absent from the observation`;
        return idle(view, plan.phase, plan.nextGoal, reason, [reason], true);
      }
      if (!faction.isMember) {
        return withSavingFor(
          joinDecision(
            view,
            plan.phase,
            faction.name,
            `join ${faction.name}`,
            `join ${faction.name} before donating: an invitation is not membership`,
          ),
          { name: `donation to ${faction.name}`, price: intent.amount },
        );
      }
      return decision(
        view,
        plan.phase,
        [
          {
            type: "donateToFaction",
            faction: intent.faction,
            amount: intent.amount,
            targetRep: intent.targetRep,
            reason: intent.reason,
          },
        ],
        plan.nextGoal,
        intent.reason,
        [],
        false,
        intent.faction,
      );
    }
    case "work": {
      const deferred = exclusiveBladeburnerDeferral(view, plan.phase, intent.faction);
      if (deferred !== undefined) {
        return deferred;
      }
      const faction = view.obs.factions.find((candidate) => candidate.name === intent.faction);
      if (faction === undefined) {
        const reason = `faction ${intent.faction} was planned but is absent from the observation`;
        return idle(view, plan.phase, plan.nextGoal, reason, [reason], true);
      }
      return repDecision(view, faction, intent.targetRep, intent.reason, plan.phase);
    }
    case "farm": {
      const farming = withSavingFor(
        farmingDecision(view, plan.phase, plan.nextGoal),
        unaffordableAugmentation(view),
      );
      const gate = evaluateDaedalusGate(view.obs, view.ledger);
      if (gate.met) {
        return farming;
      }
      // Waiting for the Daedalus invite: say which precondition is missing.
      const waiting = `daedalus: waiting on ${gate.missing.join("; ")}`;
      return Object.freeze({
        ...farming,
        warnings: Object.freeze([...farming.warnings, waiting]),
      });
    }
  }
}

function redPillDecision(view: View, daedalus: FactionObservation): Decision {
  const step = planRedPill(view.obs, view.config, view.ledger, daedalus);
  switch (step.kind) {
    case "done":
      return worldDaemonDecision(view);
    case "park":
      return idle(
        view,
        "redpill",
        "await a valid Red Pill offer from Daedalus",
        step.reason,
        [step.warning],
        true,
      );
    case "install":
      return installDecision(view, "redpill", step.names);
    case "donate": {
      if (!step.faction.isMember) {
        return withSavingFor(
          joinDecision(
            view,
            "redpill",
            DAEDALUS,
            `join ${DAEDALUS}`,
            `join ${DAEDALUS} before donating: an invitation is not membership`,
          ),
          { name: `donation to ${DAEDALUS}`, price: step.amount },
        );
      }
      return decision(
        view,
        "redpill",
        [
          {
            type: "donateToFaction",
            faction: DAEDALUS,
            amount: step.amount,
            targetRep: step.targetRep,
            reason: step.reason,
          },
        ],
        `donate ${step.amount} to ${DAEDALUS} for ${step.targetRep} reputation`,
        step.reason,
        [],
        false,
        DAEDALUS,
      );
    }
    case "work": {
      const deferred = exclusiveBladeburnerDeferral(view, "redpill", step.faction.name);
      if (deferred !== undefined) {
        return deferred;
      }
      return repDecision(view, step.faction, step.targetRep, step.reason, "redpill");
    }
    case "farm":
      // The farm step is decided against `effectiveReserve`; `savingFor` is
      // judged against the price only (spec § 4.2 amendment (c)). The Red Pill
      // costs $0 in v3.0.1, so the global reserve alone must not pause Hacknet.
      return withSavingFor(
        farmingDecision(view, "redpill", `afford ${RED_PILL} at ${step.price}`),
        view.obs.player.money < step.price ? { name: RED_PILL, price: step.price } : null,
      );
    case "purchase":
      if (!daedalus.isMember) {
        return withSavingFor(
          joinDecision(
            view,
            "redpill",
            DAEDALUS,
            `join ${DAEDALUS}`,
            `join ${DAEDALUS} before purchasing ${RED_PILL}: an invitation is not membership`,
          ),
          { name: RED_PILL, price: step.price },
        );
      }
      return decision(
        view,
        "redpill",
        [
          {
            type: "purchaseAugmentation",
            faction: DAEDALUS,
            name: RED_PILL,
            price: step.price,
            reason: step.reason,
          },
        ],
        `buy ${RED_PILL}`,
        step.reason,
        [],
        false,
        RED_PILL,
      );
  }
}

function currentBitnodeNode(obs: Observation): number {
  return obs.bitnode?.node ?? 1;
}

function worldDaemonDecision(view: View): Decision {
  const node = currentBitnodeNode(view.obs);
  const state = evaluateWorldDaemon(view.obs, isBitnodeComplete(view.ledger, String(node)));
  switch (state.kind) {
    case "complete":
      return idle(
        view,
        "worlddaemon",
        `BN${node} complete`,
        `ledger records BitNode ${node} as complete`,
      );
    case "locate":
      return farmingDecision(view, "worlddaemon", `locate ${WORLD_DAEMON} via scan path`);
    case "climb":
      return farmingDecision(
        view,
        "worlddaemon",
        `reach hacking ${state.required} to hack ${WORLD_DAEMON}`,
      );
    case "root": {
      const reason = `${WORLD_DAEMON} is reachable; root it before the final hack`;
      return decision(
        view,
        "worlddaemon",
        [{ type: "rootServer", target: state.server.hostname, reason }],
        `root ${WORLD_DAEMON}`,
        reason,
        [],
        false,
        state.server.hostname,
      );
    }
    case "hack": {
      const reason = `${WORLD_DAEMON} is rooted and hacking level ${view.obs.player.hackingLevel} meets ${state.required}`;
      return decision(
        view,
        "worlddaemon",
        [{ type: "hackWorldDaemon", target: state.server.hostname, reason }],
        `destroy ${WORLD_DAEMON}`,
        reason,
        [],
        false,
        state.server.hostname,
      );
    }
  }
}

/**
 * Pure phase decision. Same observation, config and ledger always produce the
 * same decision. This function has no access to `NS` and must not import it.
 */
function decidePhase(observation: Observation, config: Config, ledger: Ledger): Decision {
  const phase = routePhase(observation, config, ledger);
  // `savingFor` is computed here only (spec § 14.1): the route attaches the
  // plan's unaffordable/Red Pill target, and any purchase action this tick wins.
  const savingFor = purchasedThisTick(phase) ?? phase.savingFor ?? null;
  return Object.freeze({ ...phase, savingFor });
}

function routePhase(observation: Observation, config: Config, ledger: Ledger): Decision {
  const view: View = {
    config,
    obs: observation,
    ledger,
    thresholds: thresholdsFrom(observation, config),
    installed: new Set([
      ...observation.installedAugmentations,
      ...ledger.augmentations
        .filter((augmentation) => augmentation.installedAt !== null)
        .map((augmentation) => augmentation.name),
    ]),
    owned: new Set([
      ...observation.ownedAugmentations,
      ...ledger.augmentations.map((augmentation) => augmentation.name),
    ]),
  };

  const bitnode = currentBitnodeNode(observation);
  if (isBitnodeComplete(ledger, String(bitnode))) {
    return idle(
      view,
      "worlddaemon",
      `BN${bitnode} complete`,
      `ledger records BitNode ${bitnode} as complete`,
    );
  }

  if (!observation.singularityAvailable) {
    // A real BN1 save has no Source-File 4. The suite keeps earning through the
    // hacking economy, but cannot join factions, buy/install augmentations or
    // destroy the BitNode, so it must say that instead of advancing a phase.
    const farming = farmingDecision(
      view,
      "money",
      "grow money and hacking until Source-File 4 unlocks the singularity API",
    );
    const warning =
      "singularity locked: no Source-File 4; cannot join factions, buy or install augmentations, or destroy w0r1d_d43m0n; parking in the money phase";
    const warnings = farming.warnings.includes(warning)
      ? farming.warnings
      : [...farming.warnings, warning];
    return Object.freeze({
      ...farming,
      phase: "money",
      reason: warning,
      warnings,
      parked: true,
    });
  }

  if (redPillInstalled(observation, ledger)) {
    return worldDaemonDecision(view);
  }

  const daedalus = observation.factions.find((faction) => faction.name === DAEDALUS);
  if (daedalus !== undefined) {
    return redPillDecision(view, daedalus);
  }

  return progressionDecision(view);
}

/**
 * Optional, non-game inputs to the pure decision. Every option is an explicit
 * caller input, so the same observation/config/ledger/options still produce the
 * same decision.
 */
export interface DecideOptions {
  /**
   * Whether the stock module may produce an action set this tick. The
   * orchestrator sets this false between stock updates so `actEveryStockUpdates`
   * is honoured; observations may still be read for the status feed. Defaults to
   * true for direct callers/tests.
   */
  readonly stocksActionDue?: boolean;
  /**
   * Game seconds until the next evaluation (the loop delay), so Hacknet's
   * overflow guard leaves one interval of hash production free. Defaults to 0.
   */
  readonly secondsUntilNextEvaluation?: number;
}

/**
 * Attach the always-on stock module to a phase decision.
 *
 * The phase machine is untouched: stocks never decide a phase, never block one,
 * and are omitted entirely when the module is disabled (so a disabled run makes
 * zero stock calls). Both `nextAccessPurchase` and `decideStocks` are pure, so
 * the whole decision remains a function of observation + config + ledger.
 */
function withStocks(
  observation: Observation,
  config: Config,
  ledger: Ledger,
  decision: Decision,
  options: DecideOptions,
): Decision {
  const stockObservation = observation.stocks;
  if (!config.stocks.enabled || stockObservation === undefined) {
    return decision;
  }
  // Not a stock update: no access plan and no action set, so the executor
  // cannot place a second set inside one market update. The observation itself
  // stays available for the status feed.
  if (options.stocksActionDue === false) {
    return decision;
  }
  const stocks = stocksLedgerOrEmpty(ledger.stocks);
  try {
    const stockDecision = decideStocks(stockObservation, config, stocks, {
      ...(isBitnodeComplete(ledger, String(currentBitnodeNode(observation)))
        ? { bitnodeComplete: true }
        : {}),
    });
    const access = nextAccessPurchase(stockObservation, config, stocks);
    return Object.freeze({ ...decision, stocks: stockDecision, access });
  } catch (error) {
    // A thrown evaluation must not wedge the tick (spec § 3.2). Synthesize the
    // same decision shape a normal "nothing to do" evaluation produces, with the
    // failure text as the reason the loop logs and persists. No access plan is
    // emitted on a failed evaluation: buying a tier against unknown state would
    // be an irreversible action taken blind.
    const message = error instanceof Error ? error.message : String(error);
    const failed: StockDecision = Object.freeze({
      actions: Object.freeze([]),
      halt: "none",
      reason: `evaluation failed: ${message}`,
      tuning: stocks.tuning,
    });
    return Object.freeze({ ...decision, stocks: failed, access: null });
  }
}

/**
 * Attach the always-on Hacknet module (spec § 4.1, § 14.10). It reads the phase
 * decision's `savingFor` (never recomputes it) and the observed money; a
 * disabled module or a missing observation leaves the decision untouched.
 */
function withHacknet(
  observation: Observation,
  config: Config,
  decision: Decision,
  options: DecideOptions,
): Decision {
  const hacknetObservation = observation.hacknet;
  if (!config.hacknet.enabled || hacknetObservation === undefined) {
    return decision;
  }
  try {
    const hacknet = decideHacknet(hacknetObservation, config, {
      money: observation.player.money,
      savingFor: decision.savingFor ?? null,
      secondsUntilNextEvaluation: options.secondsUntilNextEvaluation ?? 0,
      target: currentEconomyTarget(observation, config)?.hostname ?? null,
      bladeburnerActive: observation.player.bladeburnerActive === true,
    });
    return Object.freeze({ ...decision, hacknet });
  } catch (error) {
    // A thrown evaluation must not wedge the tick: zero actions, the failure as
    // the reason (mirrors `withStocks`).
    const message = error instanceof Error ? error.message : String(error);
    const stopReason = `hold: hacknet evaluation failed: ${message}`;
    const failed: HacknetDecision = Object.freeze({
      actions: Object.freeze([]),
      hashSpends: Object.freeze([]),
      reason: stopReason,
      stopReason,
    });
    return Object.freeze({ ...decision, hacknet: failed });
  }
}

/**
 * Pure decision step. Same observation, config and ledger always produce the
 * same decision. This function has no access to `NS` and must not import it.
 */
export function decide(
  observation: Observation,
  config: Config,
  ledger: Ledger,
  options: DecideOptions = {},
): Decision {
  return withHacknet(
    observation,
    config,
    withStocks(observation, config, ledger, decidePhase(observation, config, ledger), options),
    options,
  );
}
