import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRESET_NAMES } from "../../packages/config-schema/src/presets";
import { validateConfig } from "../../packages/config-schema/src/validate";

const rootConfig = JSON.parse(
  readFileSync(new URL("../../config.json", import.meta.url), "utf8"),
) as unknown;

describe("BN1 suite config baseline (sim)", () => {
  it("root config.json validates against the suite config schema", () => {
    expect(() => validateConfig(rootConfig)).not.toThrow();
  });

  it("the root config defaults to the balanced preset", () => {
    expect(validateConfig(rootConfig).preset).toBe("balanced");
  });

  it("PRESET_NAMES covers the three documented presets", () => {
    expect([...PRESET_NAMES].sort()).toEqual(["aggressive", "balanced", "conservative"]);
  });
});
