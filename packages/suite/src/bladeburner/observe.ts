/** The only reader of `ns.bladeburner` for the Bladeburner worker. Never throws. */
import { BLADES_SIMULACRUM } from "../orchestrator/simulacrum.ts";
import { hasBladeburnerAccess } from "./rules.ts";
import {
  BLADEBURNER_CITIES,
  type BladeburnerActionObservation,
  type BladeburnerActionType,
  type BladeburnerCityObservation,
  type BladeburnerObservation,
  type BladeburnerSkillName,
  type BladeburnerWorkerPort,
} from "./types.ts";

export function bladeburnerErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function tryRead<T>(read: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return { ok: false, error: bladeburnerErrorText(error) };
  }
}

export function observeBladeburner(
  ns: BladeburnerWorkerPort,
  now: number,
): BladeburnerObservation {
  const reset = tryRead(() => ns.getResetInfo());
  if (!reset.ok) {
    return { kind: "failed", at: now, reason: `getResetInfo failed: ${reset.error}` };
  }
  const inDivision = tryRead(() => ns.bladeburner.inBladeburner());
  if (!inDivision.ok) {
    return { kind: "failed", at: now, reason: `inBladeburner failed: ${inDivision.error}` };
  }
  if (!inDivision.value) {
    return {
      kind: "no-division",
      at: now,
      hasAccess: hasBladeburnerAccess(reset.value),
      bitNode: reset.value.currentNode,
    };
  }
  const rank = tryRead(() => ns.bladeburner.getRank());
  const skillPoints = tryRead(() => ns.bladeburner.getSkillPoints());
  const city = tryRead(() => ns.bladeburner.getCity());
  const stamina = tryRead(() => ns.bladeburner.getStamina());
  const currentAction = tryRead(() => ns.bladeburner.getCurrentAction());
  const teamSize = tryRead(() => ns.bladeburner.getTeamSize());
  const nextBlackOp = tryRead(() => ns.bladeburner.getNextBlackOp());
  const contractNames = tryRead(() => ns.bladeburner.getContractNames());
  const operationNames = tryRead(() => ns.bladeburner.getOperationNames());
  const skillNames = tryRead(() => ns.bladeburner.getSkillNames());
  const player = tryRead(() => ns.getPlayer());
  const firstFailure = [
    ["getRank", rank],
    ["getSkillPoints", skillPoints],
    ["getCity", city],
    ["getStamina", stamina],
    ["getCurrentAction", currentAction],
    ["getTeamSize", teamSize],
    ["getNextBlackOp", nextBlackOp],
    ["getContractNames", contractNames],
    ["getOperationNames", operationNames],
    ["getSkillNames", skillNames],
    ["getPlayer", player],
  ].find(([, result]) => !(result as { ok: boolean }).ok) as
    | [string, { ok: false; error: string }]
    | undefined;
  if (firstFailure !== undefined) {
    return {
      kind: "failed",
      at: now,
      reason: `${firstFailure[0]} failed: ${firstFailure[1].error}`,
    };
  }
  if (
    !rank.ok ||
    !skillPoints.ok ||
    !city.ok ||
    !stamina.ok ||
    !currentAction.ok ||
    !teamSize.ok ||
    !nextBlackOp.ok ||
    !contractNames.ok ||
    !operationNames.ok ||
    !skillNames.ok ||
    !player.ok
  ) {
    return { kind: "failed", at: now, reason: "bladeburner read failed" };
  }
  const [staminaValue, maxStamina] = stamina.value;
  if (!(maxStamina > 0)) {
    return { kind: "failed", at: now, reason: `invalid stamina ${staminaValue}/${maxStamina}` };
  }
  const playerView = player.value as
    | { readonly hp?: { readonly current: number; readonly max: number } | null }
    | null
    | undefined;
  const hp = playerView?.hp;
  if (
    hp === undefined ||
    hp === null ||
    !Number.isFinite(hp.current) ||
    !Number.isFinite(hp.max) ||
    !(hp.max > 0)
  ) {
    return { kind: "failed", at: now, reason: "player hp unavailable" };
  }
  const cities: BladeburnerCityObservation[] = [];
  for (const cityName of BLADEBURNER_CITIES) {
    const population = tryRead(() => ns.bladeburner.getCityEstimatedPopulation(cityName));
    const communities = tryRead(() => ns.bladeburner.getCityCommunities(cityName));
    const chaos = tryRead(() => ns.bladeburner.getCityChaos(cityName));
    if (!population.ok || !communities.ok || !chaos.ok) {
      const failure = !population.ok
        ? ["getCityEstimatedPopulation", population.error]
        : !communities.ok
          ? ["getCityCommunities", communities.error]
          : ["getCityChaos", (chaos as { ok: false; error: string }).error];
      return {
        kind: "failed",
        at: now,
        reason: `city read failed for ${cityName}: ${failure[0]} failed: ${failure[1]}`,
      };
    }
    if (
      !Number.isFinite(population.value) ||
      !Number.isFinite(communities.value) ||
      !Number.isFinite(chaos.value)
    ) {
      return {
        kind: "failed",
        at: now,
        reason: `city read failed for ${cityName}: non-finite city data`,
      };
    }
    cities.push({
      name: cityName,
      populationEstimate: population.value,
      communities: communities.value,
      chaos: chaos.value,
    });
  }

  const actions: BladeburnerActionObservation[] = [];
  const readLevelable = (
    type: BladeburnerActionType,
    name: string,
    teamRequired: boolean,
  ): BladeburnerActionObservation | null => {
    const chance = tryRead(() => ns.bladeburner.getActionEstimatedSuccessChance(type, name));
    const timeMs = tryRead(() => ns.bladeburner.getActionTime(type, name));
    const count = tryRead(() => ns.bladeburner.getActionCountRemaining(type, name));
    const level = tryRead(() => ns.bladeburner.getActionCurrentLevel(type, name));
    const maxLevel = tryRead(() => ns.bladeburner.getActionMaxLevel(type, name));
    const autoLevel = tryRead(() => ns.bladeburner.getActionAutolevel(type, name));
    const rankGain = tryRead(() => ns.bladeburner.getActionRankGain(type, name));
    const rankLoss = tryRead(() => ns.bladeburner.getActionRankLoss(type, name));
    const repGain = tryRead(() => ns.bladeburner.getActionRepGain(type, name));
    const actionTeam = teamRequired
      ? tryRead(() => ns.bladeburner.getTeamSize(type, name))
      : { ok: true as const, value: 0 };
    if (
      !chance.ok ||
      !timeMs.ok ||
      !count.ok ||
      !level.ok ||
      !maxLevel.ok ||
      !autoLevel.ok ||
      !rankGain.ok ||
      !rankLoss.ok ||
      !repGain.ok ||
      !actionTeam.ok
    ) {
      return null;
    }
    const successMin = Math.max(0, Math.min(1, chance.value[0]));
    const successMax = Math.max(0, Math.min(1, chance.value[1]));
    return {
      type,
      name,
      successMin,
      successMax,
      successAvg: (successMin + successMax) / 2,
      timeMs: timeMs.value,
      countRemaining: count.value,
      level: level.value,
      maxLevel: maxLevel.value,
      autoLevel: autoLevel.value,
      rankGain: rankGain.value,
      rankLoss: rankLoss.value,
      repGain: repGain.value,
      teamSize: actionTeam.value,
      teamRequired,
    };
  };

  for (const name of contractNames.value) {
    const action = readLevelable("Contracts", name, false);
    if (action === null) {
      return { kind: "failed", at: now, reason: `contract read failed for ${name}` };
    }
    actions.push(action);
  }
  for (const name of operationNames.value) {
    const action = readLevelable("Operations", name, true);
    if (action === null) {
      return { kind: "failed", at: now, reason: `operation read failed for ${name}` };
    }
    actions.push(action);
  }
  if (nextBlackOp.value !== null && rank.value >= nextBlackOp.value.rank) {
    const name = nextBlackOp.value.name;
    const chance = tryRead(() => ns.bladeburner.getActionEstimatedSuccessChance("Black Operations", name));
    const timeMs = tryRead(() => ns.bladeburner.getActionTime("Black Operations", name));
    const count = tryRead(() => ns.bladeburner.getActionCountRemaining("Black Operations", name));
    const rankGain = tryRead(() => ns.bladeburner.getActionRankGain("Black Operations", name));
    const rankLoss = tryRead(() => ns.bladeburner.getActionRankLoss("Black Operations", name));
    const repGain = tryRead(() => ns.bladeburner.getActionRepGain("Black Operations", name));
    const actionTeam = tryRead(() => ns.bladeburner.getTeamSize("Black Operations", name));
    if (
      chance.ok &&
      timeMs.ok &&
      count.ok &&
      rankGain.ok &&
      rankLoss.ok &&
      repGain.ok &&
      actionTeam.ok
    ) {
      const successMin = Math.max(0, Math.min(1, chance.value[0]));
      const successMax = Math.max(0, Math.min(1, chance.value[1]));
      actions.push({
        type: "Black Operations",
        name,
        successMin,
        successMax,
        successAvg: (successMin + successMax) / 2,
        timeMs: timeMs.value,
        countRemaining: count.value,
        level: 1,
        maxLevel: 1,
        autoLevel: true,
        rankGain: rankGain.value,
        rankLoss: rankLoss.value,
        repGain: repGain.value,
        teamSize: actionTeam.value,
        teamRequired: true,
      });
    }
  }

  const skills: Record<string, { level: number; upgradeCost: number }> = {};
  for (const skillName of skillNames.value as BladeburnerSkillName[]) {
    const level = tryRead(() => ns.bladeburner.getSkillLevel(skillName));
    const cost = tryRead(() => ns.bladeburner.getSkillUpgradeCost(skillName, 1));
    if (level.ok && cost.ok) {
      skills[skillName] = { level: level.value, upgradeCost: cost.value };
    }
  }

  if (currentAction.value === undefined) {
    return { kind: "failed", at: now, reason: "current action undefined" };
  }
  return {
    kind: "available",
    at: now,
    rank: rank.value,
    skillPoints: skillPoints.value,
    city: city.value,
    cities,
    stamina: staminaValue,
    maxStamina,
    staminaPercent: (staminaValue / maxStamina) * 100,
    hpCurrent: hp.current,
    hpMax: hp.max,
    hpPercent: (hp.current / hp.max) * 100,
    currentAction: currentAction.value,
    teamSize: teamSize.value,
    nextBlackOp: nextBlackOp.value,
    actions,
    skills,
    bladesSimulacrum: reset.value.ownedAugs?.has(BLADES_SIMULACRUM) === true,
  };
}
