import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { ConfigError, validateConfig } from "../src/validate";

function clone(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function child(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return value[key] as Record<string, unknown>;
}

function withoutStocks(mutate: (stocks: Record<string, unknown>) => void): Record<string, unknown> {
  const config = clone(DEFAULTS);
  mutate(child(config, "stocks"));
  return config;
}

/**
 * The subset of Ajv's `ErrorObject` this file inspects. `validateConfig` runs
 * Ajv before its cross-field relation checks, so an Ajv violation is reported
 * with these structured fields while a relation failure is a plain string.
 */
interface SchemaViolation {
  readonly instancePath: string;
  readonly keyword: string;
  readonly params: { readonly limit?: number };
}

/** Validate a config that must fail schema validation and return Ajv's errors. */
function schemaViolations(value: Record<string, unknown>): readonly SchemaViolation[] {
  let caught: unknown;
  try {
    validateConfig(value);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  const { errors } = caught as ConfigError;
  expect(Array.isArray(errors)).toBe(true);
  return errors as readonly SchemaViolation[];
}

/**
 * Assert that `value` is rejected by exactly one Ajv rule at `instancePath` and
 * return it. Matching on `instancePath` + `keyword` (not a message substring)
 * proves the schema rule under test is the one doing the rejecting, so a config
 * that fails only a cross-field relation cannot satisfy this assertion.
 */
function schemaViolation(
  value: Record<string, unknown>,
  instancePath: string,
  keyword: string,
): SchemaViolation {
  const matches = schemaViolations(value).filter(
    (violation) => violation.instancePath === instancePath && violation.keyword === keyword,
  );
  expect(matches).toHaveLength(1);
  return matches[0];
}

/**
 * The stock defaults transcribed directly from spec § 5. This table is
 * deliberately independent of `src/defaults.ts` so a coherent edit to the
 * implementation defaults cannot silently violate the spec.
 */
const SPEC_DEFAULT_STOCKS = {
  enabled: true,
  access: {
    enabled: true,
    netWorthMultiple: 5,
    spendCap: 50_000_000_000,
  },
  entryThreshold: 0.1,
  minFraction: 0.02,
  maxFraction: 0.5,
  perPositionLossLimit: 0.1,
  portfolioLossLimit: 0.2,
  tuning: {
    enabled: true,
    minThreshold: 0.05,
    maxThreshold: 0.25,
    minFractionFloor: 0.01,
    minFractionCeiling: 0.1,
    ewmaAlpha: 0.2,
  },
  actEveryStockUpdates: 1,
  limitOffsetFraction: 0.002,
  statusEveryTicks: 1,
} as const;

describe("config-schema: stocks defaults match spec § 5", () => {
  it("every stocks default equals the independent spec literal table", () => {
    expect(validateConfig(DEFAULTS).stocks).toEqual(SPEC_DEFAULT_STOCKS);
  });

  it("asserts each scalar default individually", () => {
    const stocks = validateConfig(DEFAULTS).stocks;
    const expected: ReadonlyArray<readonly [name: string, value: unknown]> = [
      ["enabled", true],
      ["entryThreshold", 0.1],
      ["minFraction", 0.02],
      ["maxFraction", 0.5],
      ["perPositionLossLimit", 0.1],
      ["portfolioLossLimit", 0.2],
      ["actEveryStockUpdates", 1],
      ["limitOffsetFraction", 0.002],
      ["statusEveryTicks", 1],
    ];
    for (const [name, value] of expected) {
      expect(stocks[name as keyof typeof stocks]).toBe(value);
    }
    expect(stocks.access.netWorthMultiple).toBe(5);
    expect(stocks.access.spendCap).toBe(50_000_000_000);
    expect(stocks.access.enabled).toBe(true);
    expect(stocks.tuning).toEqual(SPEC_DEFAULT_STOCKS.tuning);
  });
});

describe("config-schema: stocks bound rejection matrix", () => {
  const rejections: ReadonlyArray<
    readonly [name: string, mutate: (stocks: Record<string, unknown>) => void]
  > = [
    // Minimum side of every bound that previously went untested.
    [
      "entryThreshold",
      (s) => {
        s.entryThreshold = 0.009;
        child(s, "tuning").minThreshold = 0;
      },
    ],
    ["perPositionLossLimit", (s) => (s.perPositionLossLimit = 0.009)],
    ["portfolioLossLimit", (s) => (s.portfolioLossLimit = 0.049)],
    ["limitOffsetFraction", (s) => (s.limitOffsetFraction = -0.001)],
    ["netWorthMultiple", (s) => (child(s, "access").netWorthMultiple = 0.5)],
    ["spendCap", (s) => (child(s, "access").spendCap = -0.01)],
    // Maximum side of every bound that previously went untested.
    [
      "minFraction",
      (s) => {
        s.minFraction = 0.201;
        child(s, "tuning").minFractionCeiling = 0.25;
      },
    ],
    ["maxFraction", (s) => (s.maxFraction = 1.01)],
    ["ewmaAlpha", (s) => (child(s, "tuning").ewmaAlpha = 1.01)],
    // Previously covered sides, kept in the same matrix for completeness.
    ["entryThreshold", (s) => (s.entryThreshold = 0.401)],
    ["minFraction", (s) => (s.minFraction = 0.0009)],
    ["maxFraction", (s) => (s.maxFraction = 0.049)],
    ["perPositionLossLimit", (s) => (s.perPositionLossLimit = 0.501)],
    ["portfolioLossLimit", (s) => (s.portfolioLossLimit = 0.801)],
    ["limitOffsetFraction", (s) => (s.limitOffsetFraction = 0.051)],
    ["ewmaAlpha", (s) => (child(s, "tuning").ewmaAlpha = 0.009)],
    ["netWorthMultiple", (s) => (child(s, "access").netWorthMultiple = 0.999)],
    ["spendCap", (s) => (child(s, "access").spendCap = -1)],
  ];

  for (const [key, mutate] of rejections) {
    it(`rejects an out-of-bounds stocks.${key} naming it`, () => {
      const bad = withoutStocks(mutate);
      expect(() => validateConfig(bad)).toThrow(ConfigError);
      try {
        validateConfig(bad);
      } catch (error) {
        expect((error as Error).message).toContain(key);
      }
    });
  }

  it("rejects a fractional actEveryStockUpdates", () => {
    const bad = withoutStocks((s) => (s.actEveryStockUpdates = 1.5));
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    try {
      validateConfig(bad);
    } catch (error) {
      expect((error as Error).message).toContain("actEveryStockUpdates");
    }
  });

  it("rejects a fractional statusEveryTicks", () => {
    const bad = withoutStocks((s) => (s.statusEveryTicks = 1.5));
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    try {
      validateConfig(bad);
    } catch (error) {
      expect((error as Error).message).toContain("statusEveryTicks");
    }
  });

  it("rejects an unknown key inside stocks.access", () => {
    const bad = withoutStocks((s) => {
      child(s, "access").freeTix = true;
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    try {
      validateConfig(bad);
    } catch (error) {
      expect((error as Error).message).toContain("access");
    }
  });

  it("rejects an unknown key inside stocks.tuning", () => {
    const bad = withoutStocks((s) => {
      child(s, "tuning").learnFaster = true;
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    try {
      validateConfig(bad);
    } catch (error) {
      expect((error as Error).message).toContain("tuning");
    }
  });

  it("rejects a non-boolean stocks.access.enabled", () => {
    const bad = withoutStocks((s) => {
      child(s, "access").enabled = "yes";
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a non-boolean stocks.tuning.enabled", () => {
    const bad = withoutStocks((s) => {
      child(s, "tuning").enabled = 1;
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });
});

describe("config-schema: stocks rejections isolate the schema rule", () => {
  // Each case keeps every cross-field relation valid (where the relation can be
  // satisfied at all) and asserts the Ajv instancePath/keyword, so the schema
  // bound — not a relation error whose message merely contains the key — is
  // proven to reject. Mutating the schema bound makes these tests fail.
  it("rejects stocks.entryThreshold above its schema maximum 0.4", () => {
    const bad = withoutStocks((s) => {
      s.entryThreshold = 0.401;
      // Keep the tuning relation satisfied: maxThreshold must stay above
      // entryThreshold, so only the schema maximum can reject 0.401.
      child(s, "tuning").maxThreshold = 0.5;
    });
    const violation = schemaViolation(bad, "/stocks/entryThreshold", "maximum");
    expect(violation.params.limit).toBe(0.4);
  });

  it("rejects stocks.minFraction below its schema minimum 0.001", () => {
    const bad = withoutStocks((s) => {
      s.minFraction = 0.0009;
      // Keep the tuning relation satisfied: floor may sit at zero and ceiling
      // already exceeds minFraction, so only the schema minimum can reject.
      child(s, "tuning").minFractionFloor = 0;
    });
    const violation = schemaViolation(bad, "/stocks/minFraction", "minimum");
    expect(violation.params.limit).toBe(0.001);
  });
});

describe("config-schema: stocks tuning clamps are pinned at 0 and 1", () => {
  // The schema declares 0..1 clamps on all four tuning numeric fields (see
  // schema.json), so both sides are pinned here. Ajv runs before the relation
  // checks; where a boundary-adjacent value also breaks a relation (e.g. a
  // threshold above entryThreshold), the structured Ajv assertion still proves
  // the clamp itself rejected it.
  const clamped: ReadonlyArray<
    readonly [path: string, keyword: "minimum" | "maximum", value: number, limit: number]
  > = [
    ["minThreshold", "minimum", -0.001, 0],
    ["minThreshold", "maximum", 1.001, 1],
    ["maxThreshold", "minimum", -0.001, 0],
    ["maxThreshold", "maximum", 1.001, 1],
    ["minFractionFloor", "minimum", -0.001, 0],
    ["minFractionFloor", "maximum", 1.001, 1],
    ["minFractionCeiling", "minimum", -0.001, 0],
    ["minFractionCeiling", "maximum", 1.001, 1],
  ];

  for (const [key, keyword, value, limit] of clamped) {
    it(`rejects stocks.tuning.${key} ${value} at its ${keyword} ${limit}`, () => {
      const bad = withoutStocks((s) => {
        child(s, "tuning")[key] = value;
      });
      const violation = schemaViolation(bad, `/stocks/tuning/${key}`, keyword);
      expect(violation.params.limit).toBe(limit);
    });
  }
});

describe("config-schema: stocks bound endpoints are accepted", () => {
  // Exact allowed endpoints from spec § 5. Relation fields are moved only as
  // far as needed so the endpoint under test is the one being exercised.
  const endpoints: ReadonlyArray<
    readonly [
      name: string,
      expected: number,
      mutate: (stocks: Record<string, unknown>) => void,
      read?: (stocks: ReturnType<typeof validateConfig>["stocks"]) => number,
    ]
  > = [
    [
      "entryThreshold",
      0.01,
      (s) => {
        s.entryThreshold = 0.01;
        child(s, "tuning").minThreshold = 0;
      },
    ],
    [
      "entryThreshold",
      0.4,
      (s) => {
        s.entryThreshold = 0.4;
        child(s, "tuning").maxThreshold = 0.5;
      },
    ],
    [
      "minFraction",
      0.001,
      (s) => {
        s.minFraction = 0.001;
        child(s, "tuning").minFractionFloor = 0;
      },
    ],
    [
      "minFraction",
      0.2,
      (s) => {
        s.minFraction = 0.2;
        child(s, "tuning").minFractionCeiling = 0.2;
      },
    ],
    ["maxFraction", 0.05, (s) => (s.maxFraction = 0.05)],
    ["maxFraction", 1, (s) => (s.maxFraction = 1)],
    ["perPositionLossLimit", 0.01, (s) => (s.perPositionLossLimit = 0.01)],
    ["perPositionLossLimit", 0.5, (s) => (s.perPositionLossLimit = 0.5)],
    ["portfolioLossLimit", 0.05, (s) => (s.portfolioLossLimit = 0.05)],
    ["portfolioLossLimit", 0.8, (s) => (s.portfolioLossLimit = 0.8)],
    ["limitOffsetFraction", 0, (s) => (s.limitOffsetFraction = 0)],
    ["limitOffsetFraction", 0.05, (s) => (s.limitOffsetFraction = 0.05)],
    [
      "tuning.ewmaAlpha",
      0.01,
      (s) => (child(s, "tuning").ewmaAlpha = 0.01),
      (stocks) => stocks.tuning.ewmaAlpha,
    ],
    [
      "tuning.ewmaAlpha",
      1,
      (s) => (child(s, "tuning").ewmaAlpha = 1),
      (stocks) => stocks.tuning.ewmaAlpha,
    ],
  ];

  for (const [key, expected, mutate, read] of endpoints) {
    it(`accepts stocks.${key} at its endpoint ${expected}`, () => {
      const config = validateConfig(withoutStocks(mutate));
      const actual = read ? read(config.stocks) : config.stocks[key as keyof typeof config.stocks];
      expect(actual).toBe(expected);
    });
  }
});
