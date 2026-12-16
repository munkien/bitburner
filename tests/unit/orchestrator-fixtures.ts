import { DEFAULTS, type Config } from "../../packages/config-schema/src/index";
import { selectBitNodeStrategy } from "../../packages/suite/src/campaign/strategy";
import type {
  AugmentationObservation,
  FactionObservation,
  Observation,
  ServerObservation,
} from "../../packages/suite/src/orchestrator/types";

export const GEN1 = "Cranial Signal Processors - Gen I";
export const GEN2 = "Cranial Signal Processors - Gen II";
export const RED_PILL = "The Red Pill";
export const DAEDALUS = "Daedalus";
export const WORLD_DAEMON = "w0r1d_d43m0n";

/** Thirty installed augmentations: the Daedalus precondition the game enforces before inviting. */
export const INSTALLED_30: readonly string[] = Array.from(
  { length: 30 },
  (_value, index) => `Installed Augmentation ${index}`,
);

export function makeServer(
  overrides: Partial<ServerObservation> & { hostname: string },
): ServerObservation {
  const { hostname, ...rest } = overrides;
  return {
    hostname,
    hasAdminRights: false,
    purchasedByPlayer: false,
    moneyAvailable: 0,
    moneyMax: 0,
    hackDifficulty: 1,
    minDifficulty: 1,
    requiredHackingSkill: 1,
    numOpenPortsRequired: 0,
    openPortCount: 0,
    maxRam: 16,
    ramUsed: 0,
    cpuCores: 1,
    ...rest,
  };
}

export function makeFaction(
  overrides: Partial<FactionObservation> & { name: string },
): FactionObservation {
  const { name, ...rest } = overrides;
  return {
    name,
    rep: 0,
    favor: 0,
    augmentations: [],
    // Test observations usually describe an already-joined faction; tests that
    // exercise joining set `isMember: false` explicitly.
    isMember: true,
    ...rest,
  };
}

export function makeAugmentation(
  overrides: Partial<AugmentationObservation> & { name: string },
): AugmentationObservation {
  const { name, ...rest } = overrides;
  return {
    name,
    price: 0,
    repRequirement: 0,
    prerequisites: [],
    factions: [],
    ...rest,
  };
}

export function makeBitnodeObservation(
  node: number,
  level = 1,
): NonNullable<Observation["bitnode"]> {
  const strategy = selectBitNodeStrategy({ node, level });
  return {
    node,
    level: strategy.level,
    multipliers: strategy.multipliers,
    multiplierSource: strategy.multiplierSource,
    strategy,
  };
}

export function makeObservation(overrides: Partial<Observation> = {}): Observation {
  return {
    tick: 0,
    now: 1_000,
    player: { money: 1_000, hackingLevel: 1, portOpeners: [] },
    home: { hostname: "home", maxRam: 4, usedRam: 0, cores: 1 },
    servers: [
      makeServer({
        hostname: "n00dles",
        moneyAvailable: 70_000,
        moneyMax: 1_750_000,
        requiredHackingSkill: 1,
      }),
    ],
    factions: [],
    augmentations: [],
    installedAugmentations: [],
    ownedAugmentations: [],
    singularityAvailable: true,
    ...overrides,
  };
}

export function makeConfig(
  overrides: {
    augmentations?: Partial<Config["augmentations"]>;
    batching?: Partial<Config["batching"]>;
    factions?: Partial<Config["factions"]>;
    spending?: Partial<Config["spending"]>;
    targeting?: Partial<Config["targeting"]>;
  } = {},
): Config {
  return {
    ...DEFAULTS,
    spending: { ...DEFAULTS.spending, ...overrides.spending },
    targeting: { ...DEFAULTS.targeting, ...overrides.targeting },
    batching: { ...DEFAULTS.batching, ...overrides.batching },
    factions: { ...DEFAULTS.factions, ...overrides.factions },
    augmentations: { ...DEFAULTS.augmentations, ...overrides.augmentations },
  };
}

/** Deep-freeze test inputs so an accidental mutation throws in strict mode. */
export function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}
