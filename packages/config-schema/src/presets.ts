import { readFileSync } from "node:fs";
import { deepMerge } from "./merge";
import type { Config, PresetName } from "./types";

export const PRESET_NAMES = [
  "conservative",
  "balanced",
  "aggressive",
] as const satisfies readonly PresetName[];

function readOverlay(preset: PresetName): Record<string, unknown> {
  const url = new URL(`../presets/${preset}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Record<string, unknown>;
}

/**
 * Merge a preset's partial overlay over the base config and record the
 * applied preset name. Throws if the preset is unknown.
 */
export function applyPreset(base: Config, preset: PresetName): Config {
  return { ...deepMerge(base, readOverlay(preset)), preset };
}
