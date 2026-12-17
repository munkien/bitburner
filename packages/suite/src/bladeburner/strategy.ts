/**
 * Pure Bladeburner strategy: city selection, HP/chaos/stamina hysteresis
 * recovery rules, skill upgrades, then rank available Contracts / Operations /
 * Black Operations by their observed estimated success chance and configured
 * minimum, with HP safety filtering, optional autolevel and team sizing.
 */
import type { Config } from "../config/types.ts";
import { actionDef, maxActionHpLoss } from "./rules.ts";
import type {
  BladeburnerAction,
  BladeburnerActionObservation,
  BladeburnerCityObservation,
  BladeburnerDecision,
  BladeburnerObservation,
  BladeburnerObservationAvailable,
} from "./types.ts";

const TYPE_TIE_ORDER = ["Black Operations", "Operations", "Contracts"] as const;
const HP_RECOVERY_ACTION = "Hyperbolic Regeneration Chamber";
const CHAOS_RECOVERY_ACTION = "Diplomacy";

export interface BladeburnerHpSafety {
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly hpSafetyPercent: number;
}

function actionHpLoss(action: BladeburnerActionObservation): number {
  if (action.type === "General") {
    return 0;
  }
  const def = actionDef(action.type, action.name);
  return def === null ? 0 : maxActionHpLoss(action.type, def, action.level);
}

/**
 * An action is HP-safe when even the worst-case failure damage leaves HP above
 * zero and at least `hpSafetyPercent` of max HP. Lethal actions are excluded.
 */
export function isActionHpSafe(
  action: BladeburnerActionObservation,
  safety: BladeburnerHpSafety,
): boolean {
  const maxLoss = actionHpLoss(action);
  if (!(maxLoss > 0)) {
    return true;
  }
  const remaining = safety.hpCurrent - maxLoss;
  const floor = (safety.hpMax * safety.hpSafetyPercent) / 100;
  return remaining > 0 && remaining >= floor;
}

export function rankCandidates(
  actions: readonly BladeburnerActionObservation[],
  config: Config["bladeburner"],
  safety?: BladeburnerHpSafety,
): BladeburnerActionObservation[] {
  return actions
    .filter((action) => {
      if (!(action.countRemaining > 0)) return false;
      if (action.type === "Contracts" && !config.allowContracts) return false;
      if (action.type === "Operations" && !config.allowOperations) return false;
      if (action.type === "Black Operations" && !config.allowBlackOps) return false;
      if (!Number.isFinite(action.successAvg)) return false;
      if (action.successAvg < config.minSuccessChance) return false;
      if (safety !== undefined && !isActionHpSafe(action, safety)) return false;
      return true;
    })
    .sort(
      (a, b) =>
        b.successAvg - a.successAvg ||
        a.timeMs - b.timeMs ||
        TYPE_TIE_ORDER.indexOf(a.type as (typeof TYPE_TIE_ORDER)[number]) -
          TYPE_TIE_ORDER.indexOf(b.type as (typeof TYPE_TIE_ORDER)[number]) ||
        a.name.localeCompare(b.name),
    );
}

function cityEligible(
  city: BladeburnerCityObservation,
  config: Config["bladeburner"],
): boolean {
  return (
    city.populationEstimate >= config.minCityPopulation &&
    city.chaos <= config.maxCityChaos &&
    city.communities >= config.minCityCommunities
  );
}

function compareCity(
  a: BladeburnerCityObservation,
  b: BladeburnerCityObservation,
  policy: Config["bladeburner"]["cityPolicy"],
  currentCity: string,
): number {
  if (policy === "highestPopulation") {
    const pop = b.populationEstimate - a.populationEstimate;
    if (pop !== 0) return pop;
    const chaos = a.chaos - b.chaos;
    if (chaos !== 0) return chaos;
  } else if (policy === "lowestChaos") {
    const chaos = a.chaos - b.chaos;
    if (chaos !== 0) return chaos;
    const pop = b.populationEstimate - a.populationEstimate;
    if (pop !== 0) return pop;
  }
  if (a.name === currentCity && b.name !== currentCity) return -1;
  if (b.name === currentCity && a.name !== currentCity) return 1;
  return a.name.localeCompare(b.name);
}

export interface BladeburnerCityChoice {
  readonly city: BladeburnerCityObservation;
  readonly reason: string;
}

/**
 * Pick the city target from configured thresholds and policy. With `stay`, the
 * current city is kept while eligible; otherwise the best eligible city by the
 * configured policy (highest estimated population or lowest chaos) is chosen.
 */
export function chooseBladeburnerCity(
  obs: BladeburnerObservationAvailable,
  config: Config["bladeburner"],
): BladeburnerCityChoice | undefined {
  const cities = obs.cities ?? [];
  if (cities.length === 0) {
    return undefined;
  }
  const current = cities.find((city) => city.name === obs.city);
  if (config.cityPolicy === "stay" && current !== undefined && cityEligible(current, config)) {
    return { city: current, reason: `stay in ${obs.city}: eligible` };
  }
  const eligible = cities.filter((city) => cityEligible(city, config));
  if (eligible.length === 0) {
    return undefined;
  }
  const target = [...eligible].sort((a, b) =>
    compareCity(a, b, config.cityPolicy === "stay" ? "highestPopulation" : config.cityPolicy, obs.city),
  )[0]!;
  const currentReason =
    current === undefined
      ? "current city not observed"
      : !cityEligible(current, config)
        ? `${current.name} outside thresholds (pop=${current.populationEstimate}, comms=${current.communities}, chaos=${current.chaos})`
        : `policy ${config.cityPolicy} prefers ${target.name} (pop=${target.populationEstimate}, comms=${target.communities}, chaos=${target.chaos})`;
  return { city: target, reason: `city switch ${obs.city}->${target.name}: ${currentReason}` };
}

export interface BladeburnerDecisionOptions {
  /**
   * When set, the player must stay on the Homicide crime: starting any
   * Bladeburner action would cancel regular work without The Blade's
   * Simulacrum, so all Bladeburner actions are deferred.
   */
  readonly deferForCrime?: string;
}

export function decideBladeburner(
  obs: BladeburnerObservation,
  config: Config["bladeburner"],
  options: BladeburnerDecisionOptions = {},
): BladeburnerDecision {
  if (obs.kind === "failed") {
    return { actions: [], reason: obs.reason, nextGoal: "wait for Bladeburner state" };
  }
  if (obs.kind === "no-division") {
    if (!config.autoJoin) {
      return {
        actions: [],
        reason: "not in Bladeburner division; autoJoin is false",
        nextGoal: "join Bladeburner division manually",
      };
    }
    if (!obs.hasAccess) {
      return {
        actions: [],
        reason: `not in Bladeburner division; no access (BitNode ${obs.bitNode}, requires Source-File 6/7 or BitNode 6/7)`,
        nextGoal: "wait for Source-File 6/7 or BitNode 6/7",
      };
    }
    return {
      actions: [{ type: "joinDivision", reason: "autoJoin enabled; joining Bladeburner division" }],
      reason: "not in Bladeburner division; joining",
      nextGoal: "join Bladeburner division",
    };
  }
  if (options.deferForCrime !== undefined) {
    return {
      actions: [],
      reason: options.deferForCrime,
      nextGoal: "finish Homicide crime before Bladeburner",
    };
  }

  const actions: BladeburnerAction[] = [];
  if (config.upgradeSkills && obs.skillPoints > 0) {
    for (const skill of config.skillPriority) {
      const state = obs.skills[skill];
      if (
        state === undefined ||
        !Number.isFinite(state.upgradeCost) ||
        state.upgradeCost > obs.skillPoints
      ) {
        continue;
      }
      actions.push({
        type: "upgradeSkill",
        skill,
        count: 1,
        reason: `upgrade ${skill} level ${state.level}->${state.level + 1} cost=${state.upgradeCost} SP available=${obs.skillPoints}`,
      });
      break;
    }
  }

  const current = obs.currentAction;
  const currentIsHpRecovery =
    current !== null && current.type === "General" && current.name === HP_RECOVERY_ACTION;
  const hpBelowLow = obs.hpPercent < config.hpLowPercent;
  const recoveringHp =
    hpBelowLow || (currentIsHpRecovery && obs.hpPercent < config.hpHighPercent);
  if (recoveringHp) {
    if (!currentIsHpRecovery) {
      actions.push({
        type: "startAction",
        actionType: "General",
        name: HP_RECOVERY_ACTION,
        reason: `hp ${obs.hpPercent.toFixed(1)}% < low ${config.hpLowPercent}% (resume at ${config.hpHighPercent}%): recovery ${HP_RECOVERY_ACTION}`,
      });
    }
    return {
      actions,
      reason: `hp recovery: hp ${obs.hpPercent.toFixed(1)}% (low ${config.hpLowPercent}%, high ${config.hpHighPercent}%), action ${HP_RECOVERY_ACTION}`,
      nextGoal: `recover hp to ${config.hpHighPercent}%`,
    };
  }

  const ranked = rankCandidates(obs.actions, config);
  const safety: BladeburnerHpSafety = {
    hpCurrent: obs.hpCurrent,
    hpMax: obs.hpMax,
    hpSafetyPercent: config.hpSafetyPercent,
  };
  const safeRanked = rankCandidates(obs.actions, config, safety);
  const safeAtMax = rankCandidates(obs.actions, config, {
    ...safety,
    hpCurrent: obs.hpMax,
  });
  if (
    ranked.length > 0 &&
    safeRanked.length === 0 &&
    safeAtMax.length > 0 &&
    obs.hpCurrent < obs.hpMax
  ) {
    if (!currentIsHpRecovery) {
      actions.push({
        type: "startAction",
        actionType: "General",
        name: HP_RECOVERY_ACTION,
        reason: `hp guard blocked all ranked actions at hp ${obs.hpCurrent}/${obs.hpMax} (safety margin ${config.hpSafetyPercent}%): recovery ${HP_RECOVERY_ACTION}`,
      });
    }
    return {
      actions,
      reason: `hp guard: no ranked action leaves HP above safety margin ${config.hpSafetyPercent}% while hp is ${obs.hpPercent.toFixed(1)}%; recovery ${HP_RECOVERY_ACTION}`,
      nextGoal: `recover hp until a ranked action is safe (max ${obs.hpMax})`,
    };
  }

  const cityChoice = chooseBladeburnerCity(obs, config);
  if (cityChoice !== undefined && cityChoice.city.name !== obs.city) {
    actions.push({
      type: "switchCity",
      city: cityChoice.city.name,
      reason: cityChoice.reason,
    });
    return {
      actions,
      reason: cityChoice.reason,
      nextGoal: `switch city to ${cityChoice.city.name}`,
    };
  }

  const recoveryName = config.recoveryAction;
  const currentIsRecovery =
    current !== null && current.type === "General" && current.name === recoveryName;
  const belowLow = obs.staminaPercent < config.staminaLowPercent;
  const recovering =
    belowLow || (currentIsRecovery && obs.staminaPercent < config.staminaHighPercent);

  if (recovering) {
    if (!currentIsRecovery) {
      actions.push({
        type: "startAction",
        actionType: "General",
        name: recoveryName,
        reason: `stamina ${obs.staminaPercent.toFixed(1)}% < low ${config.staminaLowPercent}% (resume at ${config.staminaHighPercent}%): recovery ${recoveryName}`,
      });
    }
    return {
      actions,
      reason: `recovery: stamina ${obs.staminaPercent.toFixed(1)}% (low ${config.staminaLowPercent}%, high ${config.staminaHighPercent}%), action ${recoveryName}`,
      nextGoal: `recover stamina to ${config.staminaHighPercent}%`,
    };
  }

  const currentCity = (obs.cities ?? []).find((city) => city.name === obs.city);
  const currentIsChaosRecovery =
    current !== null && current.type === "General" && current.name === CHAOS_RECOVERY_ACTION;
  const chaosAbove = currentCity !== undefined && currentCity.chaos > config.chaosReductionThreshold;
  const reducingChaos =
    chaosAbove ||
    (currentIsChaosRecovery &&
      currentCity !== undefined &&
      currentCity.chaos > config.chaosReductionTarget);
  if (reducingChaos && currentCity !== undefined) {
    if (!currentIsChaosRecovery) {
      actions.push({
        type: "startAction",
        actionType: "General",
        name: CHAOS_RECOVERY_ACTION,
        reason: `chaos ${currentCity.chaos.toFixed(1)} > threshold ${config.chaosReductionThreshold} (resume at ${config.chaosReductionTarget}): recovery ${CHAOS_RECOVERY_ACTION}`,
      });
    }
    return {
      actions,
      reason: `chaos recovery: chaos ${currentCity.chaos.toFixed(1)} (threshold ${config.chaosReductionThreshold}, target ${config.chaosReductionTarget}), action ${CHAOS_RECOVERY_ACTION}`,
      nextGoal: `reduce chaos to ${config.chaosReductionTarget}`,
    };
  }

  const best = safeRanked[0];
  if (best === undefined) {
    if (!currentIsRecovery) {
      actions.push({
        type: "startAction",
        actionType: "General",
        name: recoveryName,
        reason:
          ranked.length > 0
            ? `no HP-safe action at hp ${obs.hpCurrent}/${obs.hpMax} (safety margin ${config.hpSafetyPercent}%); using ${recoveryName}`
            : `no eligible action with avg success >= ${config.minSuccessChance}; using ${recoveryName}`,
      });
    }
    return {
      actions,
      reason:
        ranked.length > 0
          ? `no HP-safe Bladeburner action at hp ${obs.hpCurrent}/${obs.hpMax} (safety margin ${config.hpSafetyPercent}%); fallback ${recoveryName}`
          : `no eligible Bladeburner action (minSuccessChance ${config.minSuccessChance}); fallback ${recoveryName}`,
      nextGoal:
        ranked.length > 0
          ? "adjust hpSafetyPercent or recover HP when possible"
          : `unlock an action with success >= ${config.minSuccessChance}`,
    };
  }

  if (
    config.autoLevel &&
    (best.type === "Contracts" || best.type === "Operations") &&
    !best.autoLevel
  ) {
    actions.push({
      type: "setActionAutolevel",
      actionType: best.type,
      name: best.name,
      autoLevel: true,
      reason: `autoLevel enabled for ${best.name}`,
    });
  }
  if (best.teamRequired) {
    const desiredTeam = Math.min(config.operationTeamSize, obs.teamSize);
    if (best.teamSize !== desiredTeam) {
      actions.push({
        type: "setTeamSize",
        actionType: best.type,
        name: best.name,
        size: desiredTeam,
        reason: `team size ${best.teamSize}->${desiredTeam} (configured ${config.operationTeamSize}, available ${obs.teamSize})`,
      });
    }
  }
  if (current === null || current.type !== best.type || current.name !== best.name) {
    actions.push({
      type: "startAction",
      actionType: best.type,
      name: best.name,
      reason: `best success ${best.successAvg.toFixed(3)} (range ${best.successMin.toFixed(3)}-${best.successMax.toFixed(3)}) time=${best.timeMs}ms >= min ${config.minSuccessChance}; candidates=${safeRanked.length}`,
    });
  }

  return {
    actions,
    reason: `selected ${best.type} ${best.name}: success ${best.successAvg.toFixed(3)} (min ${best.successMin.toFixed(3)}, max ${best.successMax.toFixed(3)}), time ${best.timeMs}ms, stamina ${obs.staminaPercent.toFixed(1)}%, hp ${obs.hpPercent.toFixed(1)}%`,
    nextGoal: `run ${best.type} ${best.name}`,
  };
}

export function bladeburnerDecisionLine(decision: BladeburnerDecision): string {
  return `bladeburner: decision actions=${decision.actions.length} reason=${decision.reason}`;
}
