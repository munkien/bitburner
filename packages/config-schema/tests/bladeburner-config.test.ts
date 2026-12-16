import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { applyPreset, PRESET_NAMES } from "../src/presets";
import { ConfigError, validateConfig } from "../src/validate";

const rootConfig = JSON.parse(
  readFileSync(new URL("../../../config.json", import.meta.url), "utf8"),
) as unknown;

function cloneDefaults(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(DEFAULTS)) as Record<string, unknown>;
}

function withBladeburner(mutate: (block: Record<string, unknown>) => void): Record<string, unknown> {
  const config = cloneDefaults();
  mutate(config["bladeburner"] as Record<string, unknown>);
  return config;
}

const newDefaults = {
  cityPolicy: "stay",
  minCityPopulation: 500_000_000,
  maxCityChaos: 100,
  minCityCommunities: 1,
  chaosReductionThreshold: 50,
  chaosReductionTarget: 25,
  hpLowPercent: 30,
  hpHighPercent: 70,
  hpSafetyPercent: 10,
} as const;

describe("config-schema: Bladeburner depth defaults and presets", () => {
  it("uses the documented balanced defaults and matches root config.json", () => {
    expect(DEFAULTS.bladeburner).toMatchObject(newDefaults);
    expect(validateConfig(rootConfig).bladeburner).toMatchObject(newDefaults);
  });

  it("loads every preset with valid city/chaos/HP thresholds", () => {
    for (const preset of PRESET_NAMES) {
      const merged = applyPreset(DEFAULTS, preset);
      expect(() => validateConfig(merged), preset).not.toThrow();
      expect(merged.bladeburner).toMatchObject(newDefaults);
    }
  });
});

describe("config-schema: Bladeburner depth bounds and cross-field rules", () => {
  const rejections: ReadonlyArray<readonly [string, (block: Record<string, unknown>) => void]> = [
    ["cityPolicy", (b) => (b.cityPolicy = "random")],
    ["minCityPopulation", (b) => (b.minCityPopulation = -1)],
    ["maxCityChaos", (b) => (b.maxCityChaos = -0.1)],
    ["minCityCommunities", (b) => (b.minCityCommunities = -1)],
    ["minCityCommunities", (b) => (b.minCityCommunities = 1.5)],
    ["chaosReductionThreshold", (b) => (b.chaosReductionThreshold = -1)],
    ["chaosReductionTarget", (b) => (b.chaosReductionTarget = -0.1)],
    ["hpLowPercent", (b) => (b.hpLowPercent = -1)],
    ["hpLowPercent", (b) => (b.hpLowPercent = 101)],
    ["hpHighPercent", (b) => (b.hpHighPercent = -1)],
    ["hpHighPercent", (b) => (b.hpHighPercent = 101)],
    ["hpSafetyPercent", (b) => (b.hpSafetyPercent = -1)],
    ["hpSafetyPercent", (b) => (b.hpSafetyPercent = 101)],
  ];

  for (const [key, mutate] of rejections) {
    it(`rejects invalid bladeburner.${key}`, () => {
      expect(() => validateConfig(withBladeburner(mutate))).toThrow(ConfigError);
    });
  }

  it("rejects hpLowPercent above hpHighPercent", () => {
    const bad = withBladeburner((b) => {
      b.hpLowPercent = 80;
      b.hpHighPercent = 60;
    });
    expect(() => validateConfig(bad)).toThrow(/hpLowPercent .* must not exceed hpHighPercent/);
  });

  it("rejects chaosReductionTarget above chaosReductionThreshold", () => {
    const bad = withBladeburner((b) => {
      b.chaosReductionThreshold = 20;
      b.chaosReductionTarget = 30;
    });
    expect(() => validateConfig(bad)).toThrow(
      /chaosReductionTarget .* must not exceed chaosReductionThreshold/,
    );
  });

  it("accepts threshold endpoints and equal hysteresis bounds", () => {
    const ok = validateConfig(
      withBladeburner((b) => {
        b.minCityPopulation = 0;
        b.maxCityChaos = 0;
        b.minCityCommunities = 0;
        b.chaosReductionThreshold = 0;
        b.chaosReductionTarget = 0;
        b.hpLowPercent = 0;
        b.hpHighPercent = 0;
        b.hpSafetyPercent = 0;
      }),
    );
    expect(ok.bladeburner.hpLowPercent).toBe(0);
    expect(ok.bladeburner.cityPolicy).toBe("stay");
  });

  it("accepts chaos thresholds above 1000 because game chaos has no cap", () => {
    const highChaos = validateConfig(
      withBladeburner((b) => {
        b.maxCityChaos = 5000;
        b.chaosReductionThreshold = 5000;
        b.chaosReductionTarget = 4000;
      }),
    );
    expect(highChaos.bladeburner.chaosReductionThreshold).toBe(5000);
  });
});
