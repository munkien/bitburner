import { DEFAULTS, deepMerge } from "bitburner4-config-schema";
import type { Config } from "../config/types.ts";
import type { StockFixture } from "./stockMarket.ts";
import type {
  AugmentPair,
  BladeburnerContractName,
  FactionWorkType,
  SleeveSkills,
  TaskKey,
} from "../sleeves/types.ts";
import bn1 from "./data/bn1.json";
import crash from "./data/stocks/crash.json";
import flat from "./data/stocks/flat.json";
import rallyFive from "./data/stocks/rally-five.json";
import rallyOne from "./data/stocks/rally-one.json";
import shortRefusing from "./data/stocks/short-refusing.json";
import thinLiquidity from "./data/stocks/thin-liquidity.json";

const STOCK_FIXTURES = {
  crash,
  flat,
  "rally-five": rallyFive,
  "rally-one": rallyOne,
  "short-refusing": shortRefusing,
  "thin-liquidity": thinLiquidity,
} as const;

export type StockFixtureName = keyof typeof STOCK_FIXTURES;

/**
 * Loads a fresh deep copy of a stock fixture. Two loads are deep-equal and
 * share no references, so a test may advance or trade its copy freely.
 *
 * The JSON files describe a market scenario (rally, crash, flat, thin
 * liquidity, short refusal), never the implementation's expected output.
 */
export function loadStockFixture(name: string): StockFixture {
  if (!Object.hasOwn(STOCK_FIXTURES, name)) {
    throw new Error(`Unknown stock fixture: ${String(name)}`);
  }
  return structuredClone(STOCK_FIXTURES[name as StockFixtureName]) as unknown as StockFixture;
}

export type FixtureKind = "fresh" | "sf4" | "fuzzedBalance" | "crashLoop";

export interface FixtureServer {
  hostname: string;
  maxMoney: number;
  money: number;
  growth: number;
  minSecurity: number;
  security: number;
  baseSecurity: number;
  requiredHackingLevel: number;
  numOpenPortsRequired: number;
  maxRam: number;
  hackTime: number;
  neighbors: string[];
}

export interface FixturePlayer {
  hacking: number;
  money: number;
  /** v3.0.1 `getPlayer().numPeopleKilled`; optional for legacy fixtures (defaults to 0). */
  numPeopleKilled?: number;
  /**
   * v3.0.1 `getPlayer()` has no programs field; owned port openers are files on
   * home and are queried with `fileExists`.
   */
  multipliers: Record<string, number>;
}

export interface FixtureHome {
  hostname: string;
  maxRam: number;
  cpuCores: number;
  neighbors: string[];
}

export interface FixtureFaction {
  name: string;
  rep: number;
  favor: number;
  invited: boolean;
  augmentations: string[];
  /**
   * v3.0.1 invitation gate, reduced to the fields BN1 uses. The mock game
   * re-evaluates it every observation; the suite only ever sees the invitation.
   */
  invite?: {
    hackingLevel?: number;
    money?: number;
    installedAugmentations?: number;
  };
}

export interface FixtureAugmentation {
  name: string;
  price: number;
  repReq: number;
  prereqs: string[];
  /** v3.0.1 `hacking` multiplier granted when installed. */
  hacking?: number;
  /** v3.0.1 `hacking_exp` multiplier granted when installed. */
  hackingExp?: number;
}

/** Provenance for every pinned BN1 value: repository, tag, files and formulas. */
export interface FixtureSource {
  repo: string;
  tag: string;
  files: string[];
  derivation: string;
}

/** A value the game randomizes per save or that is legitimately zero in the source. */
export interface FixtureUnresolved {
  field: string;
  pinned: string | number;
  sourceRange?: string;
  reason: string;
}

export interface Bn1Fixture {
  kind: FixtureKind;
  source: FixtureSource;
  /**
   * A real BN1 save has no Source-File 4, so the singularity API is gated.
   * `sf4` models the review/verification profile where it is unlocked.
   */
  sourceFile4: boolean;
  servers: FixtureServer[];
  player: FixturePlayer;
  home: FixtureHome;
  config: Config;
  factions: FixtureFaction[];
  augmentations: FixtureAugmentation[];
  unresolved: FixtureUnresolved[];
  /**
   * The stock market this BN1 save starts on. BN1 has no WSE account, so the
   * market is a flat, no-access fixture: the stocks module is a clean no-op
   * until the access ladder is bought. The prices are deterministic so a
   * resumed session does not need a second fixture.
   */
  stock: StockFixture;
  /** Sleeve world overlay; absent on the BN1 kinds (no sleeve access). */
  sleeveWorld?: FixtureSleeveWorld;
  /** Gang world overlay (A6); absent means no gang and a clean no-op. */
  gangWorld?: FixtureGangWorld;
  /** Corporation world overlay (A7); absent means no corporation. */
  corporationWorld?: FixtureCorporationWorld;
  /** Bladeburner world overlay (A11); absent means not in the division. */
  bladeburnerWorld?: FixtureBladeburnerWorld;
}

/** One sleeve seeded into the fake sleeve world (spec § 13). */
export interface FixtureSleeve {
  shock: number;
  /** Default 1 (a new sleeve, `Sleeve.ts(person):78`). */
  sync?: number;
  /** Default 1. */
  memory?: number;
  /** Default Sector-12. */
  city?: string;
  /** Skill levels; experience is derived so training levels up faithfully. Default 1 (int 0). */
  skills?: Partial<SleeveSkills>;
  /** Multipliers over the v3.0.1 defaults (all 1). */
  mults?: Partial<Record<string, number>>;
  /**
   * Initial live task as a TaskKey (spec § 6.3). Default: RECOVERY while
   * shocked (the game constructor, `Sleeve.ts(person):80-83`), else IDLE.
   */
  task?: TaskKey;
  /** What `getSleevePurchasableAugs` lists, regardless of shock (as the game does). */
  purchasableAugs?: AugmentPair[];
}

/** A faction the sleeves may work, with the work types it offers. */
export interface FixtureSleeveFaction {
  name: string;
  member: boolean;
  offers: FactionWorkType[];
}

/**
 * The sleeve/Bladeburner/gang overlay of a fixture (spec § 13). Absent means a
 * BitNode-1 save with no Source-File 10: every `ns.sleeve` call throws.
 */
export interface FixtureSleeveWorld {
  bitNode: number;
  sourceFile2?: number;
  sourceFile3?: number;
  sourceFile6?: number;
  sourceFile7?: number;
  sourceFile10: number;
  /** A BitNode-option override of the **active** SF10 level (access uses it; the count does not). */
  sourceFile10Override?: number;
  sleeves: FixtureSleeve[];
  /** Member of The Covenant (adds it to `getPlayer().factions`). */
  covenantMember?: boolean;
  /** 0..5; drives `getSleeveCost`. */
  covenantSleevesBought?: number;
  inBladeburner?: boolean;
  /** Remaining count per contract; required for `getActionCountRemaining` while in Bladeburner. */
  contractCounts?: Record<BladeburnerContractName, number>;
  /** The player's gang faction, or null/absent without a gang. */
  gangFaction?: string | null;
  /** `getPlayer().karma`; default 0. */
  karma?: number;
  factions?: FixtureSleeveFaction[];
  /** `getResetInfo()` timestamps; default the clock start. */
  lastAugReset?: number;
  lastNodeReset?: number;
  /** Seed of the crime success RNG (process model only). */
  rngSeed?: number;
}

/**
 * Per-kind fixture overlays. The `sf4` profile represents a mature unlocked
 * run already past the default Homicide kill target (30), while `fresh` keeps
 * the real zero-kill start.
 */
interface KindOverlay {
  money?: number;
  sourceFile4?: boolean;
  numPeopleKilled?: number;
  watchdog?: Partial<Config["watchdog"]>;
}

const KINDS: Record<FixtureKind, KindOverlay> = bn1.kinds;

/**
 * Loads a fresh deep copy of the BN1 fixture. Two loads of the same kind are
 * deep-equal and share no references, so a test may mutate its copy freely.
 */
export function loadBn1Fixture(kind: FixtureKind): Bn1Fixture {
  if (!Object.hasOwn(KINDS, kind)) {
    throw new Error(`Unknown BN1 fixture kind: ${String(kind)}`);
  }
  const overlay = KINDS[kind];
  const base = structuredClone(bn1);
  const defaults = structuredClone(DEFAULTS);
  // The BN1 profile is a complete, validated config: DEFAULTS overlaid with the
  // fixture's BN1-safe values (a reserve the early economy can actually meet,
  // and the full augmentation priority the completion chain needs).
  const profile = deepMerge(defaults, base.config);
  const config: Config = overlay.watchdog
    ? deepMerge(profile, { watchdog: overlay.watchdog })
    : profile;
  const player: FixturePlayer = base.player;
  if (overlay.money !== undefined) {
    player.money = overlay.money;
  }
  if (overlay.numPeopleKilled !== undefined) {
    player.numPeopleKilled = overlay.numPeopleKilled;
  }
  return {
    kind,
    source: base.source,
    sourceFile4: (overlay.sourceFile4 ?? base.sourceFile4) === true,
    servers: base.servers,
    player,
    home: base.home,
    config,
    factions: base.factions,
    augmentations: base.augmentations,
    unresolved: base.unresolved,
    stock: {
      ...loadStockFixture("flat"),
      name: "bn1",
      description:
        "Fresh BN1 save: no WSE account, so no market access. Flat, deterministic prices in case a run buys access.",
      access: "none",
    },
  };
}

/** One gang member seeded into the fake gang world. */
export interface FixtureGangMember {
  name: string;
  task?: string;
  earnedRespect?: number;
  /** Skill levels (default 1 each); experience is derived from the level. */
  skills?: Partial<Record<"hack" | "str" | "def" | "dex" | "agi" | "cha", number>>;
  upgrades?: readonly string[];
  augmentations?: readonly string[];
  ascPoints?: Partial<Record<"hack" | "str" | "def" | "dex" | "agi" | "cha", number>>;
}

/** A rival gang seeded into the fake territory map. */
export interface FixtureRivalGang {
  name: string;
  power: number;
  territory: number;
}

/** The fake gang overlay (A6). Absent means the player has no gang. */
export interface FixtureGangWorld {
  faction?: string | null;
  isHacking?: boolean;
  respect?: number;
  wanted?: number;
  territory?: number;
  power?: number;
  territoryWarfareEngaged?: boolean;
  members?: readonly FixtureGangMember[];
  rivals?: readonly FixtureRivalGang[];
  rngSeed?: number;
  /** BitNode / SF2 access overlay used by the gang launcher tests. */
  bitNode?: number;
  sourceFile2?: number;
}

/** A copy of `fixture` with a sleeve world overlay (spec § 13); the input is not modified. */
export function withSleeveWorld(fixture: Bn1Fixture, world: FixtureSleeveWorld): Bn1Fixture {
  return { ...fixture, sleeveWorld: structuredClone(world) };
}

/** One material seeded into a fake corporation warehouse. */
export interface FixtureCorpMaterial {
  stored?: number;
  desiredSellAmount?: string | number;
  desiredSellPrice?: string | number;
  buyAmount?: number;
}

/** One division seeded into the fake corporation world. */
export interface FixtureCorpDivision {
  name: string;
  industry: import("../corporation/types.ts").CorpIndustryName;
  city?: import("../corporation/types.ts").CorpCityName;
  officeSize?: number;
  employees?: Partial<Record<import("../corporation/types.ts").CorpJob, number>>;
  warehouseSize?: number;
  materials?: Readonly<Record<string, FixtureCorpMaterial>>;
}

/** The fake corporation overlay (A7). */
export interface FixtureCorporationWorld {
  bitNode?: number;
  sourceFile3?: number;
  corporation?: null | {
    name?: string;
    funds?: number;
    public?: boolean;
    fundingRound?: number;
    unlocks?: readonly import("../corporation/types.ts").CorpUnlockName[];
    divisions?: readonly FixtureCorpDivision[];
  };
}

/** The fake Bladeburner overlay (A11). */
export interface FixtureBladeburnerWorld {
  bitNode?: number;
  sourceFile6?: number;
  sourceFile7?: number;
  inBladeburner?: boolean;
  inFaction?: boolean;
  rank?: number;
  skillPoints?: number;
  stamina?: number;
  maxStamina?: number;
  staminaBonus?: number;
  hpCurrent?: number;
  hpMax?: number;
  randomEventCounter?: number;
  city?: string;
  currentAction?: { type: string; name: string } | null;
  teamSize?: number;
  blackOpsComplete?: number;
  combatSkills?: Partial<import("../bladeburner/types.ts").BladeburnerPlayerSkills>;
  skillLevels?: Partial<Record<import("../bladeburner/types.ts").BladeburnerSkillName, number>>;
  contractCounts?: Readonly<Record<string, number>>;
  operationCounts?: Readonly<Record<string, number>>;
  cityStats?: Readonly<Record<string, {
    pop?: number;
    popEst?: number;
    comms?: number;
    chaos?: number;
  }>>;
  rngSeed?: number;
}

/** A copy of `fixture` with a gang world overlay (A6); the input is not modified. */
export function withGangWorld(fixture: Bn1Fixture, world: FixtureGangWorld): Bn1Fixture {
  const sleeve: FixtureSleeveWorld = fixture.sleeveWorld ?? {
    bitNode: world.bitNode ?? 1,
    sourceFile10: 0,
    sleeves: [],
  };
  return {
    ...fixture,
    sleeveWorld: structuredClone({
      ...sleeve,
      bitNode: world.bitNode ?? sleeve.bitNode,
      ...(world.sourceFile2 === undefined ? {} : { sourceFile2: world.sourceFile2 }),
    }),
    gangWorld: structuredClone(world),
  };
}

/** A copy of `fixture` with a corporation world overlay (A7). */
export function withCorporationWorld(
  fixture: Bn1Fixture,
  world: FixtureCorporationWorld,
): Bn1Fixture {
  const sleeve: FixtureSleeveWorld = fixture.sleeveWorld ?? {
    bitNode: world.bitNode ?? 1,
    sourceFile10: 0,
    sleeves: [],
  };
  return {
    ...fixture,
    sleeveWorld: structuredClone({
      ...sleeve,
      bitNode: world.bitNode ?? sleeve.bitNode,
      ...(world.sourceFile3 === undefined ? {} : { sourceFile3: world.sourceFile3 }),
    }),
    corporationWorld: structuredClone(world),
  };
}

/** A copy of `fixture` with a Bladeburner world overlay (A11). */
export function withBladeburnerWorld(
  fixture: Bn1Fixture,
  world: FixtureBladeburnerWorld,
): Bn1Fixture {
  const sleeve: FixtureSleeveWorld = fixture.sleeveWorld ?? {
    bitNode: world.bitNode ?? 1,
    sourceFile10: 0,
    sleeves: [],
  };
  return {
    ...fixture,
    sleeveWorld: structuredClone({
      ...sleeve,
      bitNode: world.bitNode ?? sleeve.bitNode,
      ...(world.sourceFile6 === undefined ? {} : { sourceFile6: world.sourceFile6 }),
      ...(world.sourceFile7 === undefined ? {} : { sourceFile7: world.sourceFile7 }),
    }),
    bladeburnerWorld: structuredClone(world),
  };
}
