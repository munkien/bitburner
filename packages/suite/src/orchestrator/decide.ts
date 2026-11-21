import type { Config } from "bitburner4-config-schema";
import { planRooting, portBudget } from "../economy/rooting";
import { effectiveReserve, evaluateSpend } from "./budget";
import { currentCyclePurchases, isBitnodeComplete, isInstalled } from "./ledger";
import type {
  Action,
  AugmentationObservation,
  Decision,
  FactionObservation,
  Observation,
  Phase,
  ServerObservation,
} from "./types";
import type { Ledger } from "./types";

const RED_PILL = "The Red Pill";
const DAEDALUS = "Daedalus";
const WORLD_DAEMON = "w0r1d_d43m0n";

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

function pendingAugmentations(view: View): string[] {
  const pending = new Set<string>();
  for (const aug of view.obs.ownedAugmentations) {
    if (!view.installed.has(aug)) {
      pending.add(aug);
    }
  }
  for (const aug of view.ledger.augmentations) {
    if (aug.installedAt === null) {
      pending.add(aug.name);
    }
  }
  return [...pending].sort((a, b) => a.localeCompare(b));
}

function cycleCount(view: View): number {
  const names = new Set(currentCyclePurchases(view.ledger).map((aug) => aug.name));
  for (const name of pendingAugmentations(view)) {
    names.add(name);
  }
  return names.size;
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

function factionFor(
  augmentation: AugmentationObservation,
  factions: readonly FactionObservation[],
): FactionObservation | undefined {
  const offered = factions.filter((faction) => augmentation.factions.includes(faction.name));
  if (offered.length === 0) {
    return undefined;
  }
  return [...offered].sort((a, b) => b.rep - a.rep || a.name.localeCompare(b.name))[0];
}

function moneyRatio(server: ServerObservation): number {
  return server.moneyMax > 0 ? server.moneyAvailable / server.moneyMax : 0;
}

function securityExcess(server: ServerObservation): number {
  return server.minDifficulty > 0
    ? (server.hackDifficulty - server.minDifficulty) / server.minDifficulty
    : 0;
}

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
  const rooted = obs.servers.filter(
    (server) =>
      server.hasAdminRights &&
      server.moneyMax > 0 &&
      obs.player.hackingLevel >= server.requiredHackingSkill,
  );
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
      [{ type: "rootServer", target: server.hostname, reason }],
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

function pickRepFaction(view: View): { faction: FactionObservation; target: number } | undefined {
  const { config, obs } = view;
  const invited = new Map(obs.factions.map((faction) => [faction.name, faction]));
  for (const name of config.factions.priority) {
    const faction = invited.get(name);
    if (faction === undefined) {
      continue;
    }
    const target = config.factions.repTargets[name] ?? 0;
    if (faction.rep < target) {
      return { faction, target };
    }
  }
  const leftover = obs.factions
    .filter((faction) => faction.rep < (config.factions.repTargets[faction.name] ?? 0))
    .sort((a, b) => a.name.localeCompare(b.name))[0];
  if (leftover !== undefined) {
    return { faction: leftover, target: config.factions.repTargets[leftover.name] ?? 0 };
  }
  return undefined;
}

/** Money, rep and augmentation routing for the pre-Daedalus part of the run. */
function progressionDecision(view: View): Decision {
  const { config, obs } = view;
  const pending = pendingAugmentations(view);
  const purchased = cycleCount(view);
  const cap = config.spending.augmentations.cap;

  if (pending.length > 0 && purchased >= cap) {
    return installDecision(view, "augments", pending);
  }

  for (const name of config.augmentations.priority) {
    if (name === RED_PILL || view.owned.has(name)) {
      continue;
    }
    const augmentation = obs.augmentations.find((candidate) => candidate.name === name);
    if (augmentation === undefined) {
      continue;
    }
    if (!augmentation.prerequisites.every((prerequisite) => view.owned.has(prerequisite))) {
      continue;
    }
    const faction = factionFor(augmentation, obs.factions);
    if (faction === undefined) {
      continue;
    }
    if (faction.rep < augmentation.repRequirement) {
      return repDecision(
        view,
        faction,
        augmentation.repRequirement,
        `${name} needs ${augmentation.repRequirement} rep with ${faction.name}; current ${faction.rep}`,
      );
    }
    const spend = evaluateSpend({
      label: name,
      balance: obs.player.money,
      cost: augmentation.price,
      reserve: effectiveReserve(config),
    });
    if (spend.allowed) {
      return decision(
        view,
        "augments",
        [
          {
            type: "purchaseAugmentation",
            faction: faction.name,
            name,
            price: augmentation.price,
            reason: spend.reason,
          },
        ],
        `buy ${name}`,
        spend.reason,
        [],
        false,
        name,
      );
    }
    return farmingDecision(view, "money", `afford ${name} at ${augmentation.price}`);
  }

  if (pending.length > 0) {
    return installDecision(view, "augments", pending);
  }

  const rep = pickRepFaction(view);
  if (rep !== undefined) {
    return repDecision(
      view,
      rep.faction,
      rep.target,
      `${rep.faction.name} is the highest-priority invited faction below its rep target ${rep.target}`,
    );
  }

  return farmingDecision(view, "money", "grow money and hacking until the next gate opens");
}

function redPillDecision(view: View, daedalus: FactionObservation): Decision {
  const { obs } = view;
  if (obs.installedAugmentations.includes(RED_PILL) || isInstalled(view.ledger, RED_PILL)) {
    return worldDaemonDecision(view);
  }
  const redPill = obs.augmentations.find((augmentation) => augmentation.name === RED_PILL);
  if (redPill === undefined) {
    return idle(
      view,
      "redpill",
      "await a Red Pill offer from Daedalus",
      "Daedalus is invited but the game reports no Red Pill offer; refusing to guess",
      ["redpill: Daedalus has no observed Red Pill augmentation"],
      true,
    );
  }
  if (view.owned.has(RED_PILL)) {
    const pending = pendingAugmentations(view);
    return installDecision(view, "redpill", pending.length > 0 ? pending : [RED_PILL]);
  }
  if (daedalus.rep < redPill.repRequirement) {
    return repDecision(
      view,
      daedalus,
      redPill.repRequirement,
      `The Red Pill needs ${redPill.repRequirement} rep with Daedalus; current ${daedalus.rep}`,
      "redpill",
    );
  }
  const spend = evaluateSpend({
    label: RED_PILL,
    balance: obs.player.money,
    cost: redPill.price,
    reserve: effectiveReserve(view.config),
  });
  if (!spend.allowed) {
    return farmingDecision(view, "redpill", `afford The Red Pill at ${redPill.price}`);
  }
  return decision(
    view,
    "redpill",
    [
      {
        type: "purchaseAugmentation",
        faction: DAEDALUS,
        name: RED_PILL,
        price: redPill.price,
        reason: spend.reason,
      },
    ],
    "buy The Red Pill",
    spend.reason,
    [],
    false,
    RED_PILL,
  );
}

function worldDaemonDecision(view: View): Decision {
  const { obs } = view;
  if (isBitnodeComplete(view.ledger)) {
    return idle(view, "worlddaemon", "BN1 complete", "ledger records BitNode 1 as complete");
  }
  const daemon = obs.servers.find((server) => server.hostname === WORLD_DAEMON);
  if (daemon === undefined) {
    return farmingDecision(view, "worlddaemon", `locate ${WORLD_DAEMON} via scan path`);
  }
  if (obs.player.hackingLevel < daemon.requiredHackingSkill) {
    return farmingDecision(
      view,
      "worlddaemon",
      `reach hacking ${daemon.requiredHackingSkill} to hack ${WORLD_DAEMON}`,
    );
  }
  if (!daemon.hasAdminRights) {
    const reason = `${WORLD_DAEMON} is reachable; root it before the final hack`;
    return decision(
      view,
      "worlddaemon",
      [{ type: "rootServer", target: daemon.hostname, reason }],
      `root ${WORLD_DAEMON}`,
      reason,
      [],
      false,
      daemon.hostname,
    );
  }
  const reason = `${WORLD_DAEMON} is rooted and hacking level ${obs.player.hackingLevel} meets ${daemon.requiredHackingSkill}`;
  return decision(
    view,
    "worlddaemon",
    [{ type: "hackWorldDaemon", target: daemon.hostname, reason }],
    `destroy ${WORLD_DAEMON}`,
    reason,
    [],
    false,
    daemon.hostname,
  );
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

  const redPillInstalled =
    observation.installedAugmentations.includes(RED_PILL) || isInstalled(ledger, RED_PILL);
  if (redPillInstalled) {
    return worldDaemonDecision(view);
  }

  const daedalus = observation.factions.find((faction) => faction.name === DAEDALUS);
  if (daedalus !== undefined) {
    return redPillDecision(view, daedalus);
  }

  return progressionDecision(view);
}
