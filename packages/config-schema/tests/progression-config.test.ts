import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { applyPreset, PRESET_NAMES } from "../src/presets";
import { ConfigError, validateConfig } from "../src/validate";

type Json = Record<string, unknown>;

function clone(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

function withProgression(mutate: (config: Json) => void): Json {
  const config = clone(DEFAULTS);
  mutate(config);
  return config;
}

function schemaPaths(value: Json): string[] {
  let caught: unknown;
  try {
    validateConfig(value);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  const errors = (caught as ConfigError).errors as { readonly instancePath: string }[];
  return errors.map((error) => error.instancePath);
}

const rootConfig = JSON.parse(
  readFileSync(new URL("../../../config.json", import.meta.url), "utf8"),
) as unknown;

describe("config-schema: progression policy defaults and presets", () => {
  it("carries the balanced install threshold and donation reputation policy", () => {
    const config = validateConfig(DEFAULTS);
    expect(config.augmentations.minInstallCount).toBe(3);
    expect(config.augmentations.bitnodeOverrides).toEqual({});
    expect(config.factions.reputationPolicy).toEqual({
      mode: "auto",
      donationMinRep: 0,
      donationMaxCostRatio: 1,
      donationRetryCooldownMs: 300_000,
      bitnodeOverrides: {},
    });
  });

  it("the root config.json validates with the new progression blocks", () => {
    const config = validateConfig(rootConfig);
    expect(config.augmentations.minInstallCount).toBe(3);
    expect(config.augmentations.bitnodeOverrides).toEqual({});
    expect(config.factions.reputationPolicy.mode).toBe("auto");
  });

  it("all three presets validate and the balanced preset reproduces the defaults", () => {
    for (const preset of PRESET_NAMES) {
      expect(() => validateConfig(applyPreset(DEFAULTS, preset)), preset).not.toThrow();
    }
    expect(applyPreset(DEFAULTS, "balanced")).toEqual(DEFAULTS);
    expect(applyPreset(DEFAULTS, "conservative").factions.reputationPolicy.mode).toBe("work");
    expect(applyPreset(DEFAULTS, "conservative").augmentations.minInstallCount).toBe(4);
    expect(applyPreset(DEFAULTS, "aggressive").augmentations.minInstallCount).toBe(2);
  });
});

describe("config-schema: progression install and routing validation", () => {
  it("rejects a missing, fractional or out-of-range minInstallCount", () => {
    const missing = withProgression((config) => {
      delete (config["augmentations"] as Json)["minInstallCount"];
    });
    expect(schemaPaths(missing)).toContain("/augmentations");

    for (const value of [0, 1.5, 101]) {
      const bad = withProgression((config) => {
        (config["augmentations"] as Json)["minInstallCount"] = value;
      });
      expect(schemaPaths(bad), String(value)).toContain("/augmentations/minInstallCount");
    }
  });

  it("accepts per-BitNode augmentation routing overrides and rejects invalid keys/leaves", () => {
    const ok = validateConfig(
      withProgression((config) => {
        (config["augmentations"] as Json)["bitnodeOverrides"] = {
          "6": { priority: ["The Blade's Simulacrum"], minInstallCount: 2 },
          "15": {},
        };
      }),
    );
    expect(ok.augmentations.bitnodeOverrides["6"]).toEqual({
      priority: ["The Blade's Simulacrum"],
      minInstallCount: 2,
    });

    for (const key of ["0", "16", "x", "01"]) {
      const bad = withProgression((config) => {
        (config["augmentations"] as Json)["bitnodeOverrides"] = { [key]: {} };
      });
      expect(schemaPaths(bad), key).toContain("/augmentations/bitnodeOverrides");
    }
    const unknown = withProgression((config) => {
      (config["augmentations"] as Json)["bitnodeOverrides"] = { "6": { keepReserve: 0 } };
    });
    expect(schemaPaths(unknown)).toContain("/augmentations/bitnodeOverrides/6");
    const badLeaf = withProgression((config) => {
      (config["augmentations"] as Json)["bitnodeOverrides"] = { "6": { minInstallCount: 0 } };
    });
    expect(schemaPaths(badLeaf)).toContain("/augmentations/bitnodeOverrides/6/minInstallCount");
    const badPriority = withProgression((config) => {
      (config["augmentations"] as Json)["bitnodeOverrides"] = { "6": { priority: [] } };
    });
    expect(schemaPaths(badPriority)).toContain("/augmentations/bitnodeOverrides/6/priority");
  });
});

describe("config-schema: faction reputation policy validation", () => {
  function withPolicy(mutate: (policy: Json) => void): Json {
    return withProgression((config) => {
      mutate((config["factions"] as Json)["reputationPolicy"] as Json);
    });
  }

  it("rejects an invalid mode, negative bar and out-of-range cost ratio", () => {
    expect(schemaPaths(withPolicy((p) => (p["mode"] = "always")))).toContain(
      "/factions/reputationPolicy/mode",
    );
    expect(schemaPaths(withPolicy((p) => (p["donationMinRep"] = -1)))).toContain(
      "/factions/reputationPolicy/donationMinRep",
    );
    expect(schemaPaths(withPolicy((p) => (p["donationMaxCostRatio"] = 1.5)))).toContain(
      "/factions/reputationPolicy/donationMaxCostRatio",
    );
    expect(schemaPaths(withPolicy((p) => (p["donationMaxCostRatio"] = -0.1)))).toContain(
      "/factions/reputationPolicy/donationMaxCostRatio",
    );
    expect(schemaPaths(withPolicy((p) => (p["donationRetryCooldownMs"] = -1)))).toContain(
      "/factions/reputationPolicy/donationRetryCooldownMs",
    );
    const missingCooldown = withPolicy((p) => {
      delete p["donationRetryCooldownMs"];
    });
    expect(schemaPaths(missingCooldown)).toContain("/factions/reputationPolicy");
    const missing = withProgression((config) => {
      const factions = config["factions"] as Json;
      delete factions["reputationPolicy"];
    });
    expect(schemaPaths(missing)).toContain("/factions");
  });

  it("accepts per-BitNode reputation policy overrides and rejects bad keys/leaves", () => {
    const ok = validateConfig(
      withPolicy((p) => {
        p["bitnodeOverrides"] = {
          "6": { mode: "work" },
          "8": {
            mode: "auto",
            donationMinRep: 5000,
            donationMaxCostRatio: 0.25,
            donationRetryCooldownMs: 1000,
          },
        };
      }),
    );
    expect(ok.factions.reputationPolicy.bitnodeOverrides["6"]).toEqual({ mode: "work" });
    expect(ok.factions.reputationPolicy.bitnodeOverrides["8"]).toEqual({
      mode: "auto",
      donationMinRep: 5_000,
      donationMaxCostRatio: 0.25,
      donationRetryCooldownMs: 1_000,
    });

    for (const key of ["0", "16", "x"]) {
      const bad = withPolicy((p) => {
        p["bitnodeOverrides"] = { [key]: {} };
      });
      expect(schemaPaths(bad), key).toContain("/factions/reputationPolicy/bitnodeOverrides");
    }
    expect(
      schemaPaths(
        withPolicy((p) => {
          p["bitnodeOverrides"] = { "6": { mode: "always" } };
        }),
      ),
    ).toContain("/factions/reputationPolicy/bitnodeOverrides/6/mode");
    expect(
      schemaPaths(
        withPolicy((p) => {
          p["bitnodeOverrides"] = { "6": { donationMaxCostRatio: 2 } };
        }),
      ),
    ).toContain("/factions/reputationPolicy/bitnodeOverrides/6/donationMaxCostRatio");
    expect(
      schemaPaths(
        withPolicy((p) => {
          p["bitnodeOverrides"] = { "6": { donationRetryCooldownMs: -1 } };
        }),
      ),
    ).toContain("/factions/reputationPolicy/bitnodeOverrides/6/donationRetryCooldownMs");
    expect(
      schemaPaths(
        withPolicy((p) => {
          p["bitnodeOverrides"] = { "6": { reserve: 10 } };
        }),
      ),
    ).toContain("/factions/reputationPolicy/bitnodeOverrides/6");
  });
});
