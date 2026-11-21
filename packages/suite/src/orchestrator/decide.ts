import type { Config } from "../config/types.ts";
import { planRooting, portBudget } from "../economy/rooting.ts";
import { isTargetEligible } from "../economy/scoring.ts";
import { planProgression } from "../progression/planner.ts";
import { effectiveReserve } from "./budget.ts";
import { isBitnodeComplete } from "./ledger.ts";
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

function thresholdsFrom(config: Config): Thresholds {
  return {
    reserve: config.spending.reserve,
    keepReserve: config.augmentations.keepReserve,
    augmentationCap: config.spending.augmentations.cap,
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

function moneyRatio(server: ServerObservation): number {
  return server.moneyMax > 0 ? server.moneyAvailable / server.moneyMax : 0;
}

function securityExcess(server: ServerObservation): number {
  return server.minDifficulty > 0
    ? (server.hackDifficulty - server.minDifficulty) / server.minDifficulty
    : 0;
}

/** C3 line for the capacity step; the caps and reserve are applied by the budget function. */
const capacityReason =
  "buy home RAM or a cloud server when spending.homeRam.cap, spending.cloudServers.cap and the reserve allow";

function targetScore(server: ServerObservation, config: Config): number {
  const weights = config.targeting.scoreWeights;
  return (
    weights.money * moneyRatio(server) +
    weights.money * Math.log10(1 + server.moneyMax) -
    weights.security * securityExcess(server)
  );
}

/**
 * Pick the observation-derived money action. Used by the money phase and by
 * the world-daemon re-climb; it never reads anything but the observation.
 */
function farmingDecision(view: View, phase: Phase, nextGoal: string): Decision {
  const { obs, config } = view;
  // One authority for target eligibility: home and purchased servers are never
  // farmable, and the game throws if a batch targets home.
  const rooted = obs.servers.filter((server) => isTargetEligible(server, obs.player.hackingLevel));
  if (rooted.length > 0) {
    const preferred = rooted.filter(
      (server) => moneyRatio(server) >= config.targeting.minMoneyRatio,
    );
    const pool = preferred.length > 0 ? preferred : rooted;
    const safe = pool.filter(
      (server) => securityExcess(server) <= config.targeting.maxSecurityRatio,
    );
    const candidates = safe.length > 0 ? safe : pool;
    const target = [...candidates].sort(
      (a, b) =>
        targetScore(b, config) - targetScore(a, config) || a.hostname.localeCompare(b.hostname),
    )[0];
    if (target !== undefined) {
      return decision(
        view,
        phase,
        [
          {
            type: "runBatches",
            target: target.hostname,
            reason: `target ${target.hostname} scored highest under targeting weights`,
          },
          { type: "upgradeCapacity", reason: capacityReason },
        ],
        nextGoal,
        `score ${target.hostname} with money weight ${config.targeting.scoreWeights.money} and security weight ${config.targeting.scoreWeights.security}`,
        [],
        false,
        target.hostname,
      );
    }
  }

  // Rooting is reachable whenever the target is rootable now *or* becomes
  // rootable by buying missing darkweb programs inside the reserve-derived
  // budget. Requiring the openers to be owned already would deadlock the run.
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

function repDecision(
  view: View,
  faction: FactionObservation,
  targetRep: number,
  reason: string,
  phase: Phase = "rep",
): Decision {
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

/** Money, rep and augmentation routing for the pre-Daedalus part of the run. */
function progressionDecision(view: View): Decision {
  const plan = planProgression(view.obs, view.config, view.ledger);
  const intent = plan.intent;

  switch (intent.kind) {
    case "install":
      return installDecision(view, plan.phase, intent.names);
    case "purchase":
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
    case "work": {
      const faction = view.obs.factions.find((candidate) => candidate.name === intent.faction);
      if (faction === undefined) {
        const reason = `faction ${intent.faction} was planned but is absent from the observation`;
        return idle(view, plan.phase, plan.nextGoal, reason, [reason], true);
      }
      return repDecision(view, faction, intent.targetRep, intent.reason, plan.phase);
    }
    case "farm": {
      const farming = farmingDecision(view, plan.phase, plan.nextGoal);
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
    case "work":
      return repDecision(view, step.faction, step.targetRep, step.reason, "redpill");
    case "farm":
      return farmingDecision(view, "redpill", `afford ${RED_PILL} at ${step.price}`);
    case "purchase":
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

function worldDaemonDecision(view: View): Decision {
  const state = evaluateWorldDaemon(view.obs, isBitnodeComplete(view.ledger));
  switch (state.kind) {
    case "complete":
      return idle(view, "worlddaemon", "BN1 complete", "ledger records BitNode 1 as complete");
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
 * Pure decision step. Same observation, config and ledger always produce the
 * same decision. This function has no access to `NS` and must not import it.
 */
export function decide(observation: Observation, config: Config, ledger: Ledger): Decision {
  const view: View = {
    config,
    obs: observation,
    ledger,
    thresholds: thresholdsFrom(config),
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

  if (isBitnodeComplete(ledger)) {
    return idle(view, "worlddaemon", "BN1 complete", "ledger records BitNode 1 as complete");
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
