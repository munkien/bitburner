import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { applyPreset, PRESET_NAMES } from "../src/presets";
import type { Config } from "../src/types";
import { ConfigError, validateConfig } from "../src/validate";

function clone(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function child(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return value[key] as Record<string, unknown>;
}

const rootConfig = JSON.parse(
  readFileSync(new URL("../../../config.json", import.meta.url), "utf8"),
) as unknown;

describe("config-schema: validateConfig", () => {
  it("accepts the default config", () => {
    expect(validateConfig(DEFAULTS)).toEqual(DEFAULTS);
  });

  it("accepts the root config.json", () => {
    const config = validateConfig(rootConfig) as Config;
    expect(config.preset).toBe("balanced");
    expect(config.spending.homeRam.cap).toBe(5);
    expect(config.spending.homeRam.baseRam).toBe(4);
    expect(config.batching.ratioTolerance).toBe(0.05);
    expect(config.batching.stealLimit).toBe(0.5);
  });

  it("defaults to a 5% ratio tolerance and a 50% steal limit", () => {
    expect(DEFAULTS.batching.ratioTolerance).toBe(0.05);
    expect(DEFAULTS.batching.stealLimit).toBe(0.5);
  });

  it("rejects a batching config without stealLimit", () => {
    const bad = clone(DEFAULTS);
    delete (child(bad, "batching") as { stealLimit?: number }).stealLimit;
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a steal limit above one", () => {
    const bad = clone(DEFAULTS);
    child(bad, "batching").stealLimit = 1.5;
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a misspelled cap (additionalProperties: false)", () => {
    const bad = clone(DEFAULTS);
    const homeRam = child(child(bad, "spending"), "homeRam") as {
      cap?: number;
      caps?: number | undefined;
    };
    const cap = homeRam.cap as number;
    homeRam.caps = cap;
    delete homeRam.cap;
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a negative spending reserve (minimum)", () => {
    const bad = clone(DEFAULTS);
    child(bad, "spending").reserve = -1;
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a missing required top-level key", () => {
    const bad = clone(DEFAULTS);
    delete bad.watchdog;
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects an unknown top-level key", () => {
    const bad = clone(DEFAULTS);
    bad.surprise = 1;
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });
});

describe("config-schema: applyPreset", () => {
  it("merges preset overlays over the defaults", () => {
    const conservative = applyPreset(DEFAULTS, "conservative");
    expect(conservative.preset).toBe("conservative");
    expect(conservative.spending.homeRam.cap).toBeLessThan(DEFAULTS.spending.homeRam.cap);
    expect(conservative.spending.augmentations.cap).toBeLessThan(
      DEFAULTS.spending.augmentations.cap,
    );
    expect(conservative.spending.cloudServers.cap).toBeLessThan(DEFAULTS.spending.cloudServers.cap);
    expect(conservative.spending.reserve).toBeGreaterThan(DEFAULTS.spending.reserve);
    expect(() => validateConfig(conservative)).not.toThrow();
  });

  it("reproduces the defaults for the balanced preset", () => {
    expect(applyPreset(DEFAULTS, "balanced")).toEqual(DEFAULTS);
  });

  it("produces valid configs for every preset", () => {
    for (const preset of PRESET_NAMES) {
      const merged = applyPreset(DEFAULTS, preset);
      expect(merged.preset).toBe(preset);
      expect(() => validateConfig(merged)).not.toThrow();
    }
  });
});
