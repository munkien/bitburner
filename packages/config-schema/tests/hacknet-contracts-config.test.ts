import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { applyPreset, PRESET_NAMES } from "../src/presets";
import { ConfigError, validateConfig } from "../src/validate";

function clone(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function child(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return value[key] as Record<string, unknown>;
}

function withHacknet(mutate: (hacknet: Record<string, unknown>) => void): Record<string, unknown> {
  const config = clone(DEFAULTS);
  mutate(child(config, "hacknet"));
  return config;
}

function withContracts(
  mutate: (contracts: Record<string, unknown>) => void,
): Record<string, unknown> {
  const config = clone(DEFAULTS);
  mutate(child(config, "contracts"));
  return config;
}

interface SchemaViolation {
  readonly instancePath: string;
  readonly keyword: string;
  readonly params: { readonly limit?: number };
}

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

function schemaViolation(
  value: Record<string, unknown>,
  instancePath: string,
  keyword: string,
): SchemaViolation {
  const matches = schemaViolations(value).filter(
    (violation) => violation.instancePath === instancePath && violation.keyword === keyword,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

/**
 * Spec § 5 balanced defaults, transcribed independently so a coherent edit to
 * `defaults.ts` cannot silently drift from the spec.
 */
const SPEC_BALANCED_HACKNET = {
  enabled: true,
  reserve: 10_000_000,
  maxPaybackHours: 4,
  maxSpendShare: 0.25,
  maxBuysPerCycle: 50,
  projectionDriftTolerance: 0.01,
  hashSellThreshold: 0.9,
  signalMaxAgeMs: 10_000,
  hashSpend: [
    { upgrade: "Exchange for Bladeburner Rank", when: "bladeburnerActive", maxLevel: 1 },
    { upgrade: "Exchange for Bladeburner SP", when: "bladeburnerActive" },
    {
      upgrade: "Increase Maximum Money",
      targetFrom: "currentTarget",
      when: "bladeburnerInactive",
      maxLevel: 1,
    },
    {
      upgrade: "Reduce Minimum Security",
      targetFrom: "currentTarget",
      when: "bladeburnerInactive",
    },
  ],
} as const;

const SPEC_BALANCED_CONTRACTS = {
  enabled: true,
  scanIntervalMs: 60_000,
  minTriesRemaining: 1,
} as const;

const rootConfig = JSON.parse(
  readFileSync(new URL("../../../config.json", import.meta.url), "utf8"),
) as unknown;

describe("config-schema: hacknet defaults match spec § 5", () => {
  it("uses the balanced values for every Hacknet key", () => {
    const config = validateConfig(DEFAULTS);
    expect(config.hacknet).toEqual(SPEC_BALANCED_HACKNET);
  });

  it("uses the balanced values for every contracts key", () => {
    const config = validateConfig(DEFAULTS);
    expect(config.contracts).toEqual(SPEC_BALANCED_CONTRACTS);
  });

  it("accepts the root config.json with balanced hacknet/contracts", () => {
    const config = validateConfig(rootConfig);
    expect(config.hacknet).toEqual(SPEC_BALANCED_HACKNET);
    expect(config.contracts).toEqual(SPEC_BALANCED_CONTRACTS);
  });
});

describe("config-schema: hacknet bound rejection matrix", () => {
  const rejections: ReadonlyArray<
    readonly [name: string, mutate: (hacknet: Record<string, unknown>) => void, path: string]
  > = [
    ["reserve", (h) => (h.reserve = -1), "/hacknet/reserve"],
    ["maxPaybackHours", (h) => (h.maxPaybackHours = 0.09), "/hacknet/maxPaybackHours"],
    ["maxPaybackHours", (h) => (h.maxPaybackHours = 169), "/hacknet/maxPaybackHours"],
    ["maxSpendShare", (h) => (h.maxSpendShare = -0.01), "/hacknet/maxSpendShare"],
    ["maxSpendShare", (h) => (h.maxSpendShare = 1.01), "/hacknet/maxSpendShare"],
    ["maxBuysPerCycle", (h) => (h.maxBuysPerCycle = 0), "/hacknet/maxBuysPerCycle"],
    ["maxBuysPerCycle", (h) => (h.maxBuysPerCycle = 1001), "/hacknet/maxBuysPerCycle"],
    ["maxBuysPerCycle", (h) => (h.maxBuysPerCycle = 1.5), "/hacknet/maxBuysPerCycle"],
    [
      "projectionDriftTolerance",
      (h) => (h.projectionDriftTolerance = -0.01),
      "/hacknet/projectionDriftTolerance",
    ],
    [
      "projectionDriftTolerance",
      (h) => (h.projectionDriftTolerance = 0.51),
      "/hacknet/projectionDriftTolerance",
    ],
    ["hashSellThreshold", (h) => (h.hashSellThreshold = 0.09), "/hacknet/hashSellThreshold"],
    ["hashSellThreshold", (h) => (h.hashSellThreshold = 1.01), "/hacknet/hashSellThreshold"],
    ["signalMaxAgeMs", (h) => (h.signalMaxAgeMs = 999), "/hacknet/signalMaxAgeMs"],
    ["signalMaxAgeMs", (h) => (h.signalMaxAgeMs = 60001), "/hacknet/signalMaxAgeMs"],
    ["signalMaxAgeMs", (h) => (h.signalMaxAgeMs = 1000.5), "/hacknet/signalMaxAgeMs"],
  ];

  for (const [name, mutate, path] of rejections) {
    it(`rejects an out-of-bounds hacknet.${name}`, () => {
      const bad = withHacknet(mutate);
      expect(() => validateConfig(bad)).toThrow(ConfigError);
      // Prove the schema bound rejected it, not a cross-field relation.
      expect(schemaViolations(bad).some((violation) => violation.instancePath === path)).toBe(true);
    });
  }

  it("accepts every bound endpoint", () => {
    const config = validateConfig(
      withHacknet((h) => {
        h.reserve = 0;
        h.maxPaybackHours = 0.1;
        h.maxSpendShare = 0;
        h.maxBuysPerCycle = 1;
        h.projectionDriftTolerance = 0;
        h.hashSellThreshold = 0.1;
        h.signalMaxAgeMs = 1_000;
      }),
    );
    expect(config.hacknet.maxPaybackHours).toBe(0.1);
    expect(config.hacknet.maxBuysPerCycle).toBe(1);
    expect(config.hacknet.signalMaxAgeMs).toBe(1_000);

    const upper = validateConfig(
      withHacknet((h) => {
        h.maxPaybackHours = 168;
        h.maxSpendShare = 1;
        h.maxBuysPerCycle = 1000;
        h.projectionDriftTolerance = 0.5;
        h.hashSellThreshold = 1;
        h.signalMaxAgeMs = 60_000;
      }),
    );
    expect(upper.hacknet.maxPaybackHours).toBe(168);
    expect(upper.hacknet.maxBuysPerCycle).toBe(1000);
    expect(upper.hacknet.signalMaxAgeMs).toBe(60_000);
  });
});

describe("config-schema: hacknet hashSpend rules", () => {
  it("rejects an unknown hash upgrade name", () => {
    const bad = withHacknet((h) => {
      h.hashSpend = [{ upgrade: "Buy More Servers" }];
    });
    const violation = schemaViolation(bad, "/hacknet/hashSpend/0/upgrade", "enum");
    expect(violation).toBeDefined();
  });

  it("accepts every one of the 11 v3.0.1 hash upgrade names", () => {
    const names = [
      "Sell for Money",
      "Sell for Corporation Funds",
      "Reduce Minimum Security",
      "Increase Maximum Money",
      "Improve Studying",
      "Improve Gym Training",
      "Exchange for Corporation Research",
      "Exchange for Bladeburner Rank",
      "Exchange for Bladeburner SP",
      "Generate Coding Contract",
      "Company Favor",
    ];
    const bad = withHacknet((h) => {
      h.hashSpend = names.map((upgrade) =>
        upgrade === "Reduce Minimum Security" ||
        upgrade === "Increase Maximum Money" ||
        upgrade === "Company Favor"
          ? { upgrade, target: "n00dles" }
          : { upgrade },
      );
    });
    expect(() => validateConfig(bad)).not.toThrow();
  });

  it("requires a target or targetFrom for each of the three targeted upgrades", () => {
    for (const upgrade of ["Reduce Minimum Security", "Increase Maximum Money", "Company Favor"]) {
      const bad = withHacknet((h) => {
        h.hashSpend = [{ upgrade }];
      });
      expect(() => validateConfig(bad), upgrade).toThrow(ConfigError);
      expect(
        schemaViolations(bad).some(
          (violation) => violation.instancePath === "/hacknet/hashSpend/0",
        ),
        upgrade,
      ).toBe(true);
    }
  });

  it("accepts targetFrom currentTarget for targeted upgrades", () => {
    const config = validateConfig(
      withHacknet((h) => {
        h.hashSpend = [
          { upgrade: "Increase Maximum Money", targetFrom: "currentTarget" },
          {
            upgrade: "Reduce Minimum Security",
            targetFrom: "currentTarget",
            when: "bladeburnerInactive",
            maxLevel: 4,
          },
          { upgrade: "Exchange for Bladeburner Rank", when: "bladeburnerActive" },
        ];
      }),
    );
    expect(config.hacknet.hashSpend).toEqual([
      { upgrade: "Increase Maximum Money", targetFrom: "currentTarget" },
      {
        upgrade: "Reduce Minimum Security",
        targetFrom: "currentTarget",
        when: "bladeburnerInactive",
        maxLevel: 4,
      },
      { upgrade: "Exchange for Bladeburner Rank", when: "bladeburnerActive" },
    ]);
  });

  it("rejects target and targetFrom together", () => {
    const bad = withHacknet((h) => {
      h.hashSpend = [
        { upgrade: "Increase Maximum Money", target: "n00dles", targetFrom: "currentTarget" },
      ];
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects targetFrom on a non-targeted upgrade", () => {
    const bad = withHacknet((h) => {
      h.hashSpend = [{ upgrade: "Improve Studying", targetFrom: "currentTarget" }];
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects an unknown targetFrom source or when condition", () => {
    for (const entry of [
      { upgrade: "Increase Maximum Money", targetFrom: "bestServer" },
      { upgrade: "Improve Studying", when: "always" },
    ]) {
      const bad = withHacknet((h) => {
        h.hashSpend = [entry];
      });
      expect(() => validateConfig(bad), JSON.stringify(entry)).toThrow(ConfigError);
    }
  });

  it("rejects a target on a non-targeted upgrade", () => {
    const bad = withHacknet((h) => {
      h.hashSpend = [{ upgrade: "Sell for Money", target: "n00dles" }];
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    expect(
      schemaViolations(bad).some((violation) => violation.instancePath === "/hacknet/hashSpend/0"),
    ).toBe(true);
  });

  it("rejects a maxLevel below one or fractional", () => {
    for (const maxLevel of [0, 1.5]) {
      const bad = withHacknet((h) => {
        h.hashSpend = [{ upgrade: "Improve Studying", maxLevel }];
      });
      expect(() => validateConfig(bad), String(maxLevel)).toThrow(ConfigError);
    }
  });

  it("accepts an ordered list with caps and targets", () => {
    const config = validateConfig(
      withHacknet((h) => {
        h.hashSpend = [
          { upgrade: "Improve Studying", maxLevel: 3 },
          { upgrade: "Reduce Minimum Security", target: "n00dles", maxLevel: 5 },
          { upgrade: "Sell for Money" },
        ];
      }),
    );
    expect(config.hacknet.hashSpend).toHaveLength(3);
    expect(config.hacknet.hashSpend[0]).toEqual({
      upgrade: "Improve Studying",
      maxLevel: 3,
    });
    expect(config.hacknet.hashSpend[1]!.target).toBe("n00dles");
  });

  it("rejects an unknown extra key inside a hashSpend entry", () => {
    const bad = withHacknet((h) => {
      h.hashSpend = [{ upgrade: "Sell for Money", silent: true }];
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a hashSpend entry without an upgrade", () => {
    const bad = withHacknet((h) => {
      h.hashSpend = [{ maxLevel: 2 }];
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects a hacknet block with no hashSpend list", () => {
    const bad = withHacknet((h) => {
      delete h.hashSpend;
    });
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    expect(schemaViolations(bad).some((violation) => violation.keyword === "required")).toBe(true);
  });
});

describe("config-schema: contracts rules", () => {
  it("rejects scanIntervalMs below 10 seconds", () => {
    const bad = withContracts((c) => (c.scanIntervalMs = 9_999));
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    const violation = schemaViolation(bad, "/contracts/scanIntervalMs", "minimum");
    expect(violation.params.limit).toBe(10_000);
  });

  it("rejects a fractional scanIntervalMs", () => {
    const bad = withContracts((c) => (c.scanIntervalMs = 10_000.5));
    expect(() => validateConfig(bad)).toThrow(ConfigError);
  });

  it("rejects minTriesRemaining below one", () => {
    const bad = withContracts((c) => (c.minTriesRemaining = 0));
    expect(() => validateConfig(bad)).toThrow(ConfigError);
    const violation = schemaViolation(bad, "/contracts/minTriesRemaining", "minimum");
    expect(violation.params.limit).toBe(1);
  });

  it("rejects a non-boolean enabled and an unknown key", () => {
    expect(() => validateConfig(withContracts((c) => (c.enabled = "yes")))).toThrow(ConfigError);
    expect(() => validateConfig(withContracts((c) => (c.solveEverything = true)))).toThrow(
      ConfigError,
    );
  });
});

describe("config-schema: hacknet/contracts presets", () => {
  it("loads all three presets with the documented goal-aware hashSpend default", () => {
    for (const preset of PRESET_NAMES) {
      const merged = applyPreset(DEFAULTS, preset);
      expect(() => validateConfig(merged)).not.toThrow();
      expect(merged.hacknet.hashSpend, preset).toEqual(SPEC_BALANCED_HACKNET.hashSpend);
      expect(merged.contracts).toEqual(SPEC_BALANCED_CONTRACTS);
    }
  });

  it("carries the documented conservative and aggressive differences", () => {
    const conservative = applyPreset(DEFAULTS, "conservative");
    expect(conservative.hacknet.reserve).toBe(100_000_000);
    expect(conservative.hacknet.maxPaybackHours).toBe(2);
    expect(conservative.hacknet.maxSpendShare).toBe(0.1);

    const aggressive = applyPreset(DEFAULTS, "aggressive");
    expect(aggressive.hacknet.reserve).toBe(1_000_000);
    expect(aggressive.hacknet.maxPaybackHours).toBe(8);
    expect(aggressive.hacknet.maxSpendShare).toBe(0.5);

    expect(applyPreset(DEFAULTS, "balanced").hacknet).toEqual(DEFAULTS.hacknet);
  });
});
