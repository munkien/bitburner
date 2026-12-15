/**
 * The fake NS sleeve world (spec § 13): `ns.sleeve`, the two `ns.bladeburner`
 * and two `ns.gang` members the sleeves worker reads, and `getResetInfo`.
 *
 * Faithful to the pinned v3.0.1 source
 * (`/home/munkien/.local/share/bitburner-src-3.0.1/src`); each rule cites its
 * line. Paths are relative to that tree. The fake never filters, forgives or
 * defaults past a real game failure: the access throw, the BN10-only Covenant
 * throws, the three `setToFactionWork` throws, travel idling the sleeve and the
 * unfiltered aug list are all modelled, because a permissive fake would hide
 * the failure paths the suite must handle.
 *
 * Deliberately not modelled (no consumer in this run): faction reputation and
 * faction/Bladeburner work exp, Bladeburner action progress and natural
 * contract-count growth, intelligence exp, BitNode skill multipliers, the
 * exp a sleeve shares with the player, and BN12's level-dependent crime
 * multipliers. `getTask` omits the `nextCompletion` promise.
 */
import {
  GAME_CONSTANTS as G,
  type AugmentPair,
  type BladeburnerContractName,
  type CrimeConstant,
  type FactionWorkType,
  type GymStat,
  type PurchaseResult,
  type SleevePerson,
  type SleeveSkills,
  type SleeveTask,
  type TaskKey,
} from "../sleeves/types.ts";
import type { FixtureSleeve, FixtureSleeveFaction, FixtureSleeveWorld } from "./fixtures.ts";
import { calculateExp, calculateSkill } from "./gameRules.ts";
import { N } from "./numbers.ts";

/** Live counters for the sleeves scenarios (spec § 13 item 7). */
export interface SleeveCounters {
  /** Every `ns.sleeve.*` call, including ones that throw. */
  sleeveCalls: number;
  /** Task setters (`setTo*`) and `travel`. */
  sleeveWrites: number;
  /** `purchaseSleeveAug`, `purchaseSleeve` and `upgradeMemory` calls. */
  sleevePurchases: number;
  /** Game-rule throws from `setToFactionWork` (not injected faults). */
  factionWorkThrows: number;
}

/** One sleeve task write, recorded with the live result. */
export interface SleeveWriteRecord {
  at: number;
  sleeve: number;
  call: string;
  args: unknown[];
  result: unknown;
}

/** A forced throw for error-resilience tests. `sleeve` matches the first argument. */
export interface SleeveFault {
  /** Member name, e.g. `getTask` or `bladeburner.getActionCountRemaining`. */
  method: string;
  sleeve?: number;
  message?: string;
  /** How many matching calls throw; default 1. */
  times?: number;
}

export interface SleeveWorldDeps {
  now(): number;
  money(): number;
  lose(amount: number): void;
  gain(amount: number): void;
  /** Membership the singularity side of the fake knows about (joined factions). */
  singularityMembers(): readonly string[];
  /** Faction names the singularity side of the fake knows about. */
  singularityFactions(): readonly string[];
  /** Record a real spend in the fake's purchase log (money already moved). */
  recordPurchase(method: string, what: string, cost: number): void;
  counters: SleeveCounters;
}

type SkillName = Exclude<keyof SleeveSkills, "intelligence">;
const SKILLS: readonly SkillName[] = [
  "hacking",
  "strength",
  "defense",
  "dexterity",
  "agility",
  "charisma",
];

/** v3.0.1 `defaultMultipliers()` keys (`PersonObjects/Multipliers.ts:35-69`), all 1. */
const MULTIPLIER_NAMES: readonly string[] = [
  "hacking_chance",
  "hacking_speed",
  "hacking_money",
  "hacking_grow",
  "hacking",
  "hacking_exp",
  "strength",
  "strength_exp",
  "defense",
  "defense_exp",
  "dexterity",
  "dexterity_exp",
  "agility",
  "agility_exp",
  "charisma",
  "charisma_exp",
  "hacknet_node_money",
  "hacknet_node_purchase_cost",
  "hacknet_node_ram_cost",
  "hacknet_node_core_cost",
  "hacknet_node_level_cost",
  "company_rep",
  "faction_rep",
  "work_money",
  "crime_success",
  "crime_money",
  "dnet_money",
  "bladeburner_max_stamina",
  "bladeburner_stamina_gain",
  "bladeburner_analysis",
  "bladeburner_success_chance",
];

/** `Bladeburner/Enums.ts:8-21` sleeve actions; "Incite Violence" is excluded for sleeves. */
const GENERAL_ACTIONS: readonly string[] = [
  "Training",
  "Field Analysis",
  "Recruitment",
  "Diplomacy",
  "Hyperbolic Regeneration Chamber",
];
const INFILTRATE = "Infiltrate Synthoids";
const SUPPORT = "Support main sleeve";
const TAKE_ON_CONTRACTS = "Take on contracts";
const FACTION_WORK_TYPES: readonly FactionWorkType[] = ["hacking", "field", "security"];
const GYM_STATS = G.GYM_STATS as Readonly<Record<string, SkillName>>;

type LiveTask =
  | { type: "RECOVERY" }
  | { type: "SYNCHRO" }
  | { type: "SUPPORT" }
  | { type: "INFILTRATE"; cyclesWorked: number }
  | { type: "CRIME"; crimeType: string; cyclesWorked: number; tasksCompleted: number }
  | { type: "FACTION"; factionName: string; factionWorkType: string }
  | { type: "CLASS"; classType: string; location: string }
  | { type: "COMPANY"; companyName: string }
  | {
      type: "BLADEBURNER";
      actionType: "General" | "Contracts";
      actionName: string;
      cyclesWorked: number;
      tasksCompleted: number;
    };

interface SleeveState {
  shock: number;
  sync: number;
  memory: number;
  city: string;
  exp: Record<SkillName, number>;
  intelligence: number;
  mults: Record<string, number>;
  augmentations: string[];
  purchasable: AugmentPair[];
  task: LiveTask | null;
}

interface WorldState {
  bitNode: number;
  sourceFile2: number;
  sourceFile3: number;
  sourceFile6: number;
  sourceFile7: number;
  sourceFile10: number;
  sourceFile10Override: number | undefined;
  covenantMember: boolean;
  covenantSleevesBought: number;
  inBladeburner: boolean;
  contractCounts: Record<BladeburnerContractName, number> | undefined;
  gangFaction: string | null;
  karma: number;
  factions: FixtureSleeveFaction[];
  lastAugReset: number;
  lastNodeReset: number;
  sleeves: SleeveState[];
}

/** The harness's own TaskKey writer (spec § 6.3), independent of `sleeves/tasks.ts`. */
export function fakeTaskKey(task: SleeveTask | LiveTask | null): TaskKey {
  if (task === null) {
    return "IDLE";
  }
  switch (task.type) {
    case "CRIME":
      return `CRIME:${task.crimeType}`;
    case "FACTION":
      return `FACTION:${task.factionName}:${task.factionWorkType}`;
    case "CLASS":
      return `CLASS:${task.location}:${task.classType}`;
    case "COMPANY":
      return `COMPANY:${task.companyName}`;
    case "BLADEBURNER":
      return `BLADEBURNER:${task.actionType}:${task.actionName}`;
    default:
      return task.type;
  }
}

/** Parse a TaskKey into a fresh live task (progress fields at 0). Throws on a malformed key. */
function parseTaskKey(key: TaskKey): LiveTask | null {
  if (key === "IDLE") {
    return null;
  }
  if (key === "RECOVERY" || key === "SYNCHRO" || key === "SUPPORT") {
    return { type: key };
  }
  if (key === "INFILTRATE") {
    return { type: "INFILTRATE", cyclesWorked: N.zero };
  }
  const colon = key.indexOf(":");
  const kind = colon < N.zero ? key : key.slice(N.zero, colon);
  const rest = colon < N.zero ? "" : key.slice(colon + N.one);
  const lastColon = rest.lastIndexOf(":");
  const head = rest.slice(N.zero, lastColon);
  const tail = rest.slice(lastColon + N.one);
  switch (kind) {
    case "CRIME":
      if (rest !== "") {
        return {
          type: "CRIME",
          crimeType: rest,
          cyclesWorked: N.zero,
          tasksCompleted: N.zero,
        };
      }
      break;
    case "COMPANY":
      if (rest !== "") {
        return { type: "COMPANY", companyName: rest };
      }
      break;
    case "FACTION":
      if (lastColon > N.zero) {
        return { type: "FACTION", factionName: head, factionWorkType: tail };
      }
      break;
    case "CLASS":
      if (lastColon > N.zero) {
        return { type: "CLASS", location: head, classType: tail };
      }
      break;
    case "BLADEBURNER":
      if (lastColon > N.zero && (head === "General" || head === "Contracts")) {
        return {
          type: "BLADEBURNER",
          actionType: head,
          actionName: tail,
          cyclesWorked: N.zero,
          tasksCompleted: N.zero,
        };
      }
      break;
  }
  throw new Error(`fake sleeve world: malformed TaskKey ${JSON.stringify(key)}`);
}

/** `PersonObjects/formulas/intelligence.ts:1-3`. */
function intBonus(intelligence: number, weight: number): number {
  return N.one + (weight * Math.pow(intelligence, G.INT_BONUS_EXPONENT)) / G.INT_BONUS_DIVISOR;
}

/** Deterministic mulberry32 PRNG in [0, 1). */
function createRng(seed: number): () => number {
  let a = seed >>> N.zero;
  return () => {
    a = (a + N.mulberryIncrement) >>> N.zero;
    let t = a;
    t = Math.imul(t ^ (t >>> N.mulberryShiftA), t | N.one);
    t ^= t + Math.imul(t ^ (t >>> N.mulberryShiftB), t | N.mulberryOr);
    return ((t ^ (t >>> N.mulberryShiftC)) >>> N.zero) / N.uint32Range;
  };
}

const crimeByName = (name: string): CrimeConstant | undefined =>
  (G.crimes as readonly CrimeConstant[]).find((crime) => crime.name === name);

/**
 * The harness's transcription of `Crime.successRate` (`Crime/Crime.ts:120-136`):
 * `(Σ w·skill + 0.025·int) / 975 / difficulty × crime_success × BN rate ×
 * intBonus(int, 1)`, capped at 1. Exported so a fidelity test can pin it.
 */
export function fakeCrimeSuccess(
  skills: SleeveSkills,
  mults: Readonly<Record<string, number>>,
  crimeName: string,
  bitNode: number,
): number {
  const crime = crimeByName(crimeName);
  if (crime === undefined) {
    throw new Error(`fake sleeve world: unknown crime ${crimeName}`);
  }
  let chance = G.INT_CRIME_WEIGHT * skills.intelligence;
  for (const skill of SKILLS) {
    chance += crime.weights[skill] * skills[skill];
  }
  chance /= G.MAX_SKILL_LEVEL;
  chance /= crime.difficulty;
  chance *= mults["crime_success"] ?? N.one;
  chance *= G.BN_CRIME_SUCCESS_RATE[bitNode] ?? G.DEFAULT_CRIME_SUCCESS_RATE;
  chance *= intBonus(skills.intelligence, N.one);
  return Math.min(chance, N.one);
}

export function createSleeveWorld(seed: FixtureSleeveWorld | undefined, deps: SleeveWorldDeps) {
  const counters = deps.counters;
  const writes: SleeveWriteRecord[] = [];
  const faults: (SleeveFault & { remaining: number })[] = [];
  /** Every aug name any sleeve could list: the fake's slice of `AugmentationName`. */
  const knownAugs = new Set<string>();
  let rng = createRng(seed?.rngSeed ?? N.sleeveRngSeed);

  const newSleeve = (spec: FixtureSleeve): SleeveState => {
    const mults: Record<string, number> = {};
    for (const name of MULTIPLIER_NAMES) {
      mults[name] = N.one;
    }
    for (const [name, value] of Object.entries(spec.mults ?? {})) {
      if (value !== undefined) {
        mults[name] = value;
      }
    }
    const exp = {} as Record<SkillName, number>;
    for (const skill of SKILLS) {
      exp[skill] = expForLevel(spec.skills?.[skill] ?? N.one, mults[skill] ?? N.one);
    }
    for (const aug of spec.purchasableAugs ?? []) {
      knownAugs.add(aug.name);
    }
    const task =
      spec.task !== undefined
        ? parseTaskKey(spec.task)
        : spec.shock > N.zero
          ? ({ type: "RECOVERY" } as const)
          : null;
    return {
      shock: spec.shock,
      sync: spec.sync ?? G.START_SYNC,
      memory: spec.memory ?? N.one,
      city: spec.city ?? G.START_CITY,
      exp,
      intelligence: spec.skills?.intelligence ?? N.zero,
      mults,
      augmentations: [],
      purchasable: (spec.purchasableAugs ?? []).map((aug) => ({ ...aug })),
      task,
    };
  };

  const world: WorldState = {
    bitNode: seed?.bitNode ?? N.one,
    sourceFile2: seed?.sourceFile2 ?? N.zero,
    sourceFile3: seed?.sourceFile3 ?? N.zero,
    sourceFile6: seed?.sourceFile6 ?? N.zero,
    sourceFile7: seed?.sourceFile7 ?? N.zero,
    sourceFile10: seed?.sourceFile10 ?? N.zero,
    sourceFile10Override: seed?.sourceFile10Override,
    covenantMember: seed?.covenantMember ?? false,
    covenantSleevesBought: seed?.covenantSleevesBought ?? N.zero,
    inBladeburner: seed?.inBladeburner ?? false,
    contractCounts: seed?.contractCounts === undefined ? undefined : { ...seed.contractCounts },
    gangFaction: seed?.gangFaction ?? null,
    karma: seed?.karma ?? N.zero,
    factions: (seed?.factions ?? []).map((f) => ({ ...f, offers: [...f.offers] })),
    lastAugReset: seed?.lastAugReset ?? deps.now(),
    lastNodeReset: seed?.lastNodeReset ?? deps.now(),
    sleeves: [],
  };
  world.sleeves = (seed?.sleeves ?? []).map(newSleeve);

  // --- derived reads -------------------------------------------------------

  /** Active SF10 level: a BitNode-option override beats the owned level (`PlayerObjectGeneralMethods.ts:615-620`). */
  const activeSf10 = (): number => world.sourceFile10Override ?? world.sourceFile10;
  const skillOf = (s: SleeveState, skill: SkillName): number =>
    calculateSkill(s.exp[skill], s.mults[skill] ?? N.one);
  const skillsOf = (s: SleeveState): SleeveSkills => ({
    hacking: skillOf(s, "hacking"),
    strength: skillOf(s, "strength"),
    defense: skillOf(s, "defense"),
    dexterity: skillOf(s, "dexterity"),
    agility: skillOf(s, "agility"),
    charisma: skillOf(s, "charisma"),
    intelligence: s.intelligence,
  });
  const memberFactions = (): string[] => {
    const names = new Set<string>(deps.singularityMembers());
    for (const f of world.factions) {
      if (f.member) {
        names.add(f.name);
      }
    }
    if (world.covenantMember) {
      names.add(G.COVENANT_FACTION);
    }
    return [...names];
  };
  const isKnownFaction = (name: string): boolean =>
    name === G.COVENANT_FACTION ||
    world.factions.some((f) => f.name === name) ||
    deps.singularityFactions().includes(name);

  // --- game-rule guards ----------------------------------------------------

  const fail = (fn: string, message: string): never => {
    throw new Error(`sleeve.${fn}: ${message}`);
  };
  /** `NetscriptFunctions/Sleeve.ts:51-58` (`canAccessBitNodeFeature(10)`). */
  const checkAccess = (fn: string): void => {
    if (world.bitNode !== G.SLEEVE_BITNODE && activeSf10() <= N.zero) {
      fail(
        fn,
        "You do not have access to the Sleeve API. This is either because you are not in BitNode-10 or because you do not have Source-File 10.",
      );
    }
  };
  /** `NetscriptFunctions/Sleeve.ts:24-28` (`checkBitNodeRequirement`). */
  const checkBitNode = (fn: string): void => {
    if (world.bitNode !== G.SLEEVE_BITNODE) {
      fail(fn, "You must be in BitNode 10 to use this API.");
    }
  };
  /** `helpers.integer` then `checkSleeveNumber` (`NetscriptFunctions/Sleeve.ts:60-66`). */
  const sleeveAt = (fn: string, n: unknown): SleeveState => {
    if (typeof n !== "number" || !Number.isInteger(n)) {
      fail(fn, `sleeveNumber: ${String(n)} is not an integer.`);
    }
    const index = n as number;
    const s = world.sleeves[index];
    if (index < N.zero || s === undefined) {
      fail(fn, `Invalid sleeve number: ${index}`);
    }
    return s as SleeveState;
  };
  /** `helpers.positiveInteger`. */
  const positiveInteger = (fn: string, name: string, value: unknown): number => {
    if (typeof value !== "number" || !Number.isInteger(value) || value <= N.zero) {
      fail(fn, `${name}: ${String(value)} is not a positive integer.`);
    }
    return value as number;
  };
  /** `getEnumHelper(...).nsGetMember`: an unknown enum string throws. */
  const enumMember = <T extends string>(
    fn: string,
    name: string,
    value: unknown,
    allowed: readonly T[],
  ): T => {
    if (typeof value !== "string" || !allowed.includes(value as T)) {
      fail(fn, `${name}: ${JSON.stringify(value)} is not a valid ${name}.`);
    }
    return value as T;
  };

  /** Counted, fault-injectable call wrapper. */
  const call = <R>(fn: string, args: unknown[], body: () => R, sleeveCall = true): R => {
    if (sleeveCall) {
      counters.sleeveCalls += N.one;
    }
    const fault = faults.find(
      (f) =>
        f.remaining > N.zero &&
        f.method === fn &&
        (f.sleeve === undefined || f.sleeve === args[N.zero]),
    );
    if (fault !== undefined) {
      fault.remaining -= N.one;
      throw new Error(fault.message ?? `injected fault: ${fn}(${args.map(String).join(", ")})`);
    }
    return body();
  };
  const write = <R>(fn: string, args: unknown[], body: () => R): R =>
    call(fn, args, () => {
      counters.sleeveWrites += N.one;
      const result = body();
      writes.push({
        at: deps.now(),
        sleeve: args[N.zero] as number,
        call: fn,
        args: [...args],
        result,
      });
      return result;
    });

  /** `Sleeve.ts(person):215-225`: an installed aug resets the sleeve's exp to 0. */
  const resetExp = (s: SleeveState): void => {
    for (const skill of SKILLS) {
      s.exp[skill] = N.zero;
    }
  };

  /** `Sleeve.ts(person):198-213`. */
  const memoryCost = (s: SleeveState, amount: number): number => {
    if (!Number.isInteger(amount) || amount < N.zero || s.memory + amount > G.MAX_MEMORY) {
      return Number.POSITIVE_INFINITY;
    }
    let total = N.zero;
    for (let k = N.zero; k < amount; k += N.one) {
      total += Math.pow(G.MEMORY_COST_GROWTH, s.memory - N.one + k);
    }
    return total * G.MEMORY_BASE_COST;
  };

  /** `SleeveCovenantPurchases.tsx:13-27`. */
  const sleeveCost = (): number =>
    world.covenantSleevesBought >= G.MAX_SLEEVES_FROM_COVENANT
      ? Number.POSITIVE_INFINITY
      : Math.pow(G.SLEEVE_COST_GROWTH, world.covenantSleevesBought) * G.SLEEVE_BASE_COST;

  const otherSleeveOn = (self: SleeveState, matches: (task: LiveTask) => boolean): number =>
    world.sleeves.findIndex(
      (other) => other !== self && other.task !== null && matches(other.task),
    );

  // --- ns.sleeve -----------------------------------------------------------

  const sleeve = {
    getNumSleeves: (): number =>
      call("getNumSleeves", [], () => {
        checkAccess("getNumSleeves");
        return world.sleeves.length;
      }),
    getSleeve: (n: number): SleevePerson =>
      call("getSleeve", [n], () => {
        checkAccess("getSleeve");
        const s = sleeveAt("getSleeve", n);
        const skills = skillsOf(s);
        const maxHp = Math.floor(G.PERSON_BASE_HP + skills.defense / G.HP_DEFENSE_DIVISOR);
        return structuredClone({
          hp: { current: maxHp, max: maxHp },
          skills,
          exp: { ...s.exp, intelligence: N.zero },
          mults: s.mults as SleevePerson["mults"],
          city: s.city,
          shock: s.shock,
          sync: s.sync,
          memory: s.memory,
          storedCycles: N.zero,
        });
      }),
    /** `NetscriptFunctions/Sleeve.ts:184-192`: `null` when idle, else `APICopy`. */
    getTask: (n: number): SleeveTask | null =>
      call("getTask", [n], () => {
        checkAccess("getTask");
        const task = sleeveAt("getTask", n).task;
        if (task === null) {
          return null;
        }
        switch (task.type) {
          case "CRIME": {
            const crime = crimeByName(task.crimeType);
            return {
              ...task,
              cyclesNeeded: (crime?.timeMs ?? N.zero) / G.MILLI_PER_CYCLE,
            };
          }
          case "INFILTRATE":
            return { ...task, cyclesNeeded: G.INFILTRATE_MS / G.MILLI_PER_CYCLE };
          case "BLADEBURNER":
            // The game derives this from the action's time; the fake does not model it.
            return { ...task, cyclesNeeded: Number.POSITIVE_INFINITY };
          default:
            return { ...task } as SleeveTask;
        }
      }),
    setToShockRecovery: (n: number): boolean =>
      write("setToShockRecovery", [n], () => {
        checkAccess("setToShockRecovery");
        sleeveAt("setToShockRecovery", n).task = { type: "RECOVERY" };
        return true;
      }),
    setToSynchronize: (n: number): boolean =>
      write("setToSynchronize", [n], () => {
        checkAccess("setToSynchronize");
        sleeveAt("setToSynchronize", n).task = { type: "SYNCHRO" };
        return true;
      }),
    /** `NetscriptFunctions/Sleeve.ts:91-99`: an unknown crime throws; no city or stat check. */
    setToCommitCrime: (n: number, crimeType: string): boolean =>
      write("setToCommitCrime", [n, crimeType], () => {
        const name = enumMember(
          "setToCommitCrime",
          "crimeType",
          crimeType,
          G.crimes.map((crime) => crime.name),
        );
        checkAccess("setToCommitCrime");
        sleeveAt("setToCommitCrime", n).task = {
          type: "CRIME",
          crimeType: name,
          cyclesWorked: N.zero,
          tasksCompleted: N.zero,
        };
        return true;
      }),
    /**
     * `NetscriptFunctions/Sleeve.ts:141-174` throws for a non-member, a faction
     * another sleeve works and the gang faction; `Sleeve.ts(person):418-442`
     * returns false for a work type the faction does not offer.
     */
    setToFactionWork: (n: number, factionName: string, workType: string): boolean =>
      write("setToFactionWork", [n, factionName, workType], () => {
        const fn = "setToFactionWork";
        try {
          if (typeof factionName !== "string" || !isKnownFaction(factionName)) {
            fail(fn, `factionName: ${JSON.stringify(factionName)} is not a valid FactionName.`);
          }
          const type = enumMember(fn, "factionWorkType", workType, FACTION_WORK_TYPES);
          checkAccess(fn);
          const self = sleeveAt(fn, n);
          if (!memberFactions().includes(factionName)) {
            fail(fn, `Cannot work for faction ${factionName} without being a member.`);
          }
          const other = otherSleeveOn(
            self,
            (task) => task.type === "FACTION" && task.factionName === factionName,
          );
          if (other >= N.zero) {
            fail(
              fn,
              `Sleeve ${n} cannot work for faction ${factionName} because Sleeve ${other} is already working for them.`,
            );
          }
          if (world.gangFaction === factionName) {
            fail(
              fn,
              `Sleeve ${n} cannot work for faction ${factionName} because you have started a gang with them.`,
            );
          }
          const offers = world.factions.find((f) => f.name === factionName)?.offers ?? [];
          if (!offers.includes(type)) {
            return false;
          }
          self.task = { type: "FACTION", factionName, factionWorkType: type };
          return true;
        } catch (error) {
          counters.factionWorkThrows += N.one;
          throw error;
        }
      }),
    /** `Sleeve.ts(person):445-485`: false for an unknown gym or the wrong city. */
    setToGymWorkout: (n: number, gymName: string, stat: string): boolean =>
      write("setToGymWorkout", [n, gymName, stat], () => {
        const fn = "setToGymWorkout";
        if (typeof gymName !== "string") {
          fail(fn, `gymName: ${String(gymName)} is not a string.`);
        }
        const gymStat = enumMember<GymStat>(fn, "stat", stat, ["str", "def", "dex", "agi"]);
        checkAccess(fn);
        const self = sleeveAt(fn, n);
        const gym = (G.GYMS as Readonly<Record<string, { city: string }>>)[gymName];
        if (gym === undefined || self.city !== gym.city) {
          return false;
        }
        self.task = { type: "CLASS", classType: gymStat, location: gymName };
        return true;
      }),
    /**
     * `NetscriptFunctions/Sleeve.ts:108-118`, `Person.ts:243-252`,
     * `Sleeve.ts(person):542-548`: charges `TravelCost` and idles the sleeve.
     */
    travel: (n: number, city: string): boolean =>
      write("travel", [n, city], () => {
        const target = enumMember("travel", "cityName", city, G.CITIES);
        checkAccess("travel");
        const self = sleeveAt("travel", n);
        if (deps.money() < G.TRAVEL_COST) {
          return false;
        }
        deps.lose(G.TRAVEL_COST);
        deps.recordPurchase("sleeve.travel", `sleeve ${n} → ${target}`, G.TRAVEL_COST);
        self.city = target;
        self.task = null;
        return true;
      }),
    /** `NetscriptFunctions/Sleeve.ts:271-303`, `Sleeve.ts(person):487-540`. */
    setToBladeburnerAction: (n: number, action: string, contract?: string): boolean =>
      write("setToBladeburnerAction", [n, action, contract], () => {
        const fn = "setToBladeburnerAction";
        if (typeof action !== "string") {
          fail(fn, `action: ${String(action)} is not a string.`);
        }
        checkAccess(fn);
        const self = sleeveAt(fn, n);
        if (!world.inBladeburner) {
          return false;
        }
        if (action === TAKE_ON_CONTRACTS) {
          const name = enumMember(fn, "contract", contract, G.BLADEBURNER_CONTRACTS);
          const other = otherSleeveOn(
            self,
            (task) => task.type === "BLADEBURNER" && task.actionName === name,
          );
          if (other >= N.zero) {
            fail(
              fn,
              `Sleeve ${n} cannot take on contracts because Sleeve ${other} is already performing that action.`,
            );
          }
          if ((world.contractCounts?.[name] ?? N.zero) < N.one) {
            return false;
          }
          self.task = {
            type: "BLADEBURNER",
            actionType: "Contracts",
            actionName: name,
            cyclesWorked: N.zero,
            tasksCompleted: N.zero,
          };
          return true;
        }
        if (GENERAL_ACTIONS.includes(action)) {
          self.task = {
            type: "BLADEBURNER",
            actionType: "General",
            actionName: action,
            cyclesWorked: N.zero,
            tasksCompleted: N.zero,
          };
          return true;
        }
        if (action === INFILTRATE) {
          self.task = { type: "INFILTRATE", cyclesWorked: N.zero };
          return true;
        }
        if (action === SUPPORT) {
          self.task = { type: "SUPPORT" };
          return true;
        }
        return false;
      }),
    /** `NetscriptFunctions/Sleeve.ts:225-241`: not filtered by shock. */
    getSleevePurchasableAugs: (n: number): AugmentPair[] =>
      call("getSleevePurchasableAugs", [n], () => {
        checkAccess("getSleevePurchasableAugs");
        return sleeveAt("getSleevePurchasableAugs", n).purchasable.map((aug) => ({ ...aug }));
      }),
    /** `NetscriptFunctions/Sleeve.ts:242-258`, `Sleeve.ts(person):348-400`. */
    purchaseSleeveAug: (n: number, augName: string): boolean =>
      call("purchaseSleeveAug", [n, augName], () => {
        const fn = "purchaseSleeveAug";
        counters.sleevePurchases += N.one;
        if (typeof augName !== "string" || !knownAugs.has(augName)) {
          fail(fn, `augName: ${JSON.stringify(augName)} is not a valid AugmentationName.`);
        }
        checkAccess(fn);
        const self = sleeveAt(fn, n);
        if (self.shock > N.zero) {
          return false;
        }
        const offer = self.purchasable.find((aug) => aug.name === augName);
        if (self.augmentations.includes(augName) || offer === undefined) {
          return false;
        }
        if (deps.money() < offer.cost) {
          return false;
        }
        deps.lose(offer.cost);
        deps.recordPurchase("sleeve.purchaseSleeveAug", `sleeve ${n}: ${augName}`, offer.cost);
        self.augmentations.push(augName);
        self.purchasable = self.purchasable.filter((aug) => aug.name !== augName);
        resetExp(self);
        return true;
      }),
    getSleeveCost: (): number =>
      call("getSleeveCost", [], () => {
        checkAccess("getSleeveCost");
        return sleeveCost();
      }),
    /** `NetscriptFunctions/Sleeve.ts:304-311`, `SleeveCovenantPurchases.tsx:29-84`. */
    purchaseSleeve: (): PurchaseResult =>
      call("purchaseSleeve", [], () => {
        counters.sleevePurchases += N.one;
        checkBitNode("purchaseSleeve");
        if (!world.covenantMember) {
          return {
            success: false,
            message: `You must be a member of ${G.COVENANT_FACTION} to purchase sleeves.`,
          };
        }
        if (world.covenantSleevesBought >= G.MAX_SLEEVES_FROM_COVENANT) {
          return {
            success: false,
            message: `You already have the maximum amount of sleeves purchasable from ${G.COVENANT_FACTION}.`,
          };
        }
        const cost = sleeveCost();
        if (deps.money() < cost) {
          return {
            success: false,
            message: `You must have at least ${cost} to buy this sleeve.`,
          };
        }
        deps.lose(cost);
        deps.recordPurchase("sleeve.purchaseSleeve", "new sleeve", cost);
        world.covenantSleevesBought += N.one;
        world.sleeves.push(newSleeve({ shock: G.MAX_SHOCK }));
        return { success: true };
      }),
    getMemoryUpgradeCost: (n: number, amount: number): number =>
      call("getMemoryUpgradeCost", [n, amount], () => {
        checkAccess("getMemoryUpgradeCost");
        const steps = positiveInteger("getMemoryUpgradeCost", "amount", amount);
        return memoryCost(sleeveAt("getMemoryUpgradeCost", n), steps);
      }),
    /** `NetscriptFunctions/Sleeve.ts:312-322`, `SleeveCovenantPurchases.tsx:86-123`. */
    upgradeMemory: (n: number, amount: number): PurchaseResult =>
      call("upgradeMemory", [n, amount], () => {
        counters.sleevePurchases += N.one;
        checkBitNode("upgradeMemory");
        const steps = positiveInteger("upgradeMemory", "amount", amount);
        const self = sleeveAt("upgradeMemory", n);
        if (!world.covenantMember) {
          return {
            success: false,
            message: `You must be a member of ${G.COVENANT_FACTION} to purchase sleeves' memory upgrade.`,
          };
        }
        if (self.memory + steps > G.MAX_MEMORY) {
          return {
            success: false,
            message: `Invalid amount of upgrade: ${steps}. The max memory of a sleeve is ${G.MAX_MEMORY}.`,
          };
        }
        const cost = memoryCost(self, steps);
        if (deps.money() < cost) {
          return {
            success: false,
            message: `You must have at least ${cost} to buy this sleeve's memory upgrade.`,
          };
        }
        deps.lose(cost);
        deps.recordPurchase("sleeve.upgradeMemory", `sleeve ${n}: +${steps} memory`, cost);
        self.memory = Math.min(G.MAX_MEMORY, Math.round(self.memory + steps));
        return { success: true };
      }),
  };

  // --- ns.bladeburner / ns.gang -------------------------------------------

  const bladeburner = {
    /** `NetscriptFunctions/Bladeburner.ts:74`: 0 GB, no access check. */
    inBladeburner: (): boolean =>
      call("bladeburner.inBladeburner", [], () => world.inBladeburner, false),
    getActionCountRemaining: (type: string, name: string): number =>
      call(
        "bladeburner.getActionCountRemaining",
        [type, name],
        () => {
          const fn = "bladeburner.getActionCountRemaining";
          if (!world.inBladeburner) {
            throw new Error(
              `${fn}: You must be a member of the Bladeburner division to use this API.`,
            );
          }
          if (type !== G.BLADEBURNER_CONTRACT_ACTION_TYPE) {
            throw new Error(
              `${fn}: the fake models only type "${G.BLADEBURNER_CONTRACT_ACTION_TYPE}", got ${JSON.stringify(type)}`,
            );
          }
          const contract = enumMember(fn, "name", name, G.BLADEBURNER_CONTRACTS);
          if (world.contractCounts === undefined) {
            throw new Error(`${fn}: the fixture declares no contract counts`);
          }
          return world.contractCounts[contract];
        },
        false,
      ),
  };

  const gang = {
    /** `NetscriptFunctions/Gang.ts:53-55`: 0 GB, no access check. */
    inGang: (): boolean => call("gang.inGang", [], () => world.gangFaction !== null, false),
    /** `NetscriptFunctions/Gang.ts:20-23, :86-89`: throws without a gang. */
    getGangInformation: (): { faction: string } =>
      call(
        "gang.getGangInformation",
        [],
        () => {
          if (world.gangFaction === null) {
            throw new Error("gang.getGangInformation: You must have a gang to use this API.");
          }
          return { faction: world.gangFaction };
        },
        false,
      ),
  };

  /** v3.0.1 `ns.getResetInfo()`: `ownedSF` holds active levels and omits level 0. */
  const getResetInfo = () => {
    const ownedSF = new Map<number, number>();
    if (world.sourceFile2 > N.zero) {
      ownedSF.set(2, world.sourceFile2);
    }
    if (world.sourceFile3 > N.zero) {
      ownedSF.set(3, world.sourceFile3);
    }
    if (world.sourceFile6 > N.zero) {
      ownedSF.set(6, world.sourceFile6);
    }
    if (world.sourceFile7 > N.zero) {
      ownedSF.set(7, world.sourceFile7);
    }
    if (activeSf10() > N.zero) {
      ownedSF.set(G.SLEEVE_BITNODE, activeSf10());
    }
    return {
      currentNode: world.bitNode,
      lastAugReset: world.lastAugReset,
      lastNodeReset: world.lastNodeReset,
      ownedSF,
      ownedAugs: new Map<string, number>(),
    };
  };

  // --- process model (spec § 13 item 3) ------------------------------------

  /** Credit exp to the worker and share it with the other sleeves (`Work/Work.ts:17-25`). */
  const applyExp = (worker: SleeveState, gains: Record<SkillName, number>, mult: number): void => {
    const share = worker.sync / G.MAX_SYNC;
    for (const s of world.sleeves) {
      const scale = s === worker ? mult : mult * share * ((G.MAX_SHOCK - s.shock) / G.MAX_SHOCK);
      for (const skill of SKILLS) {
        s.exp[skill] += gains[skill] * scale;
      }
    }
  };
  const shockBonus = (s: SleeveState): number => (G.MAX_SHOCK - s.shock) / G.MAX_SHOCK;

  /** One crime completion (`SleeveCrimeWork.ts:37-54`, `Crime.ts:120-136`, `Work/Formulas.ts:58-79`). */
  const completeCrime = (s: SleeveState, crime: CrimeConstant): void => {
    const success = rng() < fakeCrimeSuccess(skillsOf(s), s.mults, crime.name, world.bitNode);
    const expMult = G.BN_CRIME_EXP[world.bitNode] ?? N.one;
    const gains = {} as Record<SkillName, number>;
    for (const skill of SKILLS) {
      gains[skill] =
        crime.exp[skill] * (s.mults[`${skill}_exp`] ?? N.one) * expMult * shockBonus(s);
    }
    if (success) {
      deps.gain(
        crime.money *
          (s.mults["crime_money"] ?? N.one) *
          (G.BN_CRIME_MONEY[world.bitNode] ?? N.one),
      );
      world.karma -= crime.karma * (s.sync / G.MAX_SYNC);
    }
    applyExp(s, gains, success ? N.one : G.FAILED_CRIME_EXP_SHARE);
  };

  /** One `Sleeve.process` call of `cycles` cycles (`Sleeve.ts(person):263-275`). */
  const processSleeve = (s: SleeveState, cycles: number): void => {
    const task = s.task;
    if (task === null) {
      return;
    }
    s.shock = Math.max(
      N.zero,
      s.shock - G.SHOCK_DECAY_PER_CYCLE * intBonus(s.intelligence, G.SHOCK_INT_WEIGHT) * cycles,
    );
    switch (task.type) {
      case "RECOVERY": // SleeveRecoveryWork.ts:13-17
        s.shock = Math.max(
          N.zero,
          s.shock -
            G.SHOCK_RECOVERY_PER_CYCLE * intBonus(s.intelligence, G.SHOCK_INT_WEIGHT) * cycles,
        );
        if (s.shock <= N.zero) {
          s.task = null;
        }
        return;
      case "SYNCHRO": // SleeveSynchroWork.ts:13-19 (the fake player has intelligence 0)
        s.sync = Math.min(
          G.MAX_SYNC,
          s.sync + intBonus(N.zero, G.SYNC_INT_WEIGHT) * G.SYNC_PER_CYCLE * cycles,
        );
        if (s.sync >= G.MAX_SYNC) {
          s.task = null;
        }
        return;
      case "CRIME": {
        // SleeveCrimeWork.ts:37-54: strictly more cycles than needed completes one crime.
        const crime = crimeByName(task.crimeType);
        if (crime === undefined) {
          return;
        }
        const needed = crime.timeMs / G.MILLI_PER_CYCLE;
        task.cyclesWorked += cycles;
        while (task.cyclesWorked > needed) {
          completeCrime(s, crime);
          task.tasksCompleted += N.one;
          task.cyclesWorked -= needed;
        }
        return;
      }
      case "CLASS": {
        // SleeveClassWork.ts:31-42, Work/Formulas.ts:100-121 (no backdoor discount).
        const gym = (G.GYMS as Readonly<Record<string, { costMult: number; expMult: number }>>)[
          task.location
        ];
        const skill = GYM_STATS[task.classType];
        if (gym === undefined || skill === undefined) {
          return;
        }
        deps.lose((G.GYM_BASE_COST_PER_SEC * gym.costMult * cycles) / G.CYCLES_PER_SECOND);
        const gains = {} as Record<SkillName, number>;
        for (const name of SKILLS) {
          gains[name] =
            name === skill
              ? ((G.GYM_BASE_EXP_PER_SEC * gym.expMult) / G.CYCLES_PER_SECOND) *
                (s.mults[`${name}_exp`] ?? N.one) *
                shockBonus(s)
              : N.zero;
        }
        applyExp(s, gains, cycles);
        return;
      }
      case "INFILTRATE": {
        // SleeveInfiltrateWork.ts:20-28, Bladeburner.ts:1253-1265.
        if (!world.inBladeburner) {
          s.task = null;
          return;
        }
        task.cyclesWorked += cycles;
        const needed = G.INFILTRATE_MS / G.MILLI_PER_CYCLE;
        if (task.cyclesWorked > needed) {
          task.cyclesWorked -= needed;
          const infiltrators = world.sleeves.filter((o) => o.task?.type === "INFILTRATE").length;
          const amount = Math.pow(infiltrators, -N.one / N.two) * G.INFILTRATE_COUNT_GAIN;
          if (world.contractCounts !== undefined) {
            for (const contract of G.BLADEBURNER_CONTRACTS) {
              world.contractCounts[contract] += amount;
            }
          }
        }
        return;
      }
      case "BLADEBURNER":
        // SleeveBladeburnerWork.ts:41-53: leaving Bladeburner or an exhausted contract idles.
        if (!world.inBladeburner) {
          s.task = null;
        } else if (
          task.actionType === "Contracts" &&
          (world.contractCounts?.[task.actionName as BladeburnerContractName] ?? N.zero) < N.one
        ) {
          s.task = null;
        }
        return;
      case "FACTION":
        // SleeveFactionWork.ts:46: the gang faction stops the work.
        if (task.factionName === world.gangFaction) {
          s.task = null;
        }
        return;
      default:
        return;
    }
  };

  /** Advance every sleeve by whole simulated seconds (5 cycles each, `Constants.ts:19`). */
  const advanceSleeves = (seconds: number): void => {
    for (let second = N.zero; second < seconds; second += N.one) {
      for (const s of world.sleeves) {
        processSleeve(s, G.CYCLES_PER_SECOND);
      }
    }
  };

  /** `Sleeve.ts(person):228-256`: the prestige every sleeve takes on an aug install or BitNode reset. */
  const prestige = (s: SleeveState): void => {
    s.augmentations = [];
    for (const name of MULTIPLIER_NAMES) {
      s.mults[name] = N.one;
    }
    resetExp(s);
    s.task = { type: "RECOVERY" };
    s.city = G.START_CITY;
    s.shock = G.MAX_SHOCK;
    s.sync = Math.max(s.memory, N.one);
  };

  // --- harness controls ----------------------------------------------------

  const mutate = {
    /** Replace parts of the sleeve world. `sleeves` replaces the whole sleeve list. */
    setSleeveWorld: (patch: Partial<FixtureSleeveWorld>): void => {
      if (patch.bitNode !== undefined) world.bitNode = patch.bitNode;
      if (patch.sourceFile2 !== undefined) world.sourceFile2 = patch.sourceFile2;
      if (patch.sourceFile3 !== undefined) world.sourceFile3 = patch.sourceFile3;
      if (patch.sourceFile6 !== undefined) world.sourceFile6 = patch.sourceFile6;
      if (patch.sourceFile7 !== undefined) world.sourceFile7 = patch.sourceFile7;
      if (patch.sourceFile10 !== undefined) world.sourceFile10 = patch.sourceFile10;
      if ("sourceFile10Override" in patch) world.sourceFile10Override = patch.sourceFile10Override;
      if (patch.covenantMember !== undefined) world.covenantMember = patch.covenantMember;
      if (patch.covenantSleevesBought !== undefined) {
        world.covenantSleevesBought = patch.covenantSleevesBought;
      }
      if (patch.inBladeburner !== undefined) world.inBladeburner = patch.inBladeburner;
      if ("contractCounts" in patch) {
        world.contractCounts =
          patch.contractCounts === undefined ? undefined : { ...patch.contractCounts };
      }
      if ("gangFaction" in patch) world.gangFaction = patch.gangFaction ?? null;
      if (patch.karma !== undefined) world.karma = patch.karma;
      if (patch.factions !== undefined) {
        world.factions = patch.factions.map((f) => ({ ...f, offers: [...f.offers] }));
      }
      if (patch.lastAugReset !== undefined) world.lastAugReset = patch.lastAugReset;
      if (patch.lastNodeReset !== undefined) world.lastNodeReset = patch.lastNodeReset;
      if (patch.rngSeed !== undefined) rng = createRng(patch.rngSeed);
      if (patch.sleeves !== undefined) world.sleeves = patch.sleeves.map(newSleeve);
    },
    /**
     * The player sets a sleeve's task by hand (no money, no game checks beyond
     * the one-sleeve-per-faction rule the UI also enforces).
     */
    setSleeveTask: (index: number, key: TaskKey): void => {
      const s = world.sleeves[index];
      if (s === undefined) {
        throw new Error(`fake sleeve world: no sleeve ${index}`);
      }
      const task = parseTaskKey(key);
      if (
        task?.type === "FACTION" &&
        otherSleeveOn(s, (t) => t.type === "FACTION" && t.factionName === task.factionName) >=
          N.zero
      ) {
        throw new Error(`fake sleeve world: another sleeve already works ${task.factionName}`);
      }
      s.task = task;
    },
    /** Patch one sleeve's raw state (shock, sync, memory, city, skills). */
    setSleeveState: (
      index: number,
      patch: Partial<Pick<FixtureSleeve, "shock" | "sync" | "memory" | "city" | "skills">>,
    ): void => {
      const s = world.sleeves[index];
      if (s === undefined) {
        throw new Error(`fake sleeve world: no sleeve ${index}`);
      }
      if (patch.shock !== undefined) s.shock = patch.shock;
      if (patch.sync !== undefined) s.sync = patch.sync;
      if (patch.memory !== undefined) s.memory = patch.memory;
      if (patch.city !== undefined) s.city = patch.city;
      for (const skill of SKILLS) {
        const level = patch.skills?.[skill];
        if (level !== undefined) {
          s.exp[skill] = expForLevel(level, s.mults[skill] ?? N.one);
        }
      }
    },
    /** Move the reset markers; `prestige: true` applies `prestige()` to every sleeve. */
    setResetInfo: (patch: {
      lastAugReset?: number;
      lastNodeReset?: number;
      prestige?: boolean;
    }): void => {
      if (patch.lastAugReset !== undefined) world.lastAugReset = patch.lastAugReset;
      if (patch.lastNodeReset !== undefined) world.lastNodeReset = patch.lastNodeReset;
      if (patch.prestige === true) {
        world.sleeves.forEach(prestige);
      }
    },
    /** Make the next `times` matching calls throw (error-resilience tests). */
    injectSleeveFault: (fault: SleeveFault): void => {
      faults.push({ ...fault, remaining: fault.times ?? N.one });
    },
  };

  /** Uncounted snapshot for assertions and scenario traces. */
  const inspect = () => ({
    bitNode: world.bitNode,
    karma: world.karma,
    covenantSleevesBought: world.covenantSleevesBought,
    contractCounts: world.contractCounts === undefined ? null : { ...world.contractCounts },
    sleeves: world.sleeves.map((s, index) => ({
      index,
      task: fakeTaskKey(s.task),
      shock: s.shock,
      sync: s.sync,
      memory: s.memory,
      city: s.city,
      skills: skillsOf(s),
      augmentations: [...s.augmentations],
    })),
    writes: writes.map((w) => ({ ...w, args: [...w.args] })),
  });

  return {
    sleeve,
    bladeburner,
    gang,
    getResetInfo,
    memberFactions,
    karma: (): number => world.karma,
    advanceSleeves,
    mutate,
    inspect,
  };
}

/** Experience for a skill level that round-trips through `calculateSkill`. */
function expForLevel(level: number, mult: number): number {
  let exp = calculateExp(level, mult);
  while (calculateSkill(exp, mult) < level) {
    exp = exp * (N.one + Number.EPSILON) + N.one / N.uint32Range;
  }
  return exp;
}

export type SleeveWorld = ReturnType<typeof createSleeveWorld>;
