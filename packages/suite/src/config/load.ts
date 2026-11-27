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
    factions: { ...DEFAULTS.factions, ...(candidate.factions ?? {}) },
    augmentations: { ...DEFAULTS.augmentations, ...(candidate.augmentations ?? {}) },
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
