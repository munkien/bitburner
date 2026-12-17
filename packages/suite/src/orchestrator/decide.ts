import type { Config } from "../config/types.ts";
import { HOMICIDE_CRIME } from "../crime/signal.ts";
import { planRooting, portBudget } from "../economy/rooting.ts";
import { isTargetEligible, securityExcess } from "../economy/scoring.ts";
import { capReached, evaluateNextAugmentation } from "../progression/augmentations.ts";
import { planProgression } from "../progression/planner.ts";
import { effectiveMinInstallCount, resolveReputationPolicy } from "../progression/policy.ts";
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
function exclusiveBladeburnerDeferral(
  view: View,
  phase: Phase,
  faction: string,
): Decision | undefined {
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
 * Keep the player on Homicide while the post-reset kill target is unmet.
 *
 * The crime action is appended to the normal economic/module actions so
 * batching, rooting and capacity upgrades continue. Actions that would cancel
 * or reset the player's work before the target is met (`workForFaction`,
 * `installAugmentations`, `hackWorldDaemon`) are withheld: prestige and BitNode
 * resets clear `numPeopleKilled`, so the target must be reached before any
 * reset-ending action. Once the target is met or the objective is disabled, an
 * active Homicide is stopped explicitly when the normal decision would leave
 * it running.
 */
function applyHomicideRequirement(
  observation: Observation,
  config: Config,
  decision: Decision,
): Decision {
  if (!observation.singularityAvailable) {
    return decision;
  }
  const kills = observation.player.numPeopleKilled;
  const knownKills = typeof kills === "number" && Number.isFinite(kills);
  const work = observation.player.currentWork;
  const activeHomicide =
    work?.type === "CRIME" && work.crimeType === HOMICIDE_CRIME;
  const required =
    config.crime.enabled &&
    knownKills &&
    kills < config.crime.targetKills;
  if (required) {
    const target = config.crime.targetKills;
    const remaining = target - kills;
    const crimeReason = `commit ${HOMICIDE_CRIME} until ${target} kills (current ${kills}, ${remaining} remaining): crime.targetKills=${target}`;
    const kept = decision.actions.filter(
      (action) =>
        action.type !== "workForFaction" &&
        action.type !== "installAugmentations" &&
        action.type !== "hackWorldDaemon",
    );
    const actions: Action[] = [
      ...kept,
      { type: "commitCrime", crime: HOMICIDE_CRIME, reason: crimeReason },
    ];
    const nextGoal = `commit ${remaining} more ${HOMICIDE_CRIME} crime(s) to reach ${target} kills`;
    return Object.freeze({
      ...decision,
      actions: Object.freeze(actions),
      nextGoal,
      reason: `${decision.reason}; ${crimeReason}`,
    });
  }
  const targetMet = knownKills && kills >= config.crime.targetKills;
  if (activeHomicide && (!config.crime.enabled || targetMet)) {
    const alreadyEnded = decision.actions.some(
      (action) =>
        action.type === "workForFaction" ||
        action.type === "installAugmentations" ||
        action.type === "hackWorldDaemon" ||
        action.type === "stopAction",
    );
    if (!alreadyEnded) {
      const reason = !config.crime.enabled
        ? "crime.enabled is false; stopping active Homicide"
        : `Homicide target ${config.crime.targetKills} reached; stopping crime`;
      return Object.freeze({
        ...decision,
        actions: Object.freeze([
          ...decision.actions,
          { type: "stopAction", reason } as const,
        ]),
        reason: `${decision.reason}; ${reason}`,
      });
    }
  }
  return decision;
}

/**
 * Append cloud-server upkeep to a decision so purchases are evaluated in every
 * phase, not only when farming. The cloud-server cap is the limit on the number
 * of servers, so a rep or augmentation phase must not stop buying while the
 * count is below that cap and the budget allows it. Money-phase decisions
 * already carry `upgradeCapacity` (home RAM plus cloud). Reset ticks (install,
 * world-daemon destruction) and idle/parked decisions are left alone.
 */
function withCloudPurchase(decision: Decision): Decision {
  if (
    decision.actions.some(
      (action) => action.type === "upgradeCapacity" || action.type === "purchaseCloudServer",
    )
  ) {
    return decision;
  }
  if (
    decision.actions.some(
      (action) => action.type === "installAugmentations" || action.type === "hackWorldDaemon",
    )
  ) {
    return decision;
  }
  if (decision.parked || decision.actions.length === 0) {
    return decision;
  }
  if (decision.actions.every((action) => action.type === "idle")) {
    return decision;
  }
  const cloudAction: Action = { type: "purchaseCloudServer", reason: capacityReason };
  return Object.freeze({
    ...decision,
    actions: Object.freeze([...decision.actions, cloudAction]),
  });
}

/**
 * Pure phase decision. Same observation, config and ledger always produce the
 * same decision. This function has no access to `NS` and must not import it.
 */
function decidePhase(observation: Observation, config: Config, ledger: Ledger): Decision {
  const base = routePhase(observation, config, ledger);
  const bitnode = currentBitnodeNode(observation);
  const withCrime = isBitnodeComplete(ledger, String(bitnode))
    ? base
    : applyHomicideRequirement(observation, config, base);
  const phase = withCloudPurchase(withCrime);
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
    // A real fresh BN1 save has no Source-File 4. The economy-only path still
    // enters the world-daemon decision chain (locate/climb/root/hack) instead
    // of parking in the money phase forever. Singularity actions remain locked,
    // so at the final hack state the suite stops with an explicit manual
    // terminal instruction and never claims a completion the game refused.
    const daemonDecision = worldDaemonDecision(view);
    const lockWarning =
      "singularity locked: no Source-File 4; economy-only path; faction work, augmentations, TOR/programs and the final world-daemon destruction require manual play";
    if (daemonDecision.actions.some((action) => action.type === "hackWorldDaemon")) {
      const manualWarning =
        "w0r1d_d43m0n is rooted and hacking level meets the floor; singularity is locked, so use scan from home and connect hop by hop to w0r1d_d43m0n, then run hack or backdoor in the terminal";
      return idle(
        view,
        "worlddaemon",
        `manual action: use scan to find a path from home to ${WORLD_DAEMON}, connect hop by hop, then run hack or backdoor`,
        `${lockWarning}; ${manualWarning}`,
        [lockWarning, manualWarning],
        true,
      );
    }
    const daemonState = evaluateWorldDaemon(
      observation,
      isBitnodeComplete(ledger, String(bitnode)),
    );
    const extra: string[] = [];
    if (daemonState.kind === "locate") {
      extra.push(
        "w0r1d_d43m0n is not discoverable until The Red Pill is installed; install it manually in the game UI (prestige kills scripts and clears TOR/programs; rerun main.ts afterwards)",
      );
    }
    const warnings = [...new Set([...daemonDecision.warnings, lockWarning, ...extra])];
    return Object.freeze({
      ...daemonDecision,
      reason: `${daemonDecision.reason}; ${lockWarning}`,
      warnings,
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
 * Pure decision step. Same observation, config and ledger always produce the
 * same decision. This function has no access to `NS` and must not import it.
 */
export function decide(observation: Observation, config: Config, ledger: Ledger): Decision {
  return decidePhase(observation, config, ledger);
}
