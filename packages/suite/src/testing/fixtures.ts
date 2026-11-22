import { DEFAULTS, deepMerge } from "bitburner4-config-schema";
import type { Config } from "../config/types.ts";
import type { StockFixture } from "./stockMarket.ts";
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
}

interface KindOverlay {
  money?: number;
  sourceFile4?: boolean;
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
