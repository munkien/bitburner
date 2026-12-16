/**
 * Deterministic fake Bladeburner world for A11 tests and simulations.
 * Models the v3.0.1 success-chance/time/stamina formulas, contracts,
 * operations, black operations, general actions, team size and skills.
 */
import type { ResetInfoView } from "../orchestrator/ns.ts";
import {
  actionRankGain,
  actionRankLoss,
  actionTimeSeconds,
  calculateMaxStamina,
  difficultyMultiplier,
  diplomacyChaosReductionPercent,
  hasBladeburnerAccess,
  hpDamageForRoll,
  maxHpForDefense,
  skillMultipliers,
  skillUpgradeCost,
  staminaGainPerSecond,
  staminaPenalty,
  successChance,
  successRange,
  teamCasualtyBounds,
} from "../bladeburner/rules.ts";
import {
  BLADEBURNER_BLACKOPS,
  BLADEBURNER_CITIES,
  BLADEBURNER_CONSTANTS,
  BLADEBURNER_CONTRACTS,
  BLADEBURNER_GENERAL_ACTIONS,
  BLADEBURNER_OPERATIONS,
  BLADEBURNER_SKILLS,
  type BladeburnerActionDef,
  type BladeburnerActionType,
  type BladeburnerCurrentAction,
  type BladeburnerPlayerSkills,
  type BladeburnerPort,
  type BladeburnerSkillName,
} from "../bladeburner/types.ts";
import type { FixtureBladeburnerWorld } from "./fixtures.ts";

const SKILL_NAMES = Object.keys(BLADEBURNER_SKILLS) as BladeburnerSkillName[];
const CONTRACT_NAMES = Object.keys(BLADEBURNER_CONTRACTS);
const OPERATION_NAMES = Object.keys(BLADEBURNER_OPERATIONS);
const BLACKOP_NAMES = Object.values(BLADEBURNER_BLACKOPS)
  .sort((a, b) => (a.n ?? 0) - (b.n ?? 0))
  .map((a) => a.name);
const GENERAL_NAMES = Object.keys(BLADEBURNER_GENERAL_ACTIONS);

interface LevelableState {
  count: number;
  level: number;
  maxLevel: number;
  autoLevel: boolean;
  successes: number;
  failures: number;
  teamCount: number;
}

interface CityState {
  pop: number;
  popEst: number;
  comms: number;
  chaos: number;
}

interface BladeState {
  inBladeburner: boolean;
  inFaction: boolean;
  rank: number;
  skillPoints: number;
  stamina: number;
  maxStaminaOverride: number | undefined;
  staminaBonus: number;
  hp: { current: number; max: number };
  hpMaxOverride: number | undefined;
  hospitalizations: number;
  moneyLost: number;
  teamLost: number;
  randomEventCounter: number;
  city: string;
  cities: Record<string, CityState>;
  currentAction: BladeburnerCurrentAction | null;
  actionTimeCurrentMs: number;
  actionTimeToCompleteMs: number;
  teamSize: number;
  contracts: Record<string, LevelableState>;
  operations: Record<string, LevelableState>;
  blackOps: Record<string, { teamCount: number }>;
  blackOpsComplete: number;
  skills: Record<string, number>;
  combatSkills: BladeburnerPlayerSkills;
}

export interface BladeburnerWorldDeps {
  getResetInfo(): ResetInfoView;
  mult(name: string): number;
  now(): number;
  getMoney?(): number;
  loseMoney?(amount: number): void;
}

function makeRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function initialCount(def: BladeburnerActionDef): number {
  return def.minCount ?? 10;
}

export function createBladeburnerWorld(
  seed: FixtureBladeburnerWorld | undefined,
  deps: BladeburnerWorldDeps,
) {
  const rng = makeRng(seed?.rngSeed ?? 424242);
  const defaultCity: CityState = {
    pop: BLADEBURNER_CONSTANTS.defaultCityPopulation,
    popEst: BLADEBURNER_CONSTANTS.defaultCityPopulationEstimate,
    comms: BLADEBURNER_CONSTANTS.defaultCityCommunities,
    chaos: 0,
  };
  const cities: Record<string, CityState> = {};
  for (const city of BLADEBURNER_CITIES) {
    const spec = seed?.cityStats?.[city];
    cities[city] = {
      pop: spec?.pop ?? defaultCity.pop,
      popEst: spec?.popEst ?? defaultCity.popEst,
      comms: spec?.comms ?? defaultCity.comms,
      chaos: spec?.chaos ?? defaultCity.chaos,
    };
  }
  const skills: Record<string, number> = {};
  for (const skill of SKILL_NAMES) {
    skills[skill] = seed?.skillLevels?.[skill] ?? 0;
  }
  const combat: BladeburnerPlayerSkills = {
    hacking: seed?.combatSkills?.hacking ?? 100,
    strength: seed?.combatSkills?.strength ?? 100,
    defense: seed?.combatSkills?.defense ?? 100,
    dexterity: seed?.combatSkills?.dexterity ?? 100,
    agility: seed?.combatSkills?.agility ?? 100,
    charisma: seed?.combatSkills?.charisma ?? 100,
    intelligence: seed?.combatSkills?.intelligence ?? 0,
  };
  const contracts: Record<string, LevelableState> = {};
  for (const name of CONTRACT_NAMES) {
    const def = BLADEBURNER_CONTRACTS[name]!;
    contracts[name] = {
      count: seed?.contractCounts?.[name] ?? initialCount(def),
      level: 1,
      maxLevel: 1,
      autoLevel: true,
      successes: 0,
      failures: 0,
      teamCount: 0,
    };
  }
  const operations: Record<string, LevelableState> = {};
  for (const name of OPERATION_NAMES) {
    const def = BLADEBURNER_OPERATIONS[name]!;
    operations[name] = {
      count: seed?.operationCounts?.[name] ?? initialCount(def),
      level: 1,
      maxLevel: 1,
      autoLevel: true,
      successes: 0,
      failures: 0,
      teamCount: 0,
    };
  }
  const blackOps: Record<string, { teamCount: number }> = {};
  for (const name of BLACKOP_NAMES) {
    blackOps[name] = { teamCount: 0 };
  }
  const initialMaxHp = maxHpForDefense(combat.defense);
  const maxHp = seed?.hpMax ?? initialMaxHp;
  let state: BladeState = {
    inBladeburner: seed?.inBladeburner ?? false,
    inFaction: seed?.inFaction ?? false,
    rank: seed?.rank ?? 0,
    skillPoints: seed?.skillPoints ?? 0,
    stamina: seed?.stamina ?? 0,
    maxStaminaOverride: seed?.maxStamina,
    staminaBonus: seed?.staminaBonus ?? 0,
    hp: { current: seed?.hpCurrent ?? maxHp, max: maxHp },
    hpMaxOverride: seed?.hpMax,
    hospitalizations: 0,
    moneyLost: 0,
    teamLost: 0,
    randomEventCounter: seed?.randomEventCounter ?? BLADEBURNER_CONSTANTS.defaultRandomEventCounter,
    city: seed?.city ?? "Sector-12",
    cities,
    currentAction: seed?.currentAction ? { ...seed.currentAction } : null,
    actionTimeCurrentMs: 0,
    actionTimeToCompleteMs: 0,
    teamSize: seed?.teamSize ?? 0,
    contracts,
    operations,
    blackOps,
    blackOpsComplete: seed?.blackOpsComplete ?? 0,
    skills,
    combatSkills: combat,
  };

  const calls: { method: string; args: unknown[] }[] = [];
  const writes: { method: string; args: unknown[]; result: unknown }[] = [];
  const faults: { method: string; remaining: number; message?: string }[] = [];
  const randomInt = (min: number, max: number): number =>
    min + Math.floor(rng() * (max - min + 1));
  const randomCity = (): string =>
    BLADEBURNER_CITIES[Math.floor(rng() * BLADEBURNER_CITIES.length)]!;
  const currentCityStats = (): CityState => state.cities[state.city] ?? defaultCity;
  const clampTeamCounts = (): void => {
    for (const action of [...Object.values(state.operations), ...Object.values(state.blackOps)]) {
      action.teamCount = Math.min(action.teamCount, state.teamSize);
    }
  };
  const setTeamSizeState = (size: number): void => {
    state.teamSize = Math.max(0, Math.floor(size));
    clampTeamCounts();
  };
  const changeChaosByPercentage = (city: CityState, percentage: number): void => {
    city.chaos = Math.max(0, city.chaos * (1 + percentage / 100));
  };
  const improvePopulationEstimate = (city: CityState, percentage: number): void => {
    const clamped = Number.isNaN(percentage) ? 0 : Math.max(0, percentage);
    const factor = clamped / 100;
    if (city.popEst < city.pop) {
      city.popEst = Math.max(0, Math.min(city.pop, (city.popEst + clamped) * (1 + factor)));
    } else {
      city.popEst = Math.max(city.pop, (city.popEst - clamped) / (1 + factor));
    }
  };
  const improvePopulationEstimateByCount = (city: CityState, count: number): void => {
    const n = Math.max(0, Math.round(count));
    const diff = Math.abs(city.popEst - city.pop);
    if (diff <= n) {
      city.popEst = city.pop;
    } else if (city.popEst < city.pop) {
      city.popEst += n;
    } else {
      city.popEst -= n;
    }
  };
  const changePopulationByPercentage = (
    city: CityState,
    percentage: number,
    options: { readonly changeEstEqually?: boolean; readonly nonZero?: boolean } = {},
  ): void => {
    let change = Math.round(city.pop * (percentage / 100));
    if (options.nonZero === true && change === 0) {
      change = percentage > 0 ? 1 : -1;
    }
    city.pop = Math.max(0, Math.round(city.pop + change));
    if (options.changeEstEqually === true) {
      city.popEst = Math.max(0, Math.round(city.popEst + change));
    }
  };
  const changePopulationByCount = (city: CityState, amount: number): void => {
    const rounded = Math.round(amount);
    city.pop = Math.max(0, Math.round(city.pop + rounded));
    city.popEst = Math.max(0, Math.round(city.popEst + rounded));
  };
  const takeDamage = (damage: number): boolean => {
    if (!(damage > 0)) {
      return false;
    }
    state.hp.current -= damage;
    if (state.hp.current <= 0) {
      const money = deps.getMoney?.() ?? 0;
      const cost = Math.min(
        Math.max(0, money) * BLADEBURNER_CONSTANTS.hospitalMoneyFraction,
        (state.hp.max - state.hp.current) * BLADEBURNER_CONSTANTS.hospitalCostPerHp,
      );
      if (cost > 0) {
        deps.loseMoney?.(cost);
      }
      state.moneyLost += cost;
      state.hospitalizations += 1;
      state.hp.current = state.hp.max;
      return true;
    }
    return false;
  };
  const applyTeamCasualties = (
    actionTeamCount: number,
    success: boolean,
    minimumCasualties: number,
  ): number => {
    const bounds = teamCasualtyBounds(actionTeamCount, success, minimumCasualties);
    if (bounds === null) {
      return 0;
    }
    const losses = randomInt(bounds.min, bounds.max);
    const newTeamSize = Math.max(0, state.teamSize - losses);
    state.teamSize = newTeamSize;
    state.teamLost += losses;
    clampTeamCounts();
    return losses;
  };
  const triggerMigration = (sourceName: string): void => {
    let destName = randomCity();
    while (destName === sourceName) {
      destName = randomCity();
    }
    const source = state.cities[sourceName]!;
    const dest = state.cities[destName]!;
    const rand = rng();
    let percentage = randomInt(3, 15) / 100;
    if (rand < BLADEBURNER_CONSTANTS.eventMigrationCommunityChance && source.comms > 0) {
      percentage *= randomInt(2, 4);
      source.comms -= 1;
      dest.comms += 1;
    }
    const count = Math.round(source.pop * percentage);
    source.pop -= count;
    dest.pop += count;
    if (dest.pop < BLADEBURNER_CONSTANTS.popGrowthCeiling) {
      dest.pop += BLADEBURNER_CONSTANTS.basePopGrowth;
    }
  };
  const randomEvent = (): void => {
    const chance = rng();
    const sourceName = randomCity();
    let destName = randomCity();
    while (destName === sourceName) {
      destName = randomCity();
    }
    const source = state.cities[sourceName]!;
    const dest = state.cities[destName]!;
    if (chance <= BLADEBURNER_CONSTANTS.eventCommunityChance) {
      source.comms += 1;
      const count = Math.round(source.pop * (randomInt(10, 20) / 100));
      source.pop += count;
      if (source.pop < BLADEBURNER_CONSTANTS.popGrowthCeiling) {
        source.pop += BLADEBURNER_CONSTANTS.basePopGrowth;
      }
    } else if (chance <= BLADEBURNER_CONSTANTS.eventCommunityMigrationChance) {
      if (source.comms <= 0) {
        source.comms += 1;
        const count = Math.round(source.pop * (randomInt(10, 20) / 100));
        source.pop += count;
        if (source.pop < BLADEBURNER_CONSTANTS.popGrowthCeiling) {
          source.pop += BLADEBURNER_CONSTANTS.basePopGrowth;
        }
      } else {
        source.comms -= 1;
        dest.comms += 1;
        const count = Math.round(source.pop * (randomInt(10, 20) / 100));
        source.pop -= count;
        dest.pop += count;
        if (dest.pop < BLADEBURNER_CONSTANTS.popGrowthCeiling) {
          dest.pop += BLADEBURNER_CONSTANTS.basePopGrowth;
        }
      }
    } else if (chance <= BLADEBURNER_CONSTANTS.eventNewSynthoidsChance) {
      const count = Math.round(source.pop * (randomInt(8, 24) / 100));
      source.pop += count;
      if (source.pop < BLADEBURNER_CONSTANTS.popGrowthCeiling) {
        source.pop += BLADEBURNER_CONSTANTS.basePopGrowth;
      }
    } else if (chance <= BLADEBURNER_CONSTANTS.eventMigrationChance) {
      triggerMigration(sourceName);
    } else if (chance <= BLADEBURNER_CONSTANTS.eventRiotsChance) {
      source.chaos += 1;
      changeChaosByPercentage(source, randomInt(5, 20));
    } else if (chance <= BLADEBURNER_CONSTANTS.eventLessSynthoidsChance) {
      const count = Math.round(source.pop * (randomInt(8, 20) / 100));
      source.pop -= count;
    }
  };

  const mults = () => skillMultipliers(state.skills as Partial<Record<BladeburnerSkillName, number>>);
  const maxStamina = (): number => {
    if (state.maxStaminaOverride !== undefined) {
      return state.maxStaminaOverride;
    }
    return calculateMaxStamina(
      state.combatSkills,
      mults(),
      deps.mult("bladeburner_max_stamina") || 1,
    );
  };
  const initializeStamina = (): void => {
    const max = maxStamina();
    if (state.stamina <= 0) {
      state.stamina = max;
    }
  };
  initializeStamina();

  const assertDivision = (method: string): void => {
    if (!state.inBladeburner) {
      throw new Error(`bladeburner.${method}: You must be a member of the Bladeburner division to use this API.`);
    }
  };
  const assertAccess = (method: string): void => {
    if (!hasBladeburnerAccess(deps.getResetInfo())) {
      throw new Error(`bladeburner.${method}: You have not unlocked the Bladeburner API.`);
    }
    assertDivision(method);
  };
  const generalOrDef = (
    method: string,
    type: BladeburnerActionType,
    name: string,
  ): { def?: BladeburnerActionDef; general: boolean } => {
    assertDivision(method);
    if (type === "General") {
      if (!(name in BLADEBURNER_GENERAL_ACTIONS)) {
        throw new Error(`bladeburner.${method}: Invalid action type='${type}', name='${name}'`);
      }
      return { general: true };
    }
    const def =
      type === "Contracts"
        ? BLADEBURNER_CONTRACTS[name]
        : type === "Operations"
          ? BLADEBURNER_OPERATIONS[name]
          : BLADEBURNER_BLACKOPS[name];
    if (def === undefined) {
      throw new Error(`bladeburner.${method}: Invalid action type='${type}', name='${name}'`);
    }
    return { def, general: false };
  };
  const actionState = (type: BladeburnerActionType, name: string): LevelableState | null => {
    if (type === "Contracts") return state.contracts[name] ?? null;
    if (type === "Operations") return state.operations[name] ?? null;
    return null;
  };
  const actionTeam = (type: BladeburnerActionType, name: string): number => {
    if (type === "Operations") return state.operations[name]?.teamCount ?? 0;
    if (type === "Black Operations") return state.blackOps[name]?.teamCount ?? 0;
    return 0;
  };
  const actionAvailable = (type: BladeburnerActionType, name: string): boolean => {
    if (type === "General") return name in BLADEBURNER_GENERAL_ACTIONS;
    if (type === "Contracts" || type === "Operations") {
      const def = type === "Contracts" ? BLADEBURNER_CONTRACTS[name] : BLADEBURNER_OPERATIONS[name];
      const st = actionState(type, name);
      if (def === undefined || st === null || st.count < 1) return false;
      if (type === "Operations" && name === "Raid" && state.cities[state.city]!.comms < 1) {
        return false;
      }
      return true;
    }
    const def = BLADEBURNER_BLACKOPS[name];
    if (def === undefined) return false;
    if ((def.n ?? 0) !== state.blackOpsComplete) return false;
    return state.rank >= (def.reqdRank ?? 0);
  };
  const currentCity = (): CityState => state.cities[state.city] ?? defaultCity;
  const computeTimeMs = (type: BladeburnerActionType, name: string): number => {
    const def =
      type === "Contracts"
        ? BLADEBURNER_CONTRACTS[name]
        : type === "Operations"
          ? BLADEBURNER_OPERATIONS[name]
          : type === "Black Operations"
            ? BLADEBURNER_BLACKOPS[name]
            : undefined;
    const level =
      type === "Contracts" || type === "Operations" ? (actionState(type, name)?.level ?? 1) : 1;
    return (
      actionTimeSeconds({
        type,
        def: def ?? null,
        name,
        level,
        skills: state.combatSkills,
        mults: mults(),
      }) * 1000
    );
  };
  const successParams = (type: BladeburnerActionType, name: string) => {
    const def =
      type === "Contracts"
        ? BLADEBURNER_CONTRACTS[name]!
        : type === "Operations"
          ? BLADEBURNER_OPERATIONS[name]!
          : BLADEBURNER_BLACKOPS[name]!;
    const level = type === "Contracts" || type === "Operations" ? actionState(type, name)?.level ?? 1 : 1;
    const max = maxStamina();
    return {
      type,
      def,
      level,
      teamSize: actionTeam(type, name),
      skills: state.combatSkills,
      mults: mults(),
      staminaPenalty: staminaPenalty(state.stamina, max),
      successMult: deps.mult("bladeburner_success_chance") || 1,
      city: {
        ...currentCity(),
      },
    };
  };

  const rawBladeburner: BladeburnerPort = {
    inBladeburner: (): boolean => {
      calls.push({ method: "inBladeburner", args: [] });
      return state.inBladeburner;
    },
    joinBladeburnerDivision: (): boolean => {
      calls.push({ method: "joinBladeburnerDivision", args: [] });
      if (!hasBladeburnerAccess(deps.getResetInfo())) return false;
      if (state.inBladeburner) return true;
      const c = state.combatSkills;
      if (c.strength < 100 || c.defense < 100 || c.dexterity < 100 || c.agility < 100) {
        return false;
      }
      state.inBladeburner = true;
      initializeStamina();
      writes.push({ method: "joinBladeburnerDivision", args: [], result: true });
      return true;
    },
    joinBladeburnerFaction: (): boolean => {
      calls.push({ method: "joinBladeburnerFaction", args: [] });
      if (!state.inBladeburner) return false;
      state.inFaction = true;
      writes.push({ method: "joinBladeburnerFaction", args: [], result: true });
      return true;
    },
    getContractNames: (): readonly string[] => {
      assertDivision("getContractNames");
      calls.push({ method: "getContractNames", args: [] });
      return CONTRACT_NAMES;
    },
    getOperationNames: (): readonly string[] => {
      assertDivision("getOperationNames");
      calls.push({ method: "getOperationNames", args: [] });
      return OPERATION_NAMES;
    },
    getBlackOpNames: (): readonly string[] => {
      assertDivision("getBlackOpNames");
      calls.push({ method: "getBlackOpNames", args: [] });
      return BLACKOP_NAMES;
    },
    getNextBlackOp: () => {
      assertDivision("getNextBlackOp");
      calls.push({ method: "getNextBlackOp", args: [] });
      if (state.blackOpsComplete >= BLACKOP_NAMES.length) return null;
      const def = BLADEBURNER_BLACKOPS[BLACKOP_NAMES[state.blackOpsComplete]!]!;
      return { name: def.name, rank: def.reqdRank ?? 0 };
    },
    getGeneralActionNames: (): readonly string[] => {
      assertDivision("getGeneralActionNames");
      calls.push({ method: "getGeneralActionNames", args: [] });
      return GENERAL_NAMES;
    },
    getSkillNames: (): readonly string[] => {
      assertDivision("getSkillNames");
      calls.push({ method: "getSkillNames", args: [] });
      return SKILL_NAMES;
    },
    startAction: (type: BladeburnerActionType, name: string): boolean => {
      // Game startAction validates via getBladeburner, so access is required.
      assertAccess("startAction");
      calls.push({ method: "startAction", args: [type, name] });
      if (!actionAvailable(type, name)) {
        writes.push({ method: "startAction", args: [type, name], result: false });
        return false;
      }
      state.currentAction = { type, name };
      state.actionTimeCurrentMs = 0;
      state.actionTimeToCompleteMs = computeTimeMs(type, name);
      writes.push({ method: "startAction", args: [type, name], result: true });
      return true;
    },
    stopBladeburnerAction: (): void => {
      assertDivision("stopBladeburnerAction");
      calls.push({ method: "stopBladeburnerAction", args: [] });
      state.currentAction = null;
      state.actionTimeCurrentMs = 0;
      state.actionTimeToCompleteMs = 0;
      writes.push({ method: "stopBladeburnerAction", args: [], result: undefined });
    },
    getCurrentAction: (): BladeburnerCurrentAction | null => {
      assertDivision("getCurrentAction");
      calls.push({ method: "getCurrentAction", args: [] });
      return state.currentAction === null ? null : { ...state.currentAction };
    },
    getActionTime: (type: BladeburnerActionType, name: string): number => {
      generalOrDef("getActionTime", type, name);
      calls.push({ method: "getActionTime", args: [type, name] });
      return computeTimeMs(type, name);
    },
    getActionCurrentTime: (): number => {
      assertDivision("getActionCurrentTime");
      calls.push({ method: "getActionCurrentTime", args: [] });
      return Math.min(state.actionTimeCurrentMs, state.actionTimeToCompleteMs);
    },
    getActionEstimatedSuccessChance: (type: BladeburnerActionType, name: string) => {
      const { general } = generalOrDef("getActionEstimatedSuccessChance", type, name);
      calls.push({ method: "getActionEstimatedSuccessChance", args: [type, name] });
      if (general) return [1, 1] as const;
      return successRange(successParams(type, name));
    },
    getActionRepGain: (type: BladeburnerActionType, name: string, level?: number): number => {
      const { def, general } = generalOrDef("getActionRepGain", type, name);
      calls.push({ method: "getActionRepGain", args: [type, name, level] });
      if (general || def === undefined) {
        return type === "General" && name === "Field Analysis"
          ? actionRankGain("General", BLADEBURNER_CONTRACTS.Tracking!, 1, 1, name) *
              BLADEBURNER_CONSTANTS.rankToFactionRepFactor
          : 0;
      }
      const lvl = level ?? (actionState(type, name)?.level ?? 1);
      return (
        actionRankGain(type, def, lvl) *
        BLADEBURNER_CONSTANTS.rankToFactionRepFactor *
        (deps.mult("faction_rep") || 1)
      );
    },
    getActionRankGain: (type: BladeburnerActionType, name: string, level?: number): number => {
      const { def, general } = generalOrDef("getActionRankGain", type, name);
      calls.push({ method: "getActionRankGain", args: [type, name, level] });
      if (general) {
        return actionRankGain("General", BLADEBURNER_CONTRACTS.Tracking!, 1, 1, name);
      }
      const lvl = level ?? (actionState(type, name)?.level ?? 1);
      return actionRankGain(type, def!, lvl);
    },
    getActionRankLoss: (type: BladeburnerActionType, name: string, level?: number): number => {
      const { def, general } = generalOrDef("getActionRankLoss", type, name);
      calls.push({ method: "getActionRankLoss", args: [type, name, level] });
      if (general || def === undefined) return 0;
      const lvl = level ?? (actionState(type, name)?.level ?? 1);
      return actionRankLoss(type, def, lvl);
    },
    getActionCountRemaining: (type: BladeburnerActionType, name: string): number => {
      assertDivision("getActionCountRemaining");
      calls.push({ method: "getActionCountRemaining", args: [type, name] });
      if (type === "General") return Number.POSITIVE_INFINITY;
      if (type === "Black Operations") {
        const def = BLADEBURNER_BLACKOPS[name];
        if (def === undefined) throw new Error(`bladeburner.getActionCountRemaining: Invalid action '${name}'`);
        return (def.n ?? 0) < state.blackOpsComplete ? 0 : 1;
      }
      const st = actionState(type, name);
      if (st === null) throw new Error(`bladeburner.getActionCountRemaining: Invalid action '${name}'`);
      return st.count;
    },
    getActionMaxLevel: (type: BladeburnerActionType, name: string): number => {
      assertDivision("getActionMaxLevel");
      calls.push({ method: "getActionMaxLevel", args: [type, name] });
      const st = actionState(type, name);
      if (st === null) throw new Error(`Levelable action required: ${type} ${name}`);
      return st.maxLevel;
    },
    getActionCurrentLevel: (type: BladeburnerActionType, name: string): number => {
      assertDivision("getActionCurrentLevel");
      calls.push({ method: "getActionCurrentLevel", args: [type, name] });
      const st = actionState(type, name);
      if (st === null) throw new Error(`Levelable action required: ${type} ${name}`);
      return st.level;
    },
    getActionAutolevel: (type: BladeburnerActionType, name: string): boolean => {
      assertDivision("getActionAutolevel");
      calls.push({ method: "getActionAutolevel", args: [type, name] });
      const st = actionState(type, name);
      if (st === null) throw new Error(`Levelable action required: ${type} ${name}`);
      return st.autoLevel;
    },
    setActionAutolevel: (type: BladeburnerActionType, name: string, autoLevel: boolean): void => {
      assertDivision("setActionAutolevel");
      calls.push({ method: "setActionAutolevel", args: [type, name, autoLevel] });
      const st = actionState(type, name);
      if (st === null) throw new Error(`Levelable action required: ${type} ${name}`);
      st.autoLevel = autoLevel;
      writes.push({ method: "setActionAutolevel", args: [type, name, autoLevel], result: undefined });
    },
    setActionLevel: (type: BladeburnerActionType, name: string, level: number): void => {
      assertDivision("setActionLevel");
      calls.push({ method: "setActionLevel", args: [type, name, level] });
      const st = actionState(type, name);
      if (st === null) throw new Error(`Levelable action required: ${type} ${name}`);
      if (!Number.isInteger(level) || level <= 0 || level > st.maxLevel) {
        throw new Error(`Level must be between 1 and ${st.maxLevel}`);
      }
      st.level = level;
      writes.push({ method: "setActionLevel", args: [type, name, level], result: undefined });
    },
    getRank: (): number => {
      assertDivision("getRank");
      calls.push({ method: "getRank", args: [] });
      return state.rank;
    },
    getSkillPoints: (): number => {
      assertDivision("getSkillPoints");
      calls.push({ method: "getSkillPoints", args: [] });
      return state.skillPoints;
    },
    getSkillLevel: (skillName: BladeburnerSkillName): number => {
      assertDivision("getSkillLevel");
      calls.push({ method: "getSkillLevel", args: [skillName] });
      if (!(skillName in BLADEBURNER_SKILLS)) return -1;
      return state.skills[skillName] ?? 0;
    },
    getSkillUpgradeCost: (skillName: BladeburnerSkillName, count = 1): number => {
      assertDivision("getSkillUpgradeCost");
      calls.push({ method: "getSkillUpgradeCost", args: [skillName, count] });
      if (!(skillName in BLADEBURNER_SKILLS)) return Infinity;
      return skillUpgradeCost(skillName, state.skills[skillName] ?? 0, count, deps.mult("bladeburner_skill_cost") || 1);
    },
    upgradeSkill: (skillName: BladeburnerSkillName, count = 1): boolean => {
      assertDivision("upgradeSkill");
      calls.push({ method: "upgradeSkill", args: [skillName, count] });
      if (!(skillName in BLADEBURNER_SKILLS)) return false;
      const current = state.skills[skillName] ?? 0;
      const def = BLADEBURNER_SKILLS[skillName];
      if (current + count > def.maxLvl) return false;
      const cost = skillUpgradeCost(skillName, current, count, deps.mult("bladeburner_skill_cost") || 1);
      if (cost > state.skillPoints) return false;
      state.skillPoints -= cost;
      state.skills[skillName] = current + count;
      writes.push({ method: "upgradeSkill", args: [skillName, count], result: true });
      return true;
    },
    getTeamSize: (type?: BladeburnerActionType, name?: string): number => {
      assertDivision("getTeamSize");
      calls.push({ method: "getTeamSize", args: [type, name] });
      if (type === undefined || name === undefined) return state.teamSize;
      if (type === "General" || type === "Contracts") return 0;
      return actionTeam(type, name);
    },
    setTeamSize: (type: BladeburnerActionType, name: string, size: number): number => {
      assertDivision("setTeamSize");
      calls.push({ method: "setTeamSize", args: [type, name, size] });
      if (!Number.isInteger(size) || size < 0 || size > state.teamSize) return -1;
      if (type === "General" || type === "Contracts") return -1;
      if (type === "Operations") {
        const st = state.operations[name];
        if (st === undefined) return -1;
        st.teamCount = size;
      } else {
        const st = state.blackOps[name];
        if (st === undefined) return -1;
        st.teamCount = size;
      }
      writes.push({ method: "setTeamSize", args: [type, name, size], result: size });
      return size;
    },
    getCity: (): string => {
      assertDivision("getCity");
      calls.push({ method: "getCity", args: [] });
      return state.city;
    },
    switchCity: (city: string): boolean => {
      assertAccess("switchCity");
      calls.push({ method: "switchCity", args: [city] });
      if (!(city in state.cities)) return false;
      state.city = city;
      return true;
    },
    getCityEstimatedPopulation: (city: string): number => {
      assertDivision("getCityEstimatedPopulation");
      calls.push({ method: "getCityEstimatedPopulation", args: [city] });
      return state.cities[city]?.popEst ?? -1;
    },
    getCityCommunities: (city: string): number => {
      assertDivision("getCityCommunities");
      calls.push({ method: "getCityCommunities", args: [city] });
      return state.cities[city]?.comms ?? -1;
    },
    getCityChaos: (city: string): number => {
      assertDivision("getCityChaos");
      calls.push({ method: "getCityChaos", args: [city] });
      return state.cities[city]?.chaos ?? -1;
    },
    getStamina: (): readonly [number, number] => {
      assertDivision("getStamina");
      calls.push({ method: "getStamina", args: [] });
      return [state.stamina, maxStamina()];
    },
    getBonusTime: (): number => {
      calls.push({ method: "getBonusTime", args: [] });
      return 0;
    },
  };

  const bladeburner = {} as BladeburnerPort;
  for (const key of Object.keys(rawBladeburner) as (keyof BladeburnerPort)[]) {
    (bladeburner as unknown as Record<string, (...args: unknown[]) => unknown>)[key] = (
      ...args: unknown[]
    ): unknown => {
      const method = `bladeburner.${key}`;
      const fault = faults.find((entry) => entry.method === method && entry.remaining > 0);
      if (fault !== undefined) {
        fault.remaining -= 1;
        throw new Error(fault.message ?? `${method} injected fault`);
      }
      return (rawBladeburner[key] as (...a: unknown[]) => unknown)(...args);
    };
  }

  const completeOperation = (name: string, success: boolean): void => {
    const city = currentCityStats();
    const estimateMult = mults().estimate;
    switch (name) {
      case "Investigation":
        if (success) {
          improvePopulationEstimate(city, 0.4 * estimateMult);
        } else if (rng() < 0.1) {
          triggerMigration(state.city);
        }
        break;
      case "Undercover Operation":
        if (success) {
          improvePopulationEstimate(city, 0.8 * estimateMult);
        } else if (rng() < 0.15) {
          triggerMigration(state.city);
        }
        break;
      case "Sting Operation":
        if (success) {
          changePopulationByPercentage(city, -0.1, { changeEstEqually: true, nonZero: true });
        }
        city.chaos += BLADEBURNER_CONSTANTS.stingOperationChaosGain;
        break;
      case "Raid":
        if (success) {
          changePopulationByPercentage(city, -1, { changeEstEqually: true, nonZero: true });
          city.comms = Math.max(0, city.comms - 1);
        } else {
          changePopulationByPercentage(city, randomInt(-10, -5) / 10, { nonZero: true });
        }
        changeChaosByPercentage(city, randomInt(1, 5));
        break;
      case "Stealth Retirement Operation":
        if (success) {
          changePopulationByPercentage(city, -0.5, { changeEstEqually: true, nonZero: true });
        }
        changeChaosByPercentage(city, randomInt(-3, -1));
        break;
      case "Assassination":
        if (success) {
          changePopulationByCount(city, -1);
        }
        changeChaosByPercentage(city, randomInt(-5, 5));
        break;
    }
  };
  const completeContract = (name: string, success: boolean): void => {
    if (!success) {
      return;
    }
    const city = currentCityStats();
    switch (name) {
      case "Tracking":
        improvePopulationEstimateByCount(city, randomInt(100, 1000) * mults().estimate);
        break;
      case "Bounty Hunter":
        changePopulationByCount(city, -1);
        city.chaos += BLADEBURNER_CONSTANTS.bountyHunterChaosGain;
        break;
      case "Retirement":
        changePopulationByCount(city, -1);
        city.chaos += BLADEBURNER_CONSTANTS.retirementChaosGain;
        break;
    }
  };

  const completeAction = (): void => {
    const action = state.currentAction;
    if (action === null) return;
    const type = action.type as BladeburnerActionType;
    if (type === "General") {
      if (action.name === "Field Analysis") {
        state.rank += actionRankGain("General", BLADEBURNER_CONTRACTS.Tracking!, 1, 1, action.name);
        const analysisEff =
          0.04 * Math.pow(state.combatSkills.hacking, 0.3) +
          0.04 * Math.pow(state.combatSkills.intelligence, 0.9) +
          0.02 * Math.pow(state.combatSkills.charisma, 0.3);
        improvePopulationEstimate(
          currentCityStats(),
          analysisEff *
            (deps.mult("bladeburner_analysis") || 1) *
            mults().estimate,
        );
      } else if (action.name === "Hyperbolic Regeneration Chamber") {
        state.hp.current = Math.min(
          state.hp.max,
          state.hp.current + BLADEBURNER_CONSTANTS.hrcHpGain,
        );
        const max = maxStamina();
        state.stamina = Math.min(max, state.stamina + max * (BLADEBURNER_CONSTANTS.hrcStaminaGain / 100));
      } else if (action.name === "Training") {
        state.stamina = Math.max(0, state.stamina - 0.5 * BLADEBURNER_CONSTANTS.baseStaminaLoss);
        state.staminaBonus += 0.04 * mults().stamina;
      } else if (action.name === "Diplomacy") {
        changeChaosByPercentage(
          currentCityStats(),
          -diplomacyChaosReductionPercent(state.combatSkills.charisma),
        );
      }
      return;
    }
    const def =
      type === "Contracts"
        ? BLADEBURNER_CONTRACTS[action.name]!
        : type === "Operations"
          ? BLADEBURNER_OPERATIONS[action.name]!
          : BLADEBURNER_BLACKOPS[action.name]!;
    const level = type === "Contracts" || type === "Operations" ? (actionState(type, action.name)?.level ?? 1) : 1;
    state.stamina = Math.max(
      0,
      state.stamina - BLADEBURNER_CONSTANTS.baseStaminaLoss * difficultyMultiplier(type, def, level),
    );
    const chance = successChance(successParams(type, action.name));
    const success = rng() < chance;
    if (type === "Contracts" || type === "Operations") {
      const st = actionState(type, action.name)!;
      st.count = Math.max(0, st.count - 1);
      if (success) {
        st.successes += 1;
        state.rank += actionRankGain(type, def, level);
        const base =
          type === "Operations"
            ? BLADEBURNER_CONSTANTS.operationSuccessesPerLevel
            : BLADEBURNER_CONSTANTS.contractSuccessesPerLevel;
        const needed = Math.ceil(0.5 * st.maxLevel * (2 * base + (st.maxLevel - 1)));
        if (st.successes >= needed) st.maxLevel += 1;
      } else {
        st.failures += 1;
        state.rank = Math.max(0, state.rank - actionRankLoss(type, def, level));
        if (def.hpLoss > 0) {
          takeDamage(hpDamageForRoll(type, def, level, rng()));
        }
      }
      if (type === "Operations") {
        completeOperation(action.name, success);
        applyTeamCasualties(st.teamCount, success, 0);
      } else if (success) {
        completeContract(action.name, true);
      }
    } else {
      const blackDef = BLADEBURNER_BLACKOPS[action.name]!;
      const teamCount = state.blackOps[action.name]?.teamCount ?? 0;
      if (success) {
        state.blackOpsComplete += 1;
        state.rank += actionRankGain(type, blackDef, 1);
      } else {
        state.rank = Math.max(0, state.rank - actionRankLoss(type, blackDef, 1));
        if (blackDef.hpLoss > 0) {
          takeDamage(hpDamageForRoll(type, blackDef, 1, rng()));
        }
      }
      applyTeamCasualties(teamCount, success, BLADEBURNER_CONSTANTS.blackOpMinCasualties);
    }
  };

  const advanceBladeburner = (seconds: number): void => {
    const whole = Math.max(0, Math.floor(seconds));
    for (let i = 0; i < whole; i += 1) {
      for (const city of Object.values(state.cities)) {
        city.chaos = Math.max(
          0,
          city.chaos - BLADEBURNER_CONSTANTS.chaosPassiveReductionPerSecond,
        );
      }
      state.randomEventCounter -= 1;
      if (state.randomEventCounter <= 0) {
        randomEvent();
        state.randomEventCounter += randomInt(
          BLADEBURNER_CONSTANTS.eventDelayMinSeconds,
          BLADEBURNER_CONSTANTS.eventDelayMaxSeconds,
        );
      }
      const max = maxStamina();
      if (state.maxStaminaOverride === undefined) {
        // Scale current stamina with max changes (agility/training skill changes).
        state.stamina = Math.min(state.stamina, max);
      }
      state.stamina = Math.min(
        max,
        state.stamina +
          staminaGainPerSecond(
            state.combatSkills,
            mults(),
            max,
            deps.mult("bladeburner_stamina_gain") || 1,
          ),
      );
      if (state.currentAction === null) continue;
      const action = state.currentAction;
      const type = action.type as BladeburnerActionType;
      if (!actionAvailable(type, action.name)) {
        state.currentAction = null;
        state.actionTimeCurrentMs = 0;
        state.actionTimeToCompleteMs = 0;
        continue;
      }
      state.actionTimeCurrentMs += BLADEBURNER_CONSTANTS.msPerSecond;
      if (state.actionTimeCurrentMs >= state.actionTimeToCompleteMs) {
        const overflow = state.actionTimeCurrentMs - state.actionTimeToCompleteMs;
        completeAction();
        if (state.stamina <= 0) {
          state.currentAction = null;
          state.actionTimeCurrentMs = 0;
          state.actionTimeToCompleteMs = 0;
        } else if (type !== "Black Operations" && actionAvailable(type, action.name)) {
          state.actionTimeCurrentMs = overflow;
          state.actionTimeToCompleteMs = computeTimeMs(type, action.name);
        } else {
          state.currentAction = null;
          state.actionTimeCurrentMs = 0;
          state.actionTimeToCompleteMs = 0;
        }
      }
    }
  };

  const mutate = {
    setBladeburnerWorld: (patch: Partial<FixtureBladeburnerWorld>): void => {
      if (patch.inBladeburner !== undefined) state.inBladeburner = patch.inBladeburner;
      if (patch.inFaction !== undefined) state.inFaction = patch.inFaction;
      if (patch.rank !== undefined) state.rank = patch.rank;
      if (patch.skillPoints !== undefined) state.skillPoints = patch.skillPoints;
      if (patch.stamina !== undefined) state.stamina = patch.stamina;
      if (patch.maxStamina !== undefined) state.maxStaminaOverride = patch.maxStamina;
      if (patch.hpMax !== undefined) {
        state.hpMaxOverride = patch.hpMax;
        state.hp.max = patch.hpMax;
        state.hp.current = Math.min(state.hp.current, state.hp.max);
      }
      if (patch.randomEventCounter !== undefined) {
        state.randomEventCounter = patch.randomEventCounter;
      }
      if (patch.city !== undefined) state.city = patch.city;
      if (patch.teamSize !== undefined) setTeamSizeState(patch.teamSize);
      if (patch.blackOpsComplete !== undefined) state.blackOpsComplete = patch.blackOpsComplete;
      if (patch.currentAction !== undefined) {
        state.currentAction = patch.currentAction ? { ...patch.currentAction } : null;
        state.actionTimeCurrentMs = 0;
        state.actionTimeToCompleteMs =
          state.currentAction === null
            ? 0
            : computeTimeMs(
                state.currentAction.type as BladeburnerActionType,
                state.currentAction.name,
              );
      }
      if (patch.combatSkills !== undefined) {
        state.combatSkills = { ...state.combatSkills, ...patch.combatSkills };
        if (state.hpMaxOverride === undefined) {
          const ratio = state.hp.max > 0 ? Math.min(state.hp.current / state.hp.max, 1) : 0;
          state.hp.max = maxHpForDefense(state.combatSkills.defense);
          state.hp.current = Math.round(state.hp.max * ratio);
        }
      }
      if (patch.hpCurrent !== undefined) {
        state.hp.current = Math.min(Math.max(0, patch.hpCurrent), state.hp.max);
      }
      if (patch.skillLevels !== undefined) {
        for (const [name, level] of Object.entries(patch.skillLevels)) {
          state.skills[name] = level ?? 0;
        }
      }
      if (patch.contractCounts !== undefined) {
        for (const [name, count] of Object.entries(patch.contractCounts)) {
          if (state.contracts[name] !== undefined) state.contracts[name]!.count = count;
        }
      }
      if (patch.operationCounts !== undefined) {
        for (const [name, count] of Object.entries(patch.operationCounts)) {
          if (state.operations[name] !== undefined) state.operations[name]!.count = count;
        }
      }
      if (patch.cityStats !== undefined) {
        for (const [city, spec] of Object.entries(patch.cityStats)) {
          const target = state.cities[city];
          if (target !== undefined) {
            const citySpec = spec as { pop?: number; popEst?: number; comms?: number; chaos?: number };
            if (citySpec.pop !== undefined) target.pop = citySpec.pop;
            if (citySpec.popEst !== undefined) target.popEst = citySpec.popEst;
            if (citySpec.comms !== undefined) target.comms = citySpec.comms;
            if (citySpec.chaos !== undefined) target.chaos = citySpec.chaos;
          }
        }
      }
    },
    setRank: (rank: number): void => {
      state.rank = rank;
    },
    setStamina: (stamina: number): void => {
      state.stamina = stamina;
    },
    setTeamSizeAvailable: (teamSize: number): void => {
      setTeamSizeState(teamSize);
    },
    triggerRandomEvent: (): void => {
      randomEvent();
    },
    injectFault: (fault: { method: string; message?: string; times?: number }): void => {
      const method = fault.method.startsWith("bladeburner.")
        ? fault.method
        : `bladeburner.${fault.method}`;
      faults.push({
        method,
        remaining: fault.times ?? 1,
        ...(fault.message === undefined ? {} : { message: fault.message }),
      });
    },
    advanceBladeburner,
  };

  const inspect = () => ({
    inBladeburner: state.inBladeburner,
    inFaction: state.inFaction,
    rank: state.rank,
    skillPoints: state.skillPoints,
    stamina: state.stamina,
    maxStamina: maxStamina(),
    staminaPercent: (state.stamina / maxStamina()) * 100,
    hp: { ...state.hp },
    hospitalizations: state.hospitalizations,
    moneyLost: state.moneyLost,
    teamLost: state.teamLost,
    randomEventCounter: state.randomEventCounter,
    city: state.city,
    cities: Object.fromEntries(
      Object.entries(state.cities).map(([name, city]) => [name, { ...city }]),
    ),
    currentAction: state.currentAction === null ? null : { ...state.currentAction },
    teamSize: state.teamSize,
    blackOpsComplete: state.blackOpsComplete,
    skills: { ...state.skills },
    contracts: Object.fromEntries(
      Object.entries(state.contracts).map(([name, st]) => [name, { ...st }]),
    ),
    operations: Object.fromEntries(
      Object.entries(state.operations).map(([name, st]) => [name, { ...st }]),
    ),
    writes: writes.map((w) => ({ ...w, args: [...w.args] })),
  });

  const getHp = (): { current: number; max: number } => ({ ...state.hp });

  return { bladeburner, mutate, inspect, advanceBladeburner, getHp };
}
