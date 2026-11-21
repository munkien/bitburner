/**
 * In-game entrypoint. Wiring only: config load, ledger load, watchdog arm, loop.
 * Every decision belongs to the orchestrator.
 *
 * Run on `home` after pushing the tree: `run main.ts`
 */
import { runOrchestrator } from "./orchestrator/index.ts";
import { DEFAULTS } from "./config/defaults.ts";
import type { NsPort } from "./orchestrator/ns.ts";
import type { Config } from "./config/types.ts";

export const CONFIG_PATH = "/data/config.json";

/** Merge the operator's config over the in-game defaults, ignoring unknown keys. */
export function mergeConfig(raw: unknown): { config: Config; warnings: string[] } {
  const warnings: string[] = [];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { config: DEFAULTS, warnings: ["config: not an object; using defaults"] };
  }
  const candidate = raw as Partial<Config> & { preset?: unknown };
  const preset = typeof candidate.preset === "string" ? candidate.preset : DEFAULTS.preset;
  const config: Config = {
    ...DEFAULTS,
    ...candidate,
    preset: preset as Config["preset"],
    spending: { ...DEFAULTS.spending, ...(candidate.spending ?? {}) },
    targeting: { ...DEFAULTS.targeting, ...(candidate.targeting ?? {}) },
    batching: { ...DEFAULTS.batching, ...(candidate.batching ?? {}) },
    factions: { ...DEFAULTS.factions, ...(candidate.factions ?? {}) },
    augmentations: { ...DEFAULTS.augmentations, ...(candidate.augmentations ?? {}) },
    watchdog: { ...DEFAULTS.watchdog, ...(candidate.watchdog ?? {}) },
    logging: { ...DEFAULTS.logging, ...(candidate.logging ?? {}) },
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

export async function main(ns: NsPort): Promise<void> {
  ns.tprint(`[suite] starting BN1 run`);

  let raw: unknown = {};
  if (ns.fileExists(CONFIG_PATH, "home")) {
    try {
      raw = JSON.parse(ns.read(CONFIG_PATH));
    } catch {
      ns.tprint(`[suite] ${CONFIG_PATH} is not valid JSON; using defaults`);
    }
  } else {
    ns.tprint(`[suite] no ${CONFIG_PATH}; using built-in balanced defaults`);
  }

  const { config, warnings } = mergeConfig(raw);
  for (const warning of warnings) {
    ns.tprint(`[suite] ${warning}`);
  }

  const run = await runOrchestrator({
    ns,
    config,
    tickDelayMs: 1_000,
  });

  ns.tprint(`[suite] stopped: ${run.stoppedBecause} after ${run.ticks} ticks`);
  if (run.status.warnings.length > 0) {
    for (const warning of run.status.warnings) {
      ns.tprint(`[suite] warning: ${warning}`);
    }
  }
}
