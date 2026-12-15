/**
 * Pure gang strategy: recruit members, assign tasks from the game's own
 * `getTaskStats` catalogue by configured aggressiveness, wire territory
 * warfare while below the configured target, ascend members when the gain is
 * worth the respect, and buy affordable equipment inside the module budget.
 */
import type { Config } from "../config/types.ts";
import {
  GANG_AGGRESSIVENESS_PROFILES,
  GANG_CONSTANTS,
  GANG_UNASSIGNED,
  type GangAggressivenessProfile,
  type GangDecision,
  type GangEquipmentAction,
  type GangMemberObservation,
  type GangObservation,
  type GangObservationBase,
  type GangRecruitAction,
  type GangTaskAction,
} from "./types.ts";
import {
  gangMoneyGain,
  gangRespectGain,
  gangWantedGain,
  type GangMemberSkills,
} from "./rules.ts";

export interface TaskRates {
  readonly money: number;
  readonly respect: number;
  readonly wanted: number;
}

const skillsOf = (member: GangMemberObservation): GangMemberSkills => ({
  hack: member.hack,
  str: member.str,
  def: member.def,
  dex: member.dex,
  agi: member.agi,
  cha: member.cha,
});

function ratesFor(obs: GangObservationBase, member: GangMemberObservation, taskName: string): TaskRates {
  const task = obs.tasks[taskName];
  const state = { respect: obs.respect, wanted: obs.wanted, territory: obs.territory };
  if (task === undefined) {
    return { money: 0, respect: 0, wanted: 0 };
  }
  const skills = skillsOf(member);
  return {
    money: gangMoneyGain(task, skills, state),
    respect: gangRespectGain(task, skills, state),
    wanted: gangWantedGain(task, skills, state),
  };
}

function scoreRates(rates: TaskRates[], index: number, profile: GangAggressivenessProfile): number {
  const maxMoney = Math.max(0, ...rates.map((r) => r.money));
  const maxRespect = Math.max(0, ...rates.map((r) => r.respect));
  const maxWantedReduction = Math.max(0, ...rates.map((r) => Math.max(0, -r.wanted)));
  const maxWantedGain = Math.max(0, ...rates.map((r) => Math.max(0, r.wanted)));
  const r = rates[index]!;
  const term = (value: number, max: number): number => (max > 0 ? value / max : 0);
  return (
    profile.moneyWeight * term(r.money, maxMoney) +
    profile.respectWeight * term(r.respect, maxRespect) +
    profile.wantedReductionWeight * term(Math.max(0, -r.wanted), maxWantedReduction) -
    profile.wantedPenaltyWeight * term(Math.max(0, r.wanted), maxWantedGain)
  );
}

/** Best non-warfare task for one member, with its score and rates. */
export function bestTaskFor(
  obs: GangObservationBase,
  member: GangMemberObservation,
  profile: GangAggressivenessProfile,
): { task: string; score: number; rates: TaskRates } | null {
  const names = Object.keys(obs.tasks)
    .filter((name) => name !== "Territory Warfare" && name !== GANG_UNASSIGNED)
    .sort((a, b) => a.localeCompare(b));
  if (names.length === 0) {
    return null;
  }
  const rates = names.map((name) => ratesFor(obs, member, name));
  let best = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < names.length; i += 1) {
    const score = scoreRates(rates, i, profile);
    if (score > bestScore + Number.EPSILON) {
      bestScore = score;
      best = i;
    }
  }
  return { task: names[best]!, score: bestScore, rates: rates[best]! };
}

function nextRecruitNames(obs: GangObservationBase, count: number): string[] {
  const used = new Set(obs.members.map((m) => m.name));
  const names: string[] = [];
  let index = 1;
  while (names.length < count) {
    const candidate = `Gang-${index}`;
    index += 1;
    if (used.has(candidate)) {
      continue;
    }
    used.add(candidate);
    names.push(candidate);
  }
  return names;
}

function equipmentActions(
  obs: GangObservationBase,
  config: Config["gang"],
): GangEquipmentAction[] {
  if (!config.equipmentEnabled) {
    return [];
  }
  type Candidate = { member: string; equipment: string; cost: number };
  const candidates: Candidate[] = [];
  for (const member of obs.members) {
    const owned = new Set([...member.upgrades, ...member.augmentations]);
    for (const [name, equip] of Object.entries(obs.equipment)) {
      if (owned.has(name) || !Number.isFinite(equip.cost) || equip.cost < 0) {
        continue;
      }
      candidates.push({ member: member.name, equipment: name, cost: equip.cost });
    }
  }
  candidates.sort(
    (a, b) =>
      a.cost - b.cost ||
      a.member.localeCompare(b.member) ||
      a.equipment.localeCompare(b.equipment),
  );
  const reserve = config.reserve;
  const spare = obs.money - reserve;
  const cap = spare > 0 ? config.maxSpendShare * spare : 0;
  const selected: GangEquipmentAction[] = [];
  let spent = 0;
  for (const candidate of candidates) {
    if (selected.length >= config.maxBuysPerCycle) {
      break;
    }
    const free = candidate.cost === 0;
    if (!free && (spent + candidate.cost > cap || obs.money - spent - candidate.cost < reserve)) {
      // Sorted by cost: every later positive-cost candidate is at least as expensive.
      if (candidate.cost > 0) {
        break;
      }
      continue;
    }
    selected.push({
      member: candidate.member,
      equipment: candidate.equipment,
      cost: candidate.cost,
      reason: `equip ${candidate.member} with ${candidate.equipment} cost=${candidate.cost} cap=${cap} reserve=${reserve}`,
    });
    spent += candidate.cost;
  }
  return selected;
}

/** Pure decision for one gang evaluation. */
export function decideGang(obs: GangObservation, config: Config["gang"]): GangDecision {
  const profile = GANG_AGGRESSIVENESS_PROFILES[config.aggressiveness];
  if (obs.kind !== "available") {
    return {
      profile: config.aggressiveness,
      recruit: [],
      taskChanges: [],
      equipmentPurchases: [],
      ascensions: [],
      warfare: null,
      reason: obs.reason,
      nextGoal: "wait for gang access",
    };
  }

  const capacity = Math.max(0, Math.min(config.maxMembers, GANG_CONSTANTS.maxMembers) - obs.members.length);
  const recruitCount = Math.max(0, Math.min(obs.recruitsAvailable, capacity));
  const recruit: GangRecruitAction[] = nextRecruitNames(obs, recruitCount).map((name) => ({
    name,
    reason: `recruit ${name}: respect ${obs.respect} ≥ next-recruit threshold ${obs.respectForNextRecruit}`,
  }));

  const belowTarget = obs.territory < config.territoryTarget;
  const warfareTaskAvailable = Object.hasOwn(obs.tasks, "Territory Warfare");
  const warfareSlots =
    belowTarget && warfareTaskAvailable && obs.members.length > 0
      ? Math.min(
          obs.members.length,
          Math.max(1, Math.ceil(obs.members.length * profile.territoryShare)),
        )
      : 0;

  const memberBest = new Map<string, { task: string; score: number; rates: TaskRates } | null>();
  for (const member of obs.members) {
    memberBest.set(member.name, bestTaskFor(obs, member, profile));
  }
  const leastCostly = [...obs.members]
    .map((member) => ({ member, best: memberBest.get(member.name) ?? null }))
    .sort(
      (a, b) =>
        (a.best?.score ?? Number.NEGATIVE_INFINITY) -
          (b.best?.score ?? Number.NEGATIVE_INFINITY) ||
        a.member.name.localeCompare(b.member.name),
    );
  const warriors = new Set(leastCostly.slice(0, warfareSlots).map((entry) => entry.member.name));

  const taskChanges: GangTaskAction[] = [];
  for (const member of obs.members) {
    const desired =
      warriors.has(member.name) ? "Territory Warfare" : (memberBest.get(member.name)?.task ?? null);
    if (desired === null || desired === member.task) {
      continue;
    }
    const best = memberBest.get(member.name);
    const reason = warriors.has(member.name)
      ? `territory ${obs.territory.toFixed(3)} < target ${config.territoryTarget} (${config.aggressiveness})`
      : `${config.aggressiveness} score ${best?.score.toFixed(3) ?? "0"} money=${best?.rates.money ?? 0} respect=${best?.rates.respect ?? 0} wanted=${best?.rates.wanted ?? 0}`;
    taskChanges.push({ member: member.name, task: desired, reason });
  }

  const warfare =
    belowTarget && !obs.territoryWarfareEngaged
      ? {
          engage: true,
          reason: `engage territory warfare: territory ${obs.territory.toFixed(3)} < target ${config.territoryTarget}`,
        }
      : !belowTarget && obs.territoryWarfareEngaged
        ? {
            engage: false,
            reason: `disengage territory warfare: territory ${obs.territory.toFixed(3)} ≥ target ${config.territoryTarget}`,
          }
        : null;

  const ascensions = !config.ascendEnabled
    ? []
    : obs.members.flatMap((member) => {
        const result = member.ascensionResult;
        if (result === null) {
          return [];
        }
        const gain = Math.max(
          result.hack,
          result.str,
          result.def,
          result.dex,
          result.agi,
          result.cha,
        );
        const affordable =
          member.earnedRespect <= obs.respect * config.ascendMaxRespectShare + Number.EPSILON;
        if (gain < config.ascendMinGain || !affordable) {
          return [];
        }
        return [
          {
            member: member.name,
            reason: `ascend ${member.name}: max multiplier gain ${gain.toFixed(3)} ≥ ${config.ascendMinGain}; respect cost ${member.earnedRespect} within ${config.ascendMaxRespectShare} of ${obs.respect}`,
          },
        ];
      });

  const equipmentPurchases = equipmentActions(obs, config);

  const nextGoal = belowTarget
    ? `raise territory to ${config.territoryTarget} (now ${obs.territory.toFixed(3)})`
    : recruit.length > 0
      ? `recruit ${recruit.length} member(s)`
      : ascensions.length > 0
        ? `ascend ${ascensions.length} member(s)`
        : "grow respect and money";

  const reason = `gang ${obs.faction}: ${config.aggressiveness}; territory ${obs.territory.toFixed(3)}/${config.territoryTarget}; respect ${obs.respect.toFixed(2)}; wanted ${obs.wanted.toFixed(2)}`;
  return {
    profile: config.aggressiveness,
    recruit,
    taskChanges,
    equipmentPurchases,
    ascensions,
    warfare,
    reason,
    nextGoal,
  };
}

export function gangDecisionLine(decision: GangDecision): string {
  return `gang: decision profile=${decision.profile} recruit=${decision.recruit.length} tasks=${decision.taskChanges.length} buys=${decision.equipmentPurchases.length} ascends=${decision.ascensions.length} warfare=${decision.warfare === null ? "unchanged" : decision.warfare.engage ? "engage" : "disengage"} reason=${decision.reason}`;
}
