/**
 * The pure sleeves strategy (spec § 7.3–7.5): no `ns`, no clock, no module state.
 *
 * One call decides one evaluation:
 *
 * 1. Reset marker (§ 7.7): a changed `lastAugReset`/`lastNodeReset` clears every
 *    record, so the prestige switch to RECOVERY never reads as manual play.
 * 2. Manual state machine (§ 7.3), per readable sleeve: first sight adopts an
 *    idle or already-desired sleeve and opens a window on anything else; idle
 *    is never manual; a live task that differs from the suite's last write opens
 *    a window; a further change restarts it; expiry reclaims the sleeve.
 * 3. Phase table (§ 7.4) over the pool (readable, not in a window), in fixed
 *    order: recovery (shock > threshold) → synchronize (sync < target) → the
 *    ranked phases from `phases.order` (faction for the rep targets >
 *    Bladeburner > crime), crime always last, with gym/travel standing in for a
 *    crime whose success is below `gym.minCrimeSuccess`.
 * 4. Spend plan (§ 7.5), strict priority: gym reservations → travel → sleeve
 *    augs (cheapest first, shock 0 only) → one Covenant buy (memory floor →
 *    new sleeve → memory cap). Spending stops at the first positive cost that
 *    does not fit the cap or reserve. A $0 cost always passes the money gates
 *    and the pause; a negative or non-finite cost never passes.
 * 5. Write order (§ 7.4.6): sleeves leaving a faction or contract first, then
 *    the other non-faction writes, then faction writes.
 *
 * `lastSet` in `nextState` changes only where no write is involved (adoption,
 * window expiry); `recordWriteOutcome` applies each write's result.
 */
import { bestCrime, crimeMoneyIsZero, type BestCrime, type CrimeObjective } from "./crime.ts";
import {
  FIELD_ANALYSIS_TASK,
  IDLE_TASK,
  INFILTRATE_TASK,
  RECOVERY_TASK,
  SYNCHRO_TASK,
  crimeTask,
  factionTask,
  formatSleevesNumber as fmt,
  gymTask,
  isBladeburnerContractTask,
  isBladeburnerTask,
  taskFaction,
  writeTaskKey,
} from "./tasks.ts";
import type {
  AugmentPair,
  CityName,
  FactionWorkType,
  GymStat,
  ResolvedSleevesConfig,
  SleeveAssignment,
  SleeveDecision,
  SleeveManualWindow,
  SleeveObservation,
  SleeveObservationAvailable,
  SleevePerson,
  SleevePhase,
  SleevePurchase,
  SleeveRecord,
  SleeveSkills,
  SleeveWrite,
  SleevesCoordination,
  SleevesDecisionContext,
  SleevesState,
  TaskKey,
} from "./types.ts";
import { GAME_CONSTANTS } from "./types.ts";

const MS_PER_SECOND = 1000;
const ALL_WORK_TYPES: readonly FactionWorkType[] = ["hacking", "field", "security"];
/** Faction work-type tie order (spec § 7.4.3): field > security > hacking. */
const WORK_TYPE_TIE_ORDER: readonly FactionWorkType[] = ["field", "security", "hacking"];
/** Gym stat tie order (spec § 7.4.5): str > def > dex > agi. */
const GYM_STAT_ORDER: readonly GymStat[] = ["str", "def", "dex", "agi"];

export const EMPTY_RECORD: SleeveRecord = {
  lastSet: null,
  lastSetAt: null,
  manual: null,
  rejectedWork: {},
};

export const EMPTY_SLEEVES_STATE: SleevesState = {
  resetMarker: null,
  sleeves: [],
  bladeburnerInfiltrating: false,
};

// ---------------------------------------------------------------------------
// Scores
// ---------------------------------------------------------------------------

/** Simplified faction rep scores (spec § 7.4.3; `formulas/reputation.ts` lines 16-52, common factors dropped). */
export function factionWorkScores(skills: SleeveSkills): Record<FactionWorkType, number> {
  const { hacking, strength, defense, dexterity, agility, charisma, intelligence } = skills;
  const combat = strength + defense + dexterity + agility;
  return {
    hacking: hacking + intelligence / GAME_CONSTANTS.FACTION_HACKING_INT_DIVISOR,
    security:
      (GAME_CONSTANTS.FACTION_REP_COMBAT_FACTOR * (combat + hacking + intelligence)) /
      GAME_CONSTANTS.FACTION_REP_DIVISORS.security,
    field:
      (GAME_CONSTANTS.FACTION_REP_COMBAT_FACTOR * (combat + charisma + hacking + intelligence)) /
      GAME_CONSTANTS.FACTION_REP_DIVISORS.field,
  };
}

/** Argmax work type among `available`, ties field > security > hacking; null when none. */
export function bestWorkType(
  skills: SleeveSkills,
  available: readonly FactionWorkType[],
): { readonly workType: FactionWorkType; readonly score: number } | null {
  const scores = factionWorkScores(skills);
  let best: { workType: FactionWorkType; score: number } | null = null;
  for (const workType of WORK_TYPE_TIE_ORDER) {
    if (!available.includes(workType)) {
      continue;
    }
    if (best === null || scores[workType] > best.score) {
      best = { workType, score: scores[workType] };
    }
  }
  return best;
}

/** The work types a faction offers (`FactionInfo.tsx`), all three when unknown. */
export function offeredWorkTypes(faction: string): readonly FactionWorkType[] {
  return GAME_CONSTANTS.FACTION_WORK_OFFERS[faction] ?? ALL_WORK_TYPES;
}

// ---------------------------------------------------------------------------
// Working shapes
// ---------------------------------------------------------------------------

interface PoolSleeve {
  readonly index: number;
  readonly live: TaskKey;
  readonly person: SleevePerson;
  readonly augs: readonly AugmentPair[] | null;
  readonly record: SleeveRecord;
  /** Prefix for the assignment reason, e.g. `reclaimed (manual window expired)`. */
  readonly note: string | null;
  /** First sight with a non-idle live task: adopted only if it equals `desired`. */
  readonly firstSight: boolean;
}

interface OutsideSleeve {
  readonly index: number;
  readonly kind: "manual" | "skipped";
  /** Live TaskKey; `null` for an unreadable sleeve. */
  readonly live: TaskKey | null;
  readonly lastSet: TaskKey | null;
}

interface Choice {
  readonly phase: SleevePhase;
  readonly desired: TaskKey;
  readonly write: SleeveWrite;
  readonly reason: string;
}

interface GymCandidate {
  readonly index: number;
  readonly stat: GymStat;
  readonly travelTo: CityName | null;
  readonly gymReason: string;
  /** The crime the sleeve commits when the gym is skipped. */
  readonly fallback: Choice;
}

interface Plan {
  readonly choices: ReadonlyMap<number, Choice>;
  readonly purchases: readonly SleevePurchase[];
  readonly cap: number;
  readonly spent: number;
  readonly paused: { readonly reason: string } | null;
  readonly hold: string | null;
  readonly stop: string | null;
  readonly infiltrating: boolean;
  readonly events: readonly string[];
}

interface PlanInput {
  readonly obs: SleeveObservationAvailable;
  readonly config: ResolvedSleevesConfig;
  readonly context: SleevesDecisionContext;
  readonly records: readonly SleeveRecord[];
  readonly outside: readonly OutsideSleeve[];
  readonly infiltratingBefore: boolean;
}

// ---------------------------------------------------------------------------
// Phase table (spec § 7.4)
// ---------------------------------------------------------------------------

function choice(phase: SleevePhase, write: SleeveWrite, reason: string): Choice {
  return { phase, desired: writeTaskKey(write), write, reason };
}

function rejectedFor(records: readonly SleeveRecord[], faction: string): Set<FactionWorkType> {
  const out = new Set<FactionWorkType>();
  for (const record of records) {
    for (const type of record.rejectedWork[faction] ?? []) {
      out.add(type);
    }
  }
  return out;
}

function assignFactions(
  input: PlanInput,
  pool: PoolSleeve[],
  choices: Map<number, Choice>,
  events: string[],
): void {
  const { config, context, obs } = input;
  const coordination: SleevesCoordination | null = context.coordination;
  if (coordination === null || coordination.repFactions.length === 0) {
    return;
  }
  const occupied = new Map<string, number>();
  for (const sleeve of input.outside) {
    const faction = taskFaction(sleeve.kind === "manual" ? sleeve.live : sleeve.lastSet);
    if (faction !== null) {
      occupied.set(faction, sleeve.index);
    }
  }
  const settings = config.phases.faction;
  const eligible: { faction: string; types: readonly FactionWorkType[]; player: boolean }[] = [];
  const seen = new Set<string>();
  for (const entry of coordination.repFactions) {
    const faction = entry.faction;
    if (seen.has(faction)) {
      continue;
    }
    seen.add(faction);
    const player = faction === coordination.playerFaction;
    if (faction === obs.gangFaction) {
      events.push(`faction skipped: ${faction} is the gang faction`);
      continue;
    }
    if (player && settings.maxSleevesOnPlayerFaction === 0) {
      events.push(
        `faction skipped: ${faction} is the player's faction (maxSleevesOnPlayerFaction 0)`,
      );
      continue;
    }
    if (!obs.playerFactions.includes(faction)) {
      events.push(`faction skipped: ${faction} is not a member faction`);
      continue;
    }
    const holder = occupied.get(faction);
    if (holder !== undefined) {
      events.push(`faction skipped: ${faction} is occupied by sleeve ${holder}`);
      continue;
    }
    const rejected = rejectedFor(input.records, faction);
    const types = offeredWorkTypes(faction).filter((type) => !rejected.has(type));
    if (types.length === 0) {
      events.push(
        `faction skipped: ${faction} has no work type left (all rejected or none offered)`,
      );
      continue;
    }
    eligible.push({ faction, types, player });
  }

  for (const slot of eligible.slice(0, settings.maxSleeves)) {
    if (pool.length === 0) {
      return;
    }
    const incumbent = pool.find((sleeve) => taskFaction(sleeve.live) === slot.faction);
    let chosen: PoolSleeve | undefined = incumbent;
    let best = incumbent === undefined ? null : bestWorkType(incumbent.person.skills, slot.types);
    if (incumbent === undefined) {
      for (const sleeve of pool) {
        const candidate = bestWorkType(sleeve.person.skills, slot.types);
        if (candidate !== null && (best === null || candidate.score > best.score)) {
          best = candidate;
          chosen = sleeve;
        }
      }
    }
    if (chosen === undefined || best === null) {
      continue;
    }
    const rep = coordination.repFactions.find((entry) => entry.faction === slot.faction);
    const why = [
      `rep target ${slot.faction}`,
      rep === undefined ? "" : ` (rep ${fmt(rep.currentRep)} < ${fmt(rep.targetRep)})`,
      slot.player ? "; player's faction" : "",
      incumbent !== undefined ? "; incumbent" : "",
      `; ${best.workType} score ${fmt(best.score)}`,
    ].join("");
    choices.set(
      chosen.index,
      choice(
        "faction",
        { call: "setToFactionWork", faction: slot.faction, workType: best.workType },
        why,
      ),
    );
    pool.splice(pool.indexOf(chosen), 1);
  }
}

function bestMoneyPerSec(sleeve: PoolSleeve, bitNode: number): number {
  return bestCrime(sleeve.person, "money", bitNode).moneyPerSec;
}

function assignBladeburner(
  input: PlanInput,
  pool: PoolSleeve[],
  choices: Map<number, Choice>,
): boolean {
  const { config, obs } = input;
  const settings = config.phases.bladeburner;
  const counts = obs.bladeburner.contractCounts;
  let infiltrate = false;
  let modeReason: string;
  if (counts === null) {
    modeReason = "contract counts unavailable";
  } else {
    const min = Math.min(...GAME_CONSTANTS.BLADEBURNER_CONTRACTS.map((name) => counts[name]));
    if (input.infiltratingBefore) {
      infiltrate = min < settings.contractsRecoveredThreshold;
      modeReason = infiltrate
        ? `contracts min ${fmt(min)} < recovered ${fmt(settings.contractsRecoveredThreshold)}`
        : `contracts min ${fmt(min)} ≥ recovered ${fmt(settings.contractsRecoveredThreshold)}`;
    } else {
      infiltrate = min < settings.contractsLowThreshold;
      modeReason = infiltrate
        ? `contracts min ${fmt(min)} < low ${fmt(settings.contractsLowThreshold)}`
        : `contracts min ${fmt(min)} ≥ low ${fmt(settings.contractsLowThreshold)}`;
    }
  }
  const outsideBladeburner = input.outside.filter((sleeve) =>
    isBladeburnerTask(sleeve.kind === "manual" ? sleeve.live : sleeve.lastSet),
  ).length;
  const capacity = Math.max(0, settings.maxSleeves - outsideBladeburner);
  const incumbents = pool.filter((sleeve) => isBladeburnerTask(sleeve.live));
  const others = pool
    .filter((sleeve) => !isBladeburnerTask(sleeve.live))
    .map((sleeve) => ({ sleeve, rate: bestMoneyPerSec(sleeve, obs.bitNode) }))
    .sort((a, b) => a.rate - b.rate || a.sleeve.index - b.sleeve.index)
    .map((entry) => entry.sleeve);
  const chosen = [...incumbents, ...others].slice(0, capacity);
  const infiltrators = infiltrate
    ? [
        ...chosen.filter((sleeve) => sleeve.live === INFILTRATE_TASK),
        ...chosen.filter((sleeve) => sleeve.live !== INFILTRATE_TASK),
      ].slice(0, settings.maxInfiltrators)
    : [];
  for (const sleeve of chosen) {
    const infiltrating = infiltrators.includes(sleeve);
    const action = infiltrating
      ? GAME_CONSTANTS.BLADEBURNER_INFILTRATE
      : GAME_CONSTANTS.BLADEBURNER_FIELD_ANALYSIS;
    choices.set(
      sleeve.index,
      choice(
        "bladeburner",
        { call: "setToBladeburnerAction", action },
        `bladeburner ${infiltrating ? "infiltrate" : "field analysis"} (${modeReason}; slots ${capacity}/${settings.maxSleeves})`,
      ),
    );
    pool.splice(pool.indexOf(sleeve), 1);
  }
  return infiltrate;
}

function crimeObjective(input: PlanInput): CrimeObjective {
  const goal = input.config.phases.crime.karmaGoal;
  return goal !== null && input.obs.karma > goal ? "karma" : "money";
}

function crimeReason(best: BestCrime, objective: CrimeObjective, input: PlanInput): string {
  const rate =
    objective === "karma"
      ? `karma/s=${fmt(best.karmaPerSec)} (karma ${fmt(input.obs.karma)} > goal ${fmt(input.config.phases.crime.karmaGoal ?? 0)})`
      : crimeMoneyIsZero(input.obs.bitNode)
        ? `money/s=0 (BN${input.obs.bitNode} pays no crime money; ranked by success)`
        : `money/s=${fmt(best.moneyPerSec)}`;
  return `crime "${best.crime.name}" ${rate} success=${best.success.toFixed(2)}`;
}

/** The trainable combat stat for a crime, or null (spec § 7.4.5 gym rule). */
function gymStat(person: SleevePerson, best: BestCrime, maxStatLevel: number): GymStat | null {
  let chosen: GymStat | null = null;
  let weight = 0;
  for (const stat of GYM_STAT_ORDER) {
    const skill = GAME_CONSTANTS.GYM_STATS[stat];
    const w = best.crime.weights[skill as keyof typeof best.crime.weights];
    if (w > weight && person.skills[skill] < maxStatLevel) {
      chosen = stat;
      weight = w;
    }
  }
  return chosen;
}

function assignCrime(
  input: PlanInput,
  pool: readonly PoolSleeve[],
  choices: Map<number, Choice>,
  gyms: GymCandidate[],
): void {
  const { config, obs } = input;
  const gym = config.phases.gym;
  const objective = crimeObjective(input);
  for (const sleeve of pool) {
    const best = bestCrime(sleeve.person, objective, obs.bitNode);
    const base = crimeReason(best, objective, input);
    const crimeWrite: SleeveWrite = { call: "setToCommitCrime", crime: best.crime.name };
    const threshold = gym.minCrimeSuccess.toFixed(2);
    if (best.success >= gym.minCrimeSuccess) {
      choices.set(sleeve.index, choice("crime", crimeWrite, `${base}≥${threshold}`));
      continue;
    }
    if (!gym.enabled) {
      choices.set(sleeve.index, choice("crime", crimeWrite, `${base}<${threshold} (gym disabled)`));
      continue;
    }
    const stat = gymStat(sleeve.person, best, gym.maxStatLevel);
    if (stat === null) {
      choices.set(
        sleeve.index,
        choice(
          "crime",
          crimeWrite,
          `${base}<${threshold} (gym skipped: every weighted combat stat ≥ ${gym.maxStatLevel})`,
        ),
      );
      continue;
    }
    const gymCity = GAME_CONSTANTS.GYMS[gym.location].city;
    const needsTravel = sleeve.person.city !== gymCity;
    if (needsTravel && !config.phases.travel.enabled) {
      choices.set(
        sleeve.index,
        choice(
          "crime",
          crimeWrite,
          `${base}<${threshold} (gym skipped: travel disabled, city ${sleeve.person.city} ≠ ${gymCity})`,
        ),
      );
      continue;
    }
    const skill = sleeve.person.skills[GAME_CONSTANTS.GYM_STATS[stat]];
    gyms.push({
      index: sleeve.index,
      stat,
      travelTo: needsTravel ? gymCity : null,
      gymReason: `${best.crime.name} success ${best.success.toFixed(2)}<${threshold}; ${stat} ${fmt(skill)}<${gym.maxStatLevel}`,
      fallback: choice("crime", crimeWrite, `${base}<${threshold}`),
    });
  }
}

// ---------------------------------------------------------------------------
// Spend plan (spec § 7.5)
// ---------------------------------------------------------------------------

function pauseFor(context: SleevesDecisionContext): { reason: string } | null {
  if (context.coordination === null) {
    return {
      reason: `paused: coordination unavailable (${context.coordinationWhy ?? "no coordination"})`,
    };
  }
  const saving = context.coordination.savingFor;
  return saving === null
    ? null
    : { reason: `paused: saving for ${saving.name} at ${fmt(saving.price)}` };
}

interface Spender {
  readonly cap: number;
  /** "ok" when admitted; otherwise why not (a non-fitting positive cost also stops spending). */
  admit(cost: number, counted: boolean, label: string): "ok" | string;
  spent(): number;
  stop(): string | null;
  stopWith(reason: string): void;
}

function createSpender(input: PlanInput, paused: { reason: string } | null): Spender {
  const { config, context } = input;
  const reserve = config.reserve;
  const money = context.money;
  const spare = money - reserve;
  const cap = spare > 0 ? config.maxSpendShare * spare : 0;
  let spent = 0;
  let count = 0;
  let stop: string | null = null;
  return {
    cap,
    admit(cost, counted, label) {
      if (!Number.isFinite(cost) || cost < 0) {
        return `refused: invalid cost ${String(cost)}`;
      }
      if (counted && count >= config.maxBuysPerCycle) {
        stop ??= `maxBuysPerCycle ${config.maxBuysPerCycle} reached`;
        return stop;
      }
      if (cost === 0) {
        if (counted) count += 1;
        return "ok";
      }
      if (paused !== null) {
        return paused.reason;
      }
      if (stop !== null) {
        return stop;
      }
      if (spent + cost > cap || money - spent - cost < reserve) {
        stop =
          spare <= 0
            ? `hold: money ${fmt(money)} below sleeves reserve ${fmt(reserve)}`
            : `hold: ${label} cost ${fmt(cost)} does not fit (spent=${fmt(spent)}/cap=${fmt(cap)} reserve=${fmt(reserve)})`;
        return stop;
      }
      spent += cost;
      if (counted) count += 1;
      return "ok";
    },
    spent: () => spent,
    stop: () => stop,
    stopWith(reason) {
      stop ??= reason;
    },
  };
}

function planCovenant(
  input: PlanInput,
  spender: Spender,
  purchases: SleevePurchase[],
  events: string[],
): void {
  const { config, obs } = input;
  const covenant = config.covenant;
  if (!covenant.enabled || obs.bitNode !== GAME_CONSTANTS.SLEEVE_BITNODE || !obs.covenantMember) {
    return;
  }
  const readable = obs.sleeves
    .flatMap((snap) => ("readError" in snap ? [] : [snap]))
    .sort((a, b) => a.person.memory - b.person.memory || a.index - b.index);
  const floor = readable.find((snap) => snap.person.memory < covenant.memoryFloor);
  let chosen: SleevePurchase | null = null;
  let label: string;
  if (floor !== undefined) {
    label = `memory floor sleeve=${floor.index} (memory ${floor.person.memory} < floor ${covenant.memoryFloor})`;
    if (floor.memoryUpgradeCost !== null) {
      chosen = {
        kind: "memory",
        sleeve: floor.index,
        cost: floor.memoryUpgradeCost,
        tier: "floor",
      };
    }
  } else if (covenant.buySleeves && obs.sleeveCost === null) {
    events.push("covenant: sleeve cost unknown; no Covenant buy this evaluation");
    return;
  } else if (covenant.buySleeves && Number.isFinite(obs.sleeveCost)) {
    label = "new sleeve";
    chosen = { kind: "sleeve", cost: obs.sleeveCost ?? Number.NaN };
  } else {
    const capped = readable.find((snap) => snap.person.memory < covenant.memoryCap);
    if (capped === undefined) {
      return;
    }
    label = `memory cap sleeve=${capped.index} (memory ${capped.person.memory} < cap ${covenant.memoryCap})`;
    if (capped.memoryUpgradeCost !== null) {
      chosen = {
        kind: "memory",
        sleeve: capped.index,
        cost: capped.memoryUpgradeCost,
        tier: "cap",
      };
    }
  }
  if (chosen === null) {
    events.push(`covenant: ${label} cost unknown; no Covenant buy this evaluation`);
    return;
  }
  const verdict = spender.admit(chosen.cost, true, `covenant ${label}`);
  if (verdict === "ok") {
    purchases.push(chosen);
  } else {
    // Strict: nothing cheaper is substituted for the chosen buy.
    events.push(
      `covenant: ${label} cost ${fmt(chosen.cost)} not bought (${verdict}); no Covenant buy this evaluation`,
    );
  }
}

function planSpending(
  input: PlanInput,
  pool: readonly PoolSleeve[],
  choices: Map<number, Choice>,
  gyms: readonly GymCandidate[],
  events: string[],
): Omit<Plan, "choices" | "infiltrating" | "events"> {
  const { config } = input;
  const paused = pauseFor(input.context);
  const spender = createSpender(input, paused);
  const hold =
    input.context.money - config.reserve <= 0
      ? `hold: money ${fmt(input.context.money)} below sleeves reserve ${fmt(config.reserve)}`
      : null;
  const purchases: SleevePurchase[] = [];
  const gym = config.phases.gym;
  const gymConst = GAME_CONSTANTS.GYMS[gym.location];

  // 1. Gym reservations (not a purchase call; count toward spent and cap).
  const reservation =
    GAME_CONSTANTS.GYM_BASE_COST_PER_SEC * gymConst.costMult * config.evalIntervalSec;
  for (const candidate of gyms.filter((g) => g.travelTo === null)) {
    const verdict = spender.admit(reservation, false, `gym reservation sleeve=${candidate.index}`);
    if (verdict === "ok") {
      choices.set(
        candidate.index,
        choice(
          "gym",
          { call: "setToGymWorkout", gym: gym.location, stat: candidate.stat },
          candidate.gymReason,
        ),
      );
    } else {
      const why = `gym skipped: ${verdict}`;
      events.push(`sleeve=${candidate.index} ${why}`);
      choices.set(candidate.index, {
        ...candidate.fallback,
        reason: `${candidate.fallback.reason} (${why})`,
      });
    }
  }
  // 2. Travel to the gym city (the sleeve's only write; the gym is set next evaluation).
  for (const candidate of gyms) {
    if (candidate.travelTo === null) {
      continue;
    }
    const city = candidate.travelTo;
    const verdict = spender.admit(
      GAME_CONSTANTS.TRAVEL_COST,
      true,
      `travel sleeve=${candidate.index}`,
    );
    if (verdict === "ok") {
      purchases.push({
        kind: "travel",
        sleeve: candidate.index,
        city,
        cost: GAME_CONSTANTS.TRAVEL_COST,
      });
      choices.set(candidate.index, {
        phase: "travel",
        desired: gymTask(gym.location, candidate.stat),
        write: { call: "travel", city },
        reason: `travel to ${city} for "${gym.location}" (${candidate.gymReason})`,
      });
    } else {
      const why = `gym skipped: travel ${verdict}`;
      events.push(`sleeve=${candidate.index} ${why}`);
      choices.set(candidate.index, {
        ...candidate.fallback,
        reason: `${candidate.fallback.reason} (${why})`,
      });
    }
  }
  // 3. Sleeve augs: shock 0, not manual, readable; cheapest first across sleeves.
  if (config.augs.enabled) {
    const candidates: { sleeve: number; aug: string; cost: number }[] = [];
    for (const sleeve of pool) {
      if (sleeve.person.shock !== 0 || sleeve.augs === null) {
        continue;
      }
      for (const aug of sleeve.augs) {
        if (!Number.isFinite(aug.cost) || aug.cost < 0) {
          events.push(
            `refuse aug "${aug.name}" sleeve=${sleeve.index}: invalid cost ${String(aug.cost)}`,
          );
          continue;
        }
        candidates.push({ sleeve: sleeve.index, aug: aug.name, cost: aug.cost });
      }
    }
    candidates.sort((a, b) => a.cost - b.cost || a.sleeve - b.sleeve || a.aug.localeCompare(b.aug));
    for (const candidate of candidates) {
      const verdict = spender.admit(
        candidate.cost,
        true,
        `aug "${candidate.aug}" sleeve=${candidate.sleeve}`,
      );
      if (verdict === "ok") {
        purchases.push({ kind: "aug", ...candidate });
      }
    }
  }
  // 4. One Covenant buy: memory floor → new sleeve → memory cap, strict.
  planCovenant(input, spender, purchases, events);

  return {
    purchases,
    cap: spender.cap,
    spent: spender.spent(),
    paused,
    hold,
    stop: spender.stop(),
  };
}

function plan(input: PlanInput, poolIn: readonly PoolSleeve[]): Plan {
  const { config, obs } = input;
  const phases = config.phases;
  const choices = new Map<number, Choice>();
  const events: string[] = [];
  const pool = [...poolIn].sort((a, b) => a.index - b.index);

  // Recovery, then synchronize: before any ranked phase.
  for (const sleeve of [...pool]) {
    const { shock, sync } = sleeve.person;
    if (shock > phases.shockThreshold) {
      choices.set(
        sleeve.index,
        choice(
          "recovery",
          { call: "setToShockRecovery" },
          `shock ${fmt(shock)} > ${fmt(phases.shockThreshold)}`,
        ),
      );
    } else if (phases.sync.enabled && sync < phases.sync.target) {
      choices.set(
        sleeve.index,
        choice(
          "synchronize",
          { call: "setToSynchronize" },
          `sync ${fmt(sync)} < ${fmt(phases.sync.target)}`,
        ),
      );
    } else {
      continue;
    }
    pool.splice(pool.indexOf(sleeve), 1);
  }

  let infiltrating = false;
  const gyms: GymCandidate[] = [];
  let crimeDone = false;
  for (const phase of phases.order) {
    if (phase === "faction" && phases.faction.enabled) {
      assignFactions(input, pool, choices, events);
    } else if (
      phase === "bladeburner" &&
      phases.bladeburner.enabled &&
      obs.bladeburner.inBladeburner
    ) {
      infiltrating = assignBladeburner(input, pool, choices);
    } else if (phase === "crime") {
      assignCrime(input, pool, choices, gyms);
      crimeDone = true;
      pool.length = 0;
    }
  }
  if (!crimeDone) {
    // Crime is always the final fallback (spec § 7.4.5).
    assignCrime(input, pool, choices, gyms);
  }

  const spend = planSpending(input, poolIn, choices, gyms, events);
  return { choices, infiltrating, events, ...spend };
}

// ---------------------------------------------------------------------------
// Manual state machine (spec § 7.3) and the decision
// ---------------------------------------------------------------------------

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function openWindow(now: number, windowSec: number, live: TaskKey): SleeveManualWindow {
  return { since: now, until: now + windowSec * MS_PER_SECOND, task: live };
}

function manualReason(window: SleeveManualWindow, now: number, why: string): string {
  const left = Math.max(0, Math.ceil((window.until - now) / MS_PER_SECOND));
  return `manual until ${iso(window.until)} (${why}; ${left}s left)`;
}

function sameMarker(a: SleevesState["resetMarker"], b: SleevesState["resetMarker"]): boolean {
  return (
    a !== null &&
    b !== null &&
    a.lastAugReset === b.lastAugReset &&
    a.lastNodeReset === b.lastNodeReset
  );
}

function unavailableDecision(state: SleevesState, reason: string): SleeveDecision {
  return {
    assignments: [],
    writeOrder: [],
    purchases: [],
    budget: { reserve: 0, cap: 0, plannedSpend: 0 },
    paused: null,
    nextState: state,
    configWarnings: [],
    reason: `unavailable: ${reason}`,
    events: [],
  };
}

/**
 * Decide one evaluation. Pure: everything comes from the arguments, and
 * `context.now` is the only time source. `configWarnings` is left empty;
 * the runtime fills it from `resolveSleevesConfig`.
 */
export function decideSleeves(
  obs: SleeveObservation,
  config: ResolvedSleevesConfig,
  context: SleevesDecisionContext,
  state: SleevesState,
): SleeveDecision {
  if ("unavailable" in obs) {
    return unavailableDecision(state, obs.unavailable);
  }
  const { now } = context;
  const windowSec = config.manualWindowSec;
  const events: string[] = [];
  const n = obs.sleeves.length;

  // 1. Reset marker and sleeve count (spec § 7.7).
  const reset = state.resetMarker !== null && !sameMarker(state.resetMarker, obs.resetMarker);
  if (reset) {
    events.push(
      `reset detected (lastAugReset ${state.resetMarker?.lastAugReset} → ${obs.resetMarker.lastAugReset}, lastNodeReset ${state.resetMarker?.lastNodeReset} → ${obs.resetMarker.lastNodeReset}); every record cleared`,
    );
  } else if (state.sleeves.length > n) {
    const dropped = Array.from({ length: state.sleeves.length - n }, (_, k) => n + k);
    events.push(`records dropped for sleeves ${dropped.join(",")} (getNumSleeves ${n})`);
  }
  const records: SleeveRecord[] = Array.from({ length: n }, (_, i) =>
    reset ? EMPTY_RECORD : (state.sleeves[i] ?? EMPTY_RECORD),
  );
  const infiltratingBefore = reset ? false : state.bladeburnerInfiltrating;

  // 2. Manual state machine.
  const outside: OutsideSleeve[] = [];
  const pool: PoolSleeve[] = [];
  const fixed = new Map<number, SleeveAssignment>();
  for (const snap of obs.sleeves) {
    const i = snap.index;
    const record = records[i] ?? EMPTY_RECORD;
    if ("readError" in snap) {
      outside.push({ index: i, kind: "skipped", live: null, lastSet: record.lastSet });
      fixed.set(i, {
        sleeve: i,
        phase: "skipped",
        desired: null,
        write: null,
        reason: `unreadable: ${snap.readError}`,
      });
      continue;
    }
    const live = snap.task;
    const toManual = (window: SleeveManualWindow, why: string, event: boolean): void => {
      records[i] = { ...record, manual: window };
      outside.push({ index: i, kind: "manual", live, lastSet: record.lastSet });
      const reason = manualReason(window, now, why);
      fixed.set(i, { sleeve: i, phase: "manual", desired: null, write: null, reason });
      if (event) {
        events.push(`sleeve=${i} manual until ${iso(window.until)} (${why}; window ${windowSec}s)`);
      }
    };
    const toPool = (next: SleeveRecord, note: string | null, firstSight: boolean): void => {
      records[i] = next;
      pool.push({
        index: i,
        live,
        person: snap.person,
        augs: snap.purchasableAugs,
        record: next,
        note,
        firstSight,
      });
    };
    const window = record.manual;
    if (window !== null && windowSec > 0 && now < window.until) {
      if (live !== IDLE_TASK && live !== window.task) {
        toManual(
          openWindow(now, windowSec, live),
          `live ${live} ≠ manual task ${window.task}; window restarted`,
          true,
        );
      } else {
        toManual(window, `live ${live}`, false);
      }
      continue;
    }
    if (window !== null) {
      const why = windowSec > 0 ? "manual window expired" : "manual window disabled";
      events.push(`sleeve=${i} reclaimed (${why})`);
      toPool(
        { ...record, manual: null, lastSet: live, lastSetAt: now },
        `reclaimed (${why})`,
        false,
      );
      continue;
    }
    if (record.lastSet === null) {
      // First sight: adopt idle now; a non-idle task is adopted only if it is the desired one.
      toPool(record, null, live !== IDLE_TASK);
      continue;
    }
    if (live === IDLE_TASK) {
      // Every game-initiated stop ends in idle; never manual.
      toPool(
        record,
        live === record.lastSet ? null : `reclaimed idle (last set ${record.lastSet})`,
        false,
      );
      continue;
    }
    if (live !== record.lastSet) {
      if (windowSec > 0) {
        toManual(
          openWindow(now, windowSec, live),
          `live ${live} ≠ last set ${record.lastSet}`,
          true,
        );
      } else {
        toPool(
          record,
          `reclaimed (live ${live} ≠ last set ${record.lastSet}; manual window 0s)`,
          false,
        );
      }
      continue;
    }
    toPool(record, null, false);
  }

  // 3–4. Phase table and spend plan; a first-sight sleeve whose live task is
  // not the desired one leaves the pool for a manual window, then re-plan.
  const input = (): PlanInput => ({ obs, config, context, records, outside, infiltratingBefore });
  let result = plan(input(), pool);
  for (;;) {
    const strangers = pool.filter((sleeve) => {
      const desired = result.choices.get(sleeve.index)?.desired;
      return sleeve.firstSight && desired !== sleeve.live;
    });
    if (strangers.length === 0 || windowSec === 0) {
      break;
    }
    for (const sleeve of strangers) {
      const window = openWindow(now, windowSec, sleeve.live);
      records[sleeve.index] = { ...sleeve.record, manual: window };
      outside.push({
        index: sleeve.index,
        kind: "manual",
        live: sleeve.live,
        lastSet: sleeve.record.lastSet,
      });
      const why = `pre-existing task ${sleeve.live}`;
      fixed.set(sleeve.index, {
        sleeve: sleeve.index,
        phase: "manual",
        desired: null,
        write: null,
        reason: manualReason(window, now, why),
      });
      events.push(
        `sleeve=${sleeve.index} manual until ${iso(window.until)} (${why}; window ${windowSec}s)`,
      );
      pool.splice(pool.indexOf(sleeve), 1);
    }
    result = plan(input(), pool);
  }

  // Adoption: a first-sight sleeve already on its desired task becomes the suite's.
  for (const sleeve of pool) {
    if (sleeve.firstSight && result.choices.get(sleeve.index)?.desired === sleeve.live) {
      records[sleeve.index] = { ...sleeve.record, lastSet: sleeve.live, lastSetAt: now };
    }
  }

  const assignments: SleeveAssignment[] = obs.sleeves.map((snap) => {
    const done = fixed.get(snap.index);
    if (done !== undefined) {
      return done;
    }
    const sleeve = pool.find((candidate) => candidate.index === snap.index);
    const picked = result.choices.get(snap.index);
    if (sleeve === undefined || picked === undefined) {
      return {
        sleeve: snap.index,
        phase: "skipped",
        desired: null,
        write: null,
        reason: "no phase assigned",
      };
    }
    const write = picked.desired === sleeve.live && picked.phase !== "travel" ? null : picked.write;
    const reason = sleeve.note === null ? picked.reason : `${sleeve.note}; ${picked.reason}`;
    return { sleeve: snap.index, phase: picked.phase, desired: picked.desired, write, reason };
  });

  const liveOf = new Map(pool.map((sleeve) => [sleeve.index, sleeve.live]));
  const writers = assignments.filter((a) => a.write !== null);
  const leaving = (a: SleeveAssignment): boolean => {
    const live = liveOf.get(a.sleeve) ?? null;
    return taskFaction(live) !== null || isBladeburnerContractTask(live);
  };
  const isFactionWrite = (a: SleeveAssignment): boolean => a.write?.call === "setToFactionWork";
  const writeOrder = [
    ...writers.filter((a) => !isFactionWrite(a) && leaving(a)),
    ...writers.filter((a) => !isFactionWrite(a) && !leaving(a)),
    ...writers.filter((a) => isFactionWrite(a) && leaving(a)),
    ...writers.filter((a) => isFactionWrite(a) && !leaving(a)),
  ].map((a) => a.sleeve);

  const bladeburnerActive =
    config.phases.order.includes("bladeburner") &&
    config.phases.bladeburner.enabled &&
    obs.bladeburner.inBladeburner;
  const nextState: SleevesState = {
    resetMarker: {
      lastAugReset: obs.resetMarker.lastAugReset,
      lastNodeReset: obs.resetMarker.lastNodeReset,
    },
    sleeves: records,
    bladeburnerInfiltrating: bladeburnerActive ? result.infiltrating : false,
  };
  const allEvents = [...events, ...result.events];
  if (result.paused !== null) {
    allEvents.push(`hold: ${result.paused.reason}`);
  } else if (result.hold !== null) {
    allEvents.push(result.hold);
  }
  return {
    assignments,
    writeOrder,
    purchases: result.purchases,
    budget: { reserve: config.reserve, cap: result.cap, plannedSpend: result.spent },
    paused: result.paused,
    nextState,
    configWarnings: [],
    reason: result.paused?.reason ?? result.hold ?? result.stop ?? "ok",
    events: allEvents,
  };
}

/**
 * Apply one write's outcome to the state (spec § 7.2, § 7.6): a success
 * records the task the write produces as `lastSet`; a `false` from
 * `setToFactionWork` adds the work type to `rejectedWork[faction]`; any other
 * failure leaves the record unchanged so the next evaluation re-decides.
 */
export function recordWriteOutcome(
  state: SleevesState,
  sleeve: number,
  write: SleeveWrite,
  now: number,
  outcome: "ok" | "rejected" | "failed",
): SleevesState {
  const record = state.sleeves[sleeve];
  if (record === undefined || outcome === "failed") {
    return state;
  }
  let next: SleeveRecord;
  if (outcome === "ok") {
    next = { ...record, lastSet: writeTaskKey(write), lastSetAt: now };
  } else if (write.call === "setToFactionWork") {
    const rejected = record.rejectedWork[write.faction] ?? [];
    next = rejected.includes(write.workType)
      ? record
      : {
          ...record,
          rejectedWork: { ...record.rejectedWork, [write.faction]: [...rejected, write.workType] },
        };
  } else {
    return state;
  }
  const sleeves = state.sleeves.map((entry, index) => (index === sleeve ? next : entry));
  return { ...state, sleeves };
}

/** The TaskKey constants a caller may compare against. */
export const SLEEVE_TASKS = {
  IDLE: IDLE_TASK,
  RECOVERY: RECOVERY_TASK,
  SYNCHRO: SYNCHRO_TASK,
  INFILTRATE: INFILTRATE_TASK,
  FIELD_ANALYSIS: FIELD_ANALYSIS_TASK,
} as const;

export { crimeTask, factionTask, gymTask };
