/**
 * Game-side config loading.
 *
 * The game resolves every import specifier itself and cannot resolve workspace
 * package names, so the suite carries its own `DEFAULTS` and merges the
 * operator's `/data/config.json` over it. Both `main.ts` and the contracts
 * worker import this module so they read one identical config.
 *
 * Unknown top-level keys are dropped from the merged config (the game may carry
 * fields written by a newer suite); a negative spending reserve is refused and warned about.
 */
import { DEFAULTS } from "./defaults.ts";
import type { Config } from "./types.ts";

/**
 * The game-side config every suite entrypoint (main and the contracts worker)
 * reads. Kept here so importing it never pulls the orchestrator into a worker.
 */
export const CONFIG_PATH = "/data/config.json";

/** A plain object, or an empty one for anything else (a string would spread its characters). */
function plain<T extends object>(value: unknown): Partial<T> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Partial<T>)
    : {};
}

/**
 * Merge a partial `sleeves` block over the defaults one nesting level at a
 * time. `phases.order` (a priority list) and `bitnodeOverrides` (a per-BitNode
 * map validated by the worker) replace the defaults wholesale. Leaf values are
 * not validated here; `resolveSleevesConfig` checks them in game (spec § 7.8).
 */
function mergeSleeves(raw: unknown): Config["sleeves"] {
  const base = DEFAULTS.sleeves;
  const candidate: Partial<Config["sleeves"]> = plain(raw);
  const phases: Partial<Config["sleeves"]["phases"]> = plain(candidate.phases);
  // Keyed access, not `phases.<name>`: this module is in `main.ts`'s bundle,
  // and a `.bladeburner` member reference there reads as a namespace
  // reference to the RAM-boundary checks (spec § 9.9, acceptance A7).
  const nested = <K extends Exclude<keyof Config["sleeves"]["phases"], "order">>(
    key: K,
  ): Config["sleeves"]["phases"][K] =>
    ({ ...(base.phases[key] as object), ...plain(phases[key]) }) as Config["sleeves"]["phases"][K];
  return {
    ...base,
    ...candidate,
    phases: {
      ...base.phases,
      ...phases,
      order: phases.order ?? base.phases.order,
      sync: nested("sync"),
      faction: nested("faction"),
      bladeburner: nested("bladeburner"),
      crime: nested("crime"),
      gym: nested("gym"),
      travel: nested("travel"),
    },
    augs: { ...base.augs, ...plain(candidate.augs) },
    covenant: { ...base.covenant, ...plain(candidate.covenant) },
    bitnodeOverrides: candidate.bitnodeOverrides ?? base.bitnodeOverrides,
  };
}

function mergeFactions(raw: unknown): Config["factions"] {
  const base = DEFAULTS.factions;
  const candidate: Partial<Config["factions"]> = plain(raw);
  const policyCandidate: Partial<Config["factions"]["reputationPolicy"]> = plain(
    candidate.reputationPolicy,
  );
  return {
    ...base,
    ...candidate,
    reputationPolicy: {
      ...base.reputationPolicy,
      ...policyCandidate,
      bitnodeOverrides:
        policyCandidate.bitnodeOverrides ?? base.reputationPolicy.bitnodeOverrides,
    },
  };
}

function mergeAugmentations(raw: unknown): Config["augmentations"] {
  const base = DEFAULTS.augmentations;
  const candidate: Partial<Config["augmentations"]> = plain(raw);
  return {
    ...base,
    ...candidate,
    priority: candidate.priority ?? base.priority,
    bitnodeOverrides: candidate.bitnodeOverrides ?? base.bitnodeOverrides,
  };
}

/** Merge the operator's config over the in-game defaults, dropping unknown top-level keys. */
export function mergeConfig(raw: unknown): { config: Config; warnings: string[] } {
  const warnings: string[] = [];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { config: DEFAULTS, warnings: ["config: not an object; using defaults"] };
  }
  const candidate = raw as Partial<Config> & { preset?: unknown };
  const preset = typeof candidate.preset === "string" ? candidate.preset : DEFAULTS.preset;
  // Every Config key is listed explicitly (no `...candidate` spread), so the
  // type checker enforces completeness and unknown top-level keys are dropped.
  const config: Config = {
    preset: preset as Config["preset"],
    spending: { ...DEFAULTS.spending, ...(candidate.spending ?? {}) },
    targeting: { ...DEFAULTS.targeting, ...(candidate.targeting ?? {}) },
    batching: { ...DEFAULTS.batching, ...(candidate.batching ?? {}) },
    factions: mergeFactions(candidate.factions),
    augmentations: mergeAugmentations(candidate.augmentations),
    watchdog: { ...DEFAULTS.watchdog, ...(candidate.watchdog ?? {}) },
    logging: { ...DEFAULTS.logging, ...(candidate.logging ?? {}) },
    stocks: {
      ...DEFAULTS.stocks,
      ...(candidate.stocks ?? {}),
      access: { ...DEFAULTS.stocks.access, ...(candidate.stocks?.access ?? {}) },
      tuning: { ...DEFAULTS.stocks.tuning, ...(candidate.stocks?.tuning ?? {}) },
    },
    hacknet: {
      ...DEFAULTS.hacknet,
      ...(candidate.hacknet ?? {}),
      // The spend list is a priority order, not a map: a provided list replaces
      // the default list wholesale.
      hashSpend: candidate.hacknet?.hashSpend ?? DEFAULTS.hacknet.hashSpend,
    },
    contracts: { ...DEFAULTS.contracts, ...(candidate.contracts ?? {}) },
    backdoor: { ...DEFAULTS.backdoor, ...(candidate.backdoor ?? {}) },
    crime: { ...DEFAULTS.crime, ...(candidate.crime ?? {}) },
    sleeves: mergeSleeves(candidate.sleeves),
    gang: { ...DEFAULTS.gang, ...(candidate.gang ?? {}) },
    corporation: { ...DEFAULTS.corporation, ...(candidate.corporation ?? {}) },
    bladeburner: {
      ...DEFAULTS.bladeburner,
      ...(candidate.bladeburner ?? {}),
      skillPriority: candidate.bladeburner?.skillPriority ?? DEFAULTS.bladeburner.skillPriority,
    },
    campaign: {
      ...DEFAULTS.campaign,
      ...(candidate.campaign ?? {}),
      sequence: candidate.campaign?.sequence ?? DEFAULTS.campaign.sequence,
    },
    fresh: { ...DEFAULTS.fresh, ...(candidate.fresh ?? {}) },
  };
  const merged: Config =
    config.spending.reserve < 0
      ? (() => {
          warnings.push("config: negative reserve ignored; using default");
          return {
            ...config,
            spending: { ...config.spending, reserve: DEFAULTS.spending.reserve },
          };
        })()
      : config;
  return { config: merged, warnings };
}

/**
 * Read and merge `/data/config.json` from home. A missing file or invalid JSON
 * falls back to the defaults with a warning; this never throws on bad content.
 */
export function loadConfigFile(io: {
  fileExists(path: string, host?: string): boolean;
  read(path: string): string;
}): { config: Config; warnings: string[] } {
  if (!io.fileExists(CONFIG_PATH, "home")) {
    const merged = mergeConfig({});
    return {
      config: merged.config,
      warnings: [`no ${CONFIG_PATH}; using built-in balanced defaults`, ...merged.warnings],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(io.read(CONFIG_PATH));
  } catch {
    const merged = mergeConfig({});
    return {
      config: merged.config,
      warnings: [`${CONFIG_PATH} is not valid JSON; using defaults`, ...merged.warnings],
    };
  }
  return mergeConfig(raw);
}
