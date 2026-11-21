import { DEFAULTS, type Config } from "bitburner4-config-schema";
import bn1 from "./data/bn1.json";

export type FixtureKind = "fresh" | "fuzzedBalance" | "crashLoop";

export interface FixtureServer {
  hostname: string;
  maxMoney: number;
  money: number;
  growth: number;
  minSecurity: number;
  security: number;
  requiredHackingLevel: number;
  numOpenPortsRequired: number;
  maxRam: number;
  hackTime: number;
  neighbors: string[];
}

export interface FixturePlayer {
  hacking: number;
  money: number;
  programs: string[];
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
}

export interface FixtureAugmentation {
  name: string;
  price: number;
  repReq: number;
  prereqs: string[];
}

export interface Bn1Fixture {
  kind: FixtureKind;
  servers: FixtureServer[];
  player: FixturePlayer;
  home: FixtureHome;
  config: Config;
  factions: FixtureFaction[];
  augmentations: FixtureAugmentation[];
}

interface KindOverlay {
  money?: number;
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
  const config: Config = overlay.watchdog
    ? { ...defaults, watchdog: { ...defaults.watchdog, ...overlay.watchdog } }
    : defaults;
  const player: FixturePlayer = base.player;
  if (overlay.money !== undefined) {
    player.money = overlay.money;
  }
  return {
    kind,
    servers: base.servers,
    player,
    home: base.home,
    config,
    factions: base.factions,
    augmentations: base.augmentations,
  };
}
