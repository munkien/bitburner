import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { applyPreset, PRESET_NAMES } from "../src/presets";
import { ConfigError, validateConfig } from "../src/validate";

function clone(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

const rootConfig = JSON.parse(
  readFileSync(new URL("../../../config.json", import.meta.url), "utf8"),
) as unknown;

describe("config-schema: backdoor defaults and bounds", () => {
  it("defaults to enabled with a 60 s scan interval and accepts the root config", () => {
    expect(DEFAULTS.backdoor).toEqual({ enabled: true, scanIntervalMs: 60_000 });
    expect(validateConfig(DEFAULTS).backdoor).toEqual(DEFAULTS.backdoor);
    expect((validateConfig(rootConfig) as typeof DEFAULTS).backdoor).toEqual(DEFAULTS.backdoor);
  });

  it("loads every preset with the backdoor defaults", () => {
    for (const preset of PRESET_NAMES) {
      const merged = applyPreset(DEFAULTS, preset);
      expect(() => validateConfig(merged), preset).not.toThrow();
      expect(merged.backdoor).toEqual(DEFAULTS.backdoor);
    }
  });

  it("rejects a missing key, an unknown key and an interval below 10 s", () => {
    const missing = clone(DEFAULTS);
    delete missing.backdoor;
    expect(() => validateConfig(missing)).toThrow(ConfigError);

    const unknown = clone(DEFAULTS) as { backdoor: Record<string, unknown> };
    unknown.backdoor.extra = true;
    expect(() => validateConfig(unknown)).toThrow(ConfigError);

    const short = clone(DEFAULTS) as { backdoor: { scanIntervalMs: number } };
    short.backdoor.scanIntervalMs = 9_999;
    expect(() => validateConfig(short)).toThrow(ConfigError);

    const boundary = clone(DEFAULTS) as { backdoor: { scanIntervalMs: number } };
    boundary.backdoor.scanIntervalMs = 10_000;
    expect(validateConfig(boundary).backdoor.scanIntervalMs).toBe(10_000);
  });
});
