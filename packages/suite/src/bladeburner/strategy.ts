/**
 * Pure Bladeburner strategy: stamina hysteresis around a configured recovery
 * action, then rank available Contracts / Operations / Black Operations by
 * their observed estimated success chance and configured minimum, with
 * optional autolevel, team sizing and skill upgrades.
 */
import type { Config } from "../config/types.ts";
import type {
  BladeburnerAction,
  BladeburnerActionObservation,
  BladeburnerDecision,
  BladeburnerObservation,
} from "./types.ts";

const TYPE_TIE_ORDER = ["Black Operations", "Operations", "Contracts"] as const;

export function rankCandidates(
  actions: readonly BladeburnerActionObservation[],
  config: Config["bladeburner"],
): BladeburnerActionObservation[] {
  return actions
    .filter((action) => {
      if (!(action.countRemaining > 0)) return false;
      if (action.type === "Contracts" && !config.allowContracts) return false;
      if (action.type === "Operations" && !config.allowOperations) return false;
      if (action.type === "Black Operations" && !config.allowBlackOps) return false;
      if (!Number.isFinite(action.successAvg)) return false;
      if (action.successAvg < config.minSuccessChance) return false;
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

export function decideBladeburner(
  obs: BladeburnerObservation,
  config: Config["bladeburner"],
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

  const ranked = rankCandidates(obs.actions, config);
  const best = ranked[0];
  if (best === undefined) {
    if (!currentIsRecovery) {
      actions.push({
        type: "startAction",
        actionType: "General",
        name: recoveryName,
        reason: `no action with avg success >= ${config.minSuccessChance}; using ${recoveryName}`,
      });
    }
    return {
      actions,
      reason: `no eligible Bladeburner action (minSuccessChance ${config.minSuccessChance}); fallback ${recoveryName}`,
      nextGoal: `unlock an action with success >= ${config.minSuccessChance}`,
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
      reason: `best success ${best.successAvg.toFixed(3)} (range ${best.successMin.toFixed(3)}-${best.successMax.toFixed(3)}) time=${best.timeMs}ms >= min ${config.minSuccessChance}; candidates=${ranked.length}`,
    });
  }

  return {
    actions,
    reason: `selected ${best.type} ${best.name}: success ${best.successAvg.toFixed(3)} (min ${best.successMin.toFixed(3)}, max ${best.successMax.toFixed(3)}), time ${best.timeMs}ms, stamina ${obs.staminaPercent.toFixed(1)}%`,
    nextGoal: `run ${best.type} ${best.name}`,
  };
}

export function bladeburnerDecisionLine(decision: BladeburnerDecision): string {
  return `bladeburner: decision actions=${decision.actions.length} reason=${decision.reason}`;
}
