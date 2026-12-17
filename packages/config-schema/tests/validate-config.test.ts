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
    expect(config.spending.cloudServers.cap).toBe(DEFAULTS.spending.cloudServers.cap);
    expect(config.batching.ratioTolerance).toBe(0.05);
    expect(config.batching.stealLimit).toBe(0.5);
  });

  it("defaults the cloud server cap to the game base limit", () => {
    expect(DEFAULTS.spending.cloudServers.cap).toBe(25);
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

describe("config-schema: stocks block", () => {
  function mutateStocks(
    mutator: (stocks: Record<string, unknown>) => void,
  ): Record<string, unknown> {
    const bad = clone(DEFAULTS);
    mutator(child(bad, "stocks"));
    return bad;
  }

  it("accepts the documented stock defaults", () => {
    const config = validateConfig(DEFAULTS);
    expect(config.stocks.entryThreshold).toBe(0.1);
    expect(config.stocks.access).toEqual({
      enabled: true,
      netWorthMultiple: 5,
      spendCap: 50_000_000_000,
    });
    expect(config.stocks.tuning).toEqual({
      enabled: true,
      minThreshold: 0.05,
      maxThreshold: 0.25,
      minFractionFloor: 0.01,
      minFractionCeiling: 0.1,
      ewmaAlpha: 0.2,
    });
    expect(config.stocks.actEveryStockUpdates).toBe(1);
    expect(config.stocks.statusEveryTicks).toBe(1);
  });

  it("accepts the root config.json stocks block", () => {
    const config = validateConfig(rootConfig);
    expect(config.stocks.enabled).toBe(true);
    expect(config.stocks.limitOffsetFraction).toBe(0.002);
  });

  const outOfBounds: ReadonlyArray<
    readonly [name: string, mutate: (stocks: Record<string, unknown>) => void]
  > = [
    ["netWorthMultiple", (s) => (child(s, "access").netWorthMultiple = 0.5)],
    ["spendCap", (s) => (child(s, "access").spendCap = -1)],
    ["entryThreshold", (s) => (s.entryThreshold = 0.41)],
    ["minFraction", (s) => (s.minFraction = 0.0001)],
    ["maxFraction", (s) => (s.maxFraction = 0.04)],
    ["perPositionLossLimit", (s) => (s.perPositionLossLimit = 0.51)],
    ["portfolioLossLimit", (s) => (s.portfolioLossLimit = 0.81)],
    ["ewmaAlpha", (s) => (child(s, "tuning").ewmaAlpha = 0)],
    ["actEveryStockUpdates", (s) => (s.actEveryStockUpdates = 0)],
    ["limitOffsetFraction", (s) => (s.limitOffsetFraction = 0.06)],
    ["statusEveryTicks", (s) => (s.statusEveryTicks = 0)],
  ];

  for (const [key, mutate] of outOfBounds) {
    it(`rejects out-of-bounds stocks.${key} with a message naming it`, () => {
      const bad = mutateStocks(mutate);
      expect(() => validateConfig(bad)).toThrow(ConfigError);
      try {
        validateConfig(bad);
      } catch (error) {
        expect((error as Error).message).toContain(key);
      }
    });
  }

  const badRelations: ReadonlyArray<
    readonly [name: string, mutate: (stocks: Record<string, unknown>) => void]
  > = [
    ["minThreshold", (s) => (child(s, "tuning").minThreshold = 0.1)],
    ["maxThreshold", (s) => (child(s, "tuning").maxThreshold = 0.05)],
    ["minFractionFloor", (s) => (child(s, "tuning").minFractionFloor = 0.05)],
    ["minFractionCeiling", (s) => (child(s, "tuning").minFractionCeiling = 0.005)],
    [
      "minFraction",
      (s) => {
        s.minFraction = 0.2;
        s.maxFraction = 0.1;
      },
    ],
  ];

  for (const [key, mutate] of badRelations) {
    it(`rejects a stocks.tuning relation naming ${key}`, () => {
      const bad = mutateStocks(mutate);
      expect(() => validateConfig(bad)).toThrow(ConfigError);
      try {
        validateConfig(bad);
      } catch (error) {
        expect((error as Error).message).toContain(key);
      }
    });
  }

  it("rejects an unknown stocks key", () => {
    const bad = mutateStocks((s) => {
      s.tradeEverything = true;
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a stocks block missing a required key", () => {
    const bad = mutateStocks((s) => {
      delete s.tuning;
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("merges stock preset overlays over the defaults", () => {
    const conservative = applyPreset(DEFAULTS, "conservative");
    expect(conservative.stocks.access.netWorthMultiple).toBe(8);
    expect(conservative.stocks.entryThreshold).toBe(0.15);
    expect(conservative.stocks.tuning.maxThreshold).toBe(0.3);
    expect(conservative.stocks.actEveryStockUpdates).toBe(DEFAULTS.stocks.actEveryStockUpdates);
    expect(() => validateConfig(conservative)).not.toThrow();

    const aggressive = applyPreset(DEFAULTS, "aggressive");
    expect(aggressive.stocks.entryThreshold).toBe(0.08);
    expect(aggressive.stocks.access.netWorthMultiple).toBe(3);
    expect(aggressive.stocks.tuning.minFractionFloor).toBe(0.02);
    expect(() => validateConfig(aggressive)).not.toThrow();

    expect(applyPreset(DEFAULTS, "balanced").stocks).toEqual(DEFAULTS.stocks);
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
