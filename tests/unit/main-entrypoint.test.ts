import { describe, expect, it } from "vitest";
import { DEFAULTS as schemaDefaults, validateConfig } from "../../packages/config-schema/src/index";
import { DEFAULTS as suiteDefaults } from "../../packages/suite/src/config/defaults";
import { mergeConfig } from "../../packages/suite/src/main";

describe("in-game entrypoint", () => {
  it("keeps the in-game defaults in sync with the config schema", () => {
    expect(suiteDefaults).toEqual(schemaDefaults);
  });

  it("merges an operator config over the defaults", () => {
    const { config, warnings } = mergeConfig({ preset: "conservative", spending: { reserve: 5 } });

    expect(warnings).toEqual([]);
    expect(config.preset).toBe("conservative");
    expect(config.spending.reserve).toBe(5);
    // Untouched sections keep their defaults.
    expect(config.watchdog).toEqual(suiteDefaults.watchdog);
    expect(config.targeting).toEqual(suiteDefaults.targeting);
  });

  it("falls back to defaults and warns on a non-object config", () => {
    const { config, warnings } = mergeConfig(["not", "an", "object"]);

    expect(config).toEqual(suiteDefaults);
    expect(warnings.join(" ")).toMatch(/not an object/i);
  });

  it("refuses a negative reserve", () => {
    const { config, warnings } = mergeConfig({ spending: { reserve: -1 } });

    expect(config.spending.reserve).toBe(suiteDefaults.spending.reserve);
    expect(warnings.join(" ")).toMatch(/negative reserve/i);
  });

  it("keeps nested stock access and tuning defaults when a partial stocks block is supplied", () => {
    const { config, warnings } = mergeConfig({ stocks: { access: { netWorthMultiple: 3 } } });

    expect(warnings).toEqual([]);
    expect(config.stocks.access).toEqual({
      enabled: suiteDefaults.stocks.access.enabled,
      netWorthMultiple: 3,
      spendCap: suiteDefaults.stocks.access.spendCap,
    });
    expect(config.stocks.tuning).toEqual(suiteDefaults.stocks.tuning);
    expect(config.stocks.entryThreshold).toBe(suiteDefaults.stocks.entryThreshold);
    expect(config.stocks.minFraction).toBe(suiteDefaults.stocks.minFraction);
    expect(config.stocks.maxFraction).toBe(suiteDefaults.stocks.maxFraction);
    expect(config.stocks.enabled).toBe(suiteDefaults.stocks.enabled);
    expect(validateConfig(config)).toEqual(config);
  });

  it("keeps nested stock access defaults when a partial tuning block is supplied", () => {
    const { config, warnings } = mergeConfig({ stocks: { tuning: { ewmaAlpha: 0.5 } } });

    expect(warnings).toEqual([]);
    expect(config.stocks.access).toEqual(suiteDefaults.stocks.access);
    expect(config.stocks.tuning).toEqual({
      ...suiteDefaults.stocks.tuning,
      ewmaAlpha: 0.5,
    });
    expect(validateConfig(config)).toEqual(config);
  });
});
