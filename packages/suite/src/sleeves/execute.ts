/**
 * The only writer to the game for sleeves (spec § 4.1): task setters, travel
 * and the three purchases. It carries out a `SleeveDecision` but trusts none
 * of its money or conflict arithmetic; every guard is re-checked here against
 * the observation and live game state:
 *
 * - writes follow `decision.writeOrder` (vacate-before-take, faction last),
 *   at most one per sleeve, only for pool sleeves (never manual or skipped),
 *   and only when the task actually changes;
 * - every `setToFactionWork` is pre-checked (member, not the gang faction, no
 *   other sleeve's live or decided task on it, the player's-faction limit), so
 *   the game's three conflict throws are never provoked;
 * - `setToBladeburnerAction` is never called outside Bladeburner;
 * - every travel and purchase re-reads coordination once (before the first),
 *   re-reads live money and calls `evaluateSpend` against `sleeves.reserve`,
 *   and re-checks the evaluation cap (computed here from the starting money)
 *   including the gym reservations; a $0 cost passes every money gate and the
 *   pause, a negative or non-finite cost never reaches the game (spec § 7.5);
 * - augs only for readable, non-manual sleeves at shock 0; Covenant buys only
 *   in BitNode 10 with The Covenant joined, at most one per evaluation, memory
 *   only below `memoryCap`; at most `maxBuysPerCycle` buys (travel included).
 *
 * Errors (spec § 7.6): a setter that throws or returns false is logged and the
 * sleeve is skipped (a faction `false` lands in `rejectedWork`); a purchase
 * that fails stops purchases for this evaluation. Nothing is retried, nothing
 * throws out of here.
 */
import { evaluateSpend } from "../orchestrator/budget.ts";
import { errorText, MEMORY_STEP } from "./observe.ts";
import { bestCrime, type CrimeObjective } from "./crime.ts";
import { recordWriteOutcome } from "./strategy.ts";
import { crimeTask, formatSleevesNumber as fmt, taskFaction, writeTaskKey } from "./tasks.ts";
import type {
  ResolvedSleevesConfig,
  SleeveAssignment,
  SleeveDecision,
  SleeveObservationAvailable,
  SleevePurchase,
  SleeveSnapshot,
  SleevesCoordination,
  SleevesState,
  SleeveWorkerPort,
  SleeveWrite,
  TaskKey,
} from "./types.ts";
import { GAME_CONSTANTS } from "./types.ts";

export interface SleeveExecutionContext {
  readonly obs: SleeveObservationAvailable;
  readonly now: number;
  /** The coordination the decision was made with (player's-faction limit). */
  readonly coordination: SleevesCoordination | null;
  /** Re-read `/data/status.json` coordination; called once, before the first spend. */
  readonly rereadCoordination: () => {
    readonly coordination: SleevesCoordination | null;
    readonly why: string | null;
  };
  /** Print-channel sink; lines carry their own `sleeves:` / `WARN` prefix. */
  readonly log: (line: string) => void;
}

export type SleeveWriteOutcome = "ok" | "rejected" | "failed" | "skipped";

export interface SleeveWriteResult {
  readonly sleeve: number;
  readonly call: SleeveWrite["call"];
  readonly outcome: SleeveWriteOutcome;
  readonly detail: string;
}

export interface SleevePurchaseResult {
  readonly kind: SleevePurchase["kind"];
  readonly sleeve: number | null;
  readonly what: string;
  readonly cost: number;
  readonly ok: boolean;
  readonly detail: string;
}

export interface SleeveExecution {
  /** `decision.nextState` with every write outcome applied. */
  readonly state: SleevesState;
  readonly writes: readonly SleeveWriteResult[];
  readonly purchases: readonly SleevePurchaseResult[];
  /** Live TaskKey per sleeve after the writes; `null` for an unreadable sleeve. */
  readonly liveTasks: readonly (TaskKey | null)[];
  readonly budget: { readonly reserve: number; readonly cap: number; readonly spent: number };
  /** Sleeves whose gym reservation was admitted live (counted in `budget.spent`). */
  readonly gymReservations: readonly number[];
  /**
   * The assignments as actually executed: `decision.assignments` with every
   * executor rewrite applied (a refused gym reservation or travel degrades the
   * sleeve to its best crime). Status is built from this, never from the plan.
   */
  readonly assignments: readonly SleeveAssignment[];
  /** The pause in force for spending: the live re-read's if it ran, else the plan's. */
  readonly paused: { readonly reason: string } | null;
  /**
   * The coordination snapshot `paused` was derived from. Status builds its
   * `coordination` block from this, so `paused`, `pauseReason` and
   * `coordination` always describe the same read (spec § 7.10).
   */
  readonly coordination: SleevesCoordination | null;
  /** Why positive-cost spending stopped this evaluation, if it did. */
  readonly spendStop: string | null;
}

type Readable = Extract<SleeveSnapshot, { person: unknown }>;

function readable(obs: SleeveObservationAvailable, index: number | null): Readable | null {
  if (index === null) {
    return null;
  }
  const snap = obs.sleeves.find((s) => s.index === index);
  return snap === undefined || "readError" in snap ? null : snap;
}

function callWrite(ns: SleeveWorkerPort, i: number, write: SleeveWrite): boolean {
  switch (write.call) {
    case "setToShockRecovery":
      return ns.sleeve.setToShockRecovery(i);
    case "setToSynchronize":
      return ns.sleeve.setToSynchronize(i);
    case "setToCommitCrime":
      return ns.sleeve.setToCommitCrime(i, write.crime);
    case "setToFactionWork":
      return ns.sleeve.setToFactionWork(i, write.faction, write.workType);
    case "setToGymWorkout":
      return ns.sleeve.setToGymWorkout(i, write.gym, write.stat);
    case "travel":
      return ns.sleeve.travel(i, write.city);
    case "setToBladeburnerAction":
      return ns.sleeve.setToBladeburnerAction(i, write.action);
  }
}

function writeLine(a: SleeveAssignment, write: SleeveWrite): string {
  switch (write.call) {
    case "setToGymWorkout":
      return `sleeves: sleeve=${a.sleeve} gym "${write.gym}" ${write.stat} (${a.reason})`;
    case "setToCommitCrime":
      return `sleeves: sleeve=${a.sleeve} ${a.reason}`;
    default:
      return `sleeves: sleeve=${a.sleeve} ${a.phase} ${a.desired ?? "-"} (${a.reason})`;
  }
}

function purchaseWhat(p: SleevePurchase): string {
  switch (p.kind) {
    case "aug":
      return p.aug;
    case "memory":
      return `+${MEMORY_STEP} memory (${p.tier})`;
    case "sleeve":
      return "new sleeve";
    case "travel":
      return p.city;
  }
}

/** Execute one decision. Never throws. */
export function executeSleeves(
  decision: SleeveDecision,
  ns: SleeveWorkerPort,
  config: ResolvedSleevesConfig,
  context: SleeveExecutionContext,
): SleeveExecution {
  const { obs, now, log } = context;
  let state = decision.nextState;
  const writes: SleeveWriteResult[] = [];
  const purchases: SleevePurchaseResult[] = [];

  // --- budget, computed here from the starting money (spec § 7.5) ---------
  const reserve = config.reserve;
  const spare = obs.money - reserve;
  const cap = spare > 0 ? config.maxSpendShare * spare : 0;
  const gymConst = GAME_CONSTANTS.GYMS[config.phases.gym.location];
  const reservation =
    GAME_CONSTANTS.GYM_BASE_COST_PER_SEC * gymConst.costMult * config.evalIntervalSec;
  let spent = 0;
  /**
   * Spend admitted this evaluation that the game has not charged yet (gym
   * reservations: the gym bills per second, after this evaluation). Live
   * money does not show it, so every later admission subtracts it.
   */
  let uncharged = 0;
  /** Spend the game charges at once (travel, purchases); also counted in `spent`. */
  let charged = 0;
  let buys = 0;
  let covenantBuys = 0;
  let spendStop: string | null = null;
  let purchasesStopped: string | null = null;
  let pause: string | null | undefined;
  /**
   * The one coordination snapshot `pause` was derived from (single source of
   * truth for status): the evaluation-start read (the one decideSleeves used),
   * replaced by the live re-read only when the re-read itself is the source
   * of the pause (coordination unavailable, or saving for an augmentation).
   */
  let pauseCoordination: SleevesCoordination | null = context.coordination;

  const pauseReason = (): string | null => {
    if (pause === undefined) {
      const fresh = context.rereadCoordination();
      if (fresh.coordination === null) {
        pause = `paused: coordination unavailable (${fresh.why ?? "no coordination"})`;
        pauseCoordination = null;
      } else if (fresh.coordination.savingFor !== null) {
        pause = `paused: saving for ${fresh.coordination.savingFor.name} at ${fmt(fresh.coordination.savingFor.price)}`;
        pauseCoordination = fresh.coordination;
      } else if (decision.paused !== null) {
        pause = decision.paused.reason;
      } else {
        // No pause either way: keep the evaluation-start snapshot — the exact
        // coordination decideSleeves assigned against — so status describes
        // the rep targets the decision actually considered.
        pause = null;
      }
    }
    return pause;
  };
  let abortLogged = false;

  /**
   * "ok" or the refusal reason; a refused positive cost on money grounds stops
   * positive spending. A gym reservation (`purchase: false`) is not a buy, so
   * `maxBuysPerCycle` does not apply to it; every other gate does.
   */
  const admit = (cost: number, label: string, purchase = true): "ok" | string => {
    if (purchasesStopped !== null) {
      return purchasesStopped;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      return `refuse ${label}: invalid cost ${String(cost)}`;
    }
    if (purchase && buys >= config.maxBuysPerCycle) {
      return `maxBuysPerCycle ${config.maxBuysPerCycle} reached`;
    }
    if (cost !== 0) {
      const paused = pauseReason();
      if (paused !== null) {
        if (!abortLogged) {
          abortLogged = true;
          log(`sleeves: purchase aborted — ${paused}`);
        }
        return paused;
      }
      if (spendStop !== null) {
        return spendStop;
      }
      if (spent + cost > cap) {
        spendStop = `hold: ${label} cost ${fmt(cost)} over cap (spent=${fmt(spent)}/cap=${fmt(cap)} reserve=${fmt(reserve)})`;
        return spendStop;
      }
    }
    let balance: number;
    try {
      balance = ns.getPlayer().money;
    } catch (error) {
      purchasesStopped = `getPlayer failed: ${errorText(error)}`;
      return purchasesStopped;
    }
    // Cumulative headroom (Iron Law 5): live money less every admitted but
    // uncharged reservation, and never more than the starting money less all
    // spend admitted so far (in case a charge is not yet visible live).
    const effective = Math.min(balance - uncharged, obs.money - charged - uncharged);
    const verdict = evaluateSpend({ label, balance: effective, cost, reserve });
    if (!verdict.allowed) {
      if (cost !== 0) {
        spendStop = `hold: ${verdict.reason}`;
      }
      return verdict.reason;
    }
    return "ok";
  };
  const budgetText = (): string => `spent=${fmt(spent)}/cap=${fmt(cap)} reserve=${fmt(reserve)}`;

  // --- writes (spec § 7.4.6) ---------------------------------------------
  const live = new Map<number, TaskKey | null>();
  for (const snap of obs.sleeves) {
    live.set(snap.index, "readError" in snap ? null : snap.task);
  }
  const occupant = (j: number): TaskKey | null => live.get(j) ?? state.sleeves[j]?.lastSet ?? null;
  const byIndex = new Map(decision.assignments.map((a) => [a.sleeve, a]));

  const factionConflict = (i: number, faction: string): string | null => {
    if (obs.gangReadError !== undefined) {
      return `gang faction unknown (${obs.gangReadError})`;
    }
    if (!obs.playerFactions.includes(faction)) {
      return `${faction} is not a member faction`;
    }
    if (faction === obs.gangFaction) {
      return `${faction} is the gang faction`;
    }
    if (
      faction === context.coordination?.playerFaction &&
      config.phases.faction.maxSleevesOnPlayerFaction === 0
    ) {
      return `${faction} is the player's faction (maxSleevesOnPlayerFaction 0)`;
    }
    for (const snap of obs.sleeves) {
      const j = snap.index;
      if (j === i) {
        continue;
      }
      if (taskFaction(occupant(j)) === faction) {
        return `sleeve ${j} works ${faction}`;
      }
      if (taskFaction(byIndex.get(j)?.desired ?? null) === faction) {
        return `sleeve ${j} is assigned ${faction}`;
      }
    }
    return null;
  };

  // --- gym reservations, first in spend priority (spec § 7.5 item 1) ------
  // The plan admitted them against the money and coordination it saw; here
  // each is re-admitted against the live pause, live money (`evaluateSpend`
  // on `sleeves.reserve`) and the cycle cap. A refused reservation degrades
  // the sleeve to its best crime, which is written instead (incumbent gym
  // sleeves included: a sleeve must not keep training while paused).
  const objective: CrimeObjective =
    config.phases.crime.karmaGoal !== null && obs.karma > config.phases.crime.karmaGoal
      ? "karma"
      : "money";
  /** Rewrite a sleeve whose gym or travel spend was refused to its best crime. */
  const degradeToCrime = (
    a: SleeveAssignment,
    what: "gym" | "travel",
    verdict: string,
  ): (SleeveAssignment & { readonly write: SleeveWrite }) | null => {
    const snap = readable(obs, a.sleeve);
    if (snap === null) {
      return null;
    }
    const crime = bestCrime(snap.person, objective, obs.bitNode).crime.name;
    const write: SleeveWrite = { call: "setToCommitCrime", crime };
    const reason = `crime "${crime}" (${what} skipped: ${verdict})`;
    log(`sleeves: sleeve=${a.sleeve} ${what} skipped: ${verdict}`);
    const next = { ...a, phase: "crime" as const, desired: crimeTask(crime), write, reason };
    byIndex.set(a.sleeve, next);
    return next;
  };
  const degraded: number[] = [];
  const gymReservations: number[] = [];
  for (const a of [...decision.assignments].sort((x, y) => x.sleeve - y.sleeve)) {
    if (a.phase === "manual" || a.phase === "skipped") {
      continue; // never written, never trained by the suite
    }
    if (a.phase !== "gym" && a.write?.call !== "setToGymWorkout") {
      continue;
    }
    const verdict = admit(reservation, `gym reservation sleeve=${a.sleeve}`, false);
    if (verdict === "ok") {
      spent += reservation;
      uncharged += reservation;
      gymReservations.push(a.sleeve);
      continue;
    }
    if (degradeToCrime(a, "gym", verdict) !== null && !decision.writeOrder.includes(a.sleeve)) {
      degraded.push(a.sleeve);
    }
  }
  // Degraded sleeves are non-faction writes: they go before the faction writes.
  const firstFaction = decision.writeOrder.findIndex(
    (i) => byIndex.get(i)?.write?.call === "setToFactionWork",
  );
  const writeOrder =
    firstFaction < 0
      ? [...decision.writeOrder, ...degraded]
      : [
          ...decision.writeOrder.slice(0, firstFaction),
          ...degraded,
          ...decision.writeOrder.slice(firstFaction),
        ];

  const written = new Set<number>();
  const skip = (a: SleeveAssignment, write: SleeveWrite, why: string): void => {
    writes.push({ sleeve: a.sleeve, call: write.call, outcome: "skipped", detail: why });
    log(`sleeves: sleeve=${a.sleeve} ${write.call} skipped: ${why}`);
  };
  for (const i of writeOrder) {
    const planned = byIndex.get(i);
    const plannedWrite = planned?.write ?? null;
    if (planned === undefined || plannedWrite === null || written.has(i)) {
      continue;
    }
    const current = live.get(i);
    if (
      planned.phase === "manual" ||
      planned.phase === "skipped" ||
      current === undefined ||
      current === null
    ) {
      skip(planned, plannedWrite, `sleeve is ${current === null ? "unreadable" : planned.phase}`);
      continue;
    }
    if (plannedWrite.call !== "travel" && writeTaskKey(plannedWrite) === current) {
      continue;
    }
    if (plannedWrite.call === "setToFactionWork") {
      const conflict = factionConflict(i, plannedWrite.faction);
      if (conflict !== null) {
        skip(planned, plannedWrite, `faction conflict: ${conflict}`);
        continue;
      }
    }
    if (plannedWrite.call === "setToBladeburnerAction" && !obs.bladeburner.inBladeburner) {
      skip(planned, plannedWrite, "not in Bladeburner");
      continue;
    }
    let effective: { readonly a: SleeveAssignment; readonly write: SleeveWrite } = {
      a: planned,
      write: plannedWrite,
    };
    if (plannedWrite.call === "travel") {
      const verdict = admit(GAME_CONSTANTS.TRAVEL_COST, `travel sleeve=${i}`);
      if (verdict !== "ok") {
        // The travel was for the gym: a sleeve that cannot travel commits its
        // best crime instead (spec § 7.4.5), still as its single write.
        const crimeA = degradeToCrime(planned, "travel", verdict);
        if (crimeA === null) {
          skip(planned, plannedWrite, verdict);
          continue;
        }
        if (writeTaskKey(crimeA.write) === current) {
          continue;
        }
        effective = { a: crimeA, write: crimeA.write };
      }
    }
    const { a, write } = effective;
    written.add(i);
    let result: boolean;
    try {
      result = callWrite(ns, i, write);
    } catch (error) {
      const detail = errorText(error);
      writes.push({ sleeve: i, call: write.call, outcome: "failed", detail });
      log(`WARN sleeves: ${write.call} sleeve=${i} failed: ${detail}`);
      if (write.call === "travel") {
        purchases.push({
          kind: "travel",
          sleeve: i,
          what: write.city,
          cost: GAME_CONSTANTS.TRAVEL_COST,
          ok: false,
          detail,
        });
        purchasesStopped ??= `travel failed: ${detail}`;
      }
      continue;
    }
    if (!result) {
      const outcome = write.call === "setToFactionWork" ? "rejected" : "failed";
      const detail = "returned false";
      writes.push({ sleeve: i, call: write.call, outcome, detail });
      log(`WARN sleeves: ${write.call} sleeve=${i} failed: ${detail}`);
      state = recordWriteOutcome(state, i, write, now, outcome);
      if (write.call === "travel") {
        purchases.push({
          kind: "travel",
          sleeve: i,
          what: write.city,
          cost: GAME_CONSTANTS.TRAVEL_COST,
          ok: false,
          detail,
        });
        purchasesStopped ??= `travel failed: ${detail}`;
      }
      continue;
    }
    state = recordWriteOutcome(state, i, write, now, "ok");
    live.set(i, writeTaskKey(write));
    writes.push({ sleeve: i, call: write.call, outcome: "ok", detail: "" });
    if (write.call === "travel") {
      spent += GAME_CONSTANTS.TRAVEL_COST;
      charged += GAME_CONSTANTS.TRAVEL_COST;
      buys += 1;
      purchases.push({
        kind: "travel",
        sleeve: i,
        what: write.city,
        cost: GAME_CONSTANTS.TRAVEL_COST,
        ok: true,
        detail: "",
      });
      log(`${writeLine(a, write)} cost=${fmt(GAME_CONSTANTS.TRAVEL_COST)} ${budgetText()}`);
    } else {
      log(writeLine(a, write));
    }
  }

  // --- purchases (spec § 7.5) ---------------------------------------------
  const covenantOpen =
    config.covenant.enabled && obs.bitNode === GAME_CONSTANTS.SLEEVE_BITNODE && obs.covenantMember;
  const augsBought = new Set<string>();
  for (const p of decision.purchases) {
    if (p.kind === "travel") {
      continue; // executed with the sleeve's write above
    }
    const sleeve = p.kind === "sleeve" ? null : p.sleeve;
    const what = purchaseWhat(p);
    const label = p.kind === "sleeve" ? "buy sleeve" : `buy ${p.kind} "${what}" sleeve=${sleeve}`;
    // The price is the observed one, never the plan's (costs are fixed within an evaluation).
    let cost: number | null = null;
    let gate: string | null = null;
    if (p.kind === "aug") {
      const snap = readable(obs, sleeve);
      const key = `${p.sleeve}:${p.aug}`;
      cost = snap?.purchasableAugs?.find((aug) => aug.name === p.aug)?.cost ?? null;
      if (!config.augs.enabled) gate = "augs disabled";
      else if (snap === null) gate = "sleeve unreadable";
      else if (snap.person.shock !== 0) gate = `shock ${fmt(snap.person.shock)} > 0`;
      else if (byIndex.get(p.sleeve)?.phase === "manual") gate = "sleeve in a manual window";
      else if (cost === null) gate = "aug not offered for this sleeve";
      else if (augsBought.has(key)) gate = "already bought this evaluation";
      else augsBought.add(key);
    } else {
      cost =
        p.kind === "sleeve" ? obs.sleeveCost : (readable(obs, sleeve)?.memoryUpgradeCost ?? null);
      if (!covenantOpen) gate = "Covenant buys need BitNode 10 and The Covenant";
      else if (covenantBuys >= 1) gate = "one Covenant buy per evaluation";
      else if (p.kind === "sleeve" && !config.covenant.buySleeves) gate = "buySleeves is off";
      else if (p.kind === "memory") {
        const snap = readable(obs, sleeve);
        if (snap === null) gate = "sleeve unreadable";
        else if (snap.person.memory >= config.covenant.memoryCap) {
          gate = `memory ${snap.person.memory} ≥ cap ${config.covenant.memoryCap}`;
        }
      }
      if (gate === null && cost === null) gate = "cost unknown";
    }
    if (gate !== null) {
      log(`sleeves: ${label} refused: ${gate}`);
      continue;
    }
    if (p.kind !== "aug") {
      // Strict (spec § 7.5): the evaluation's one Covenant buy is used up by
      // the first candidate, whether it is bought, refused or fails.
      covenantBuys += 1;
    }
    const price = cost ?? Number.NaN;
    const verdict = admit(price, label);
    if (verdict !== "ok") {
      if (!verdict.startsWith("paused:")) {
        log(`sleeves: ${label} not bought: ${verdict}`);
      }
      continue;
    }
    let ok: boolean;
    let detail = "";
    try {
      if (p.kind === "aug") {
        ok = ns.sleeve.purchaseSleeveAug(p.sleeve, p.aug);
        detail = ok ? "" : "returned false";
      } else {
        const result =
          p.kind === "memory"
            ? ns.sleeve.upgradeMemory(p.sleeve, MEMORY_STEP)
            : ns.sleeve.purchaseSleeve();
        ok = result.success;
        detail = ok ? "" : (result.message ?? "success: false");
      }
    } catch (error) {
      ok = false;
      detail = errorText(error);
    }
    purchases.push({ kind: p.kind, sleeve, what, cost: price, ok, detail });
    if (!ok) {
      log(`WARN sleeves: ${label} failed: ${detail}; purchases stop for this evaluation`);
      purchasesStopped = `${label} failed`;
      continue;
    }
    spent += price;
    charged += price;
    buys += 1;
    log(
      `sleeves: ${p.kind === "sleeve" ? "buy sleeve" : `buy ${p.kind} "${what}" sleeve=${sleeve}`} cost=${fmt(price)} ${budgetText()}`,
    );
  }

  return {
    state,
    writes,
    purchases,
    liveTasks: obs.sleeves.map((snap) => live.get(snap.index) ?? null),
    budget: { reserve, cap, spent },
    gymReservations,
    assignments: [...byIndex.values()].sort((x, y) => x.sleeve - y.sleeve),
    paused: typeof pause === "string" ? { reason: pause } : decision.paused,
    coordination: pauseCoordination,
    spendStop: purchasesStopped ?? spendStop,
  };
}
