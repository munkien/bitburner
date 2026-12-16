import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults";
import { CONFIG_PATH, mergeConfig } from "../../packages/suite/src/config/load";
import * as worker from "../../packages/suite/src/orchestrator/worker";

/**
 * Spec § 14.2: `config/load.ts` owns config merging so the contracts worker can
 * read the same config as `main.ts` without importing the orchestrator.
 */
describe("config/load.ts", () => {
  it("reads the game-side /data/config.json path", () => {
    expect(CONFIG_PATH).toBe("/data/config.json");
  });

  it("merges nested sections over the defaults, keeps untouched keys, drops unknown keys", () => {
    const { config, warnings } = mergeConfig({
      preset: "aggressive",
      hacknet: { reserve: 5_000_000, hashSpend: [{ upgrade: "Improve Studying", maxLevel: 3 }] },
      contracts: { scanIntervalMs: 120_000 },
      unknownFutureKey: { anything: true },
    });
    expect(warnings).toEqual([]);
    expect(config.preset).toBe("aggressive");
    expect(config.hacknet.reserve).toBe(5_000_000);
    expect(config.hacknet.maxPaybackHours).toBe(DEFAULTS.hacknet.maxPaybackHours);
    expect(config.hacknet.hashSpend).toEqual([{ upgrade: "Improve Studying", maxLevel: 3 }]);
    expect(config.contracts.scanIntervalMs).toBe(120_000);
    expect(config.contracts.minTriesRemaining).toBe(DEFAULTS.contracts.minTriesRemaining);
    expect(config.spending).toEqual(DEFAULTS.spending);
    expect(config).not.toHaveProperty("unknownFutureKey");
    expect(Object.keys(config).sort()).toEqual(Object.keys(DEFAULTS).sort());
  });

  it("keeps nested reputation policy and augmentation routing defaults on partial overrides", () => {
    const { config, warnings } = mergeConfig({
      factions: { reputationPolicy: { mode: "work" } },
      augmentations: { minInstallCount: 5, bitnodeOverrides: { "6": { priority: ["BitWire"] } } },
    });
    expect(warnings).toEqual([]);
    expect(config.factions.reputationPolicy).toEqual({
      ...DEFAULTS.factions.reputationPolicy,
      mode: "work",
    });
    expect(config.augmentations.minInstallCount).toBe(5);
    expect(config.augmentations.priority).toEqual(DEFAULTS.augmentations.priority);
    expect(config.augmentations.bitnodeOverrides).toEqual({ "6": { priority: ["BitWire"] } });
  });

  it("the orchestrator worker re-exports the same game-side config loader", () => {
    expect(worker.CONFIG_PATH).toBe(CONFIG_PATH);
    expect(worker.mergeConfig).toBe(mergeConfig);
  });

  it("returns the defaults with a warning for a non-object config", () => {
    const { config, warnings } = mergeConfig(null);
    expect(config).toEqual(DEFAULTS);
    expect(warnings).toEqual(["config: not an object; using defaults"]);
  });

  it("refuses a negative spending reserve and warns", () => {
    const { config, warnings } = mergeConfig({ spending: { reserve: -5 } });
    expect(config.spending.reserve).toBe(DEFAULTS.spending.reserve);
    expect(warnings).toEqual(["config: negative reserve ignored; using default"]);
  });

});
