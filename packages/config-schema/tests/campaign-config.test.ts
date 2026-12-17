import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { ConfigError, validateConfig } from "../src/validate";

function cloneDefaults(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(DEFAULTS)) as Record<string, unknown>;
}

function withSequence(sequence: unknown): Record<string, unknown> {
  const config = cloneDefaults();
  (config["campaign"] as Record<string, unknown>)["sequence"] = sequence;
  return config;
}

describe("config-schema: campaign sequence", () => {
  it("accepts every BitNode 1-15 in a campaign sequence", () => {
    const config = validateConfig(
      withSequence([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]),
    );
    expect(config.campaign.sequence).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    ]);
  });

  it("accepts a custom ordered subset ending at BN13-15", () => {
    const config = validateConfig(withSequence([15, 14, 13, 2]));
    expect(config.campaign.sequence).toEqual([15, 14, 13, 2]);
  });

  const invalid: ReadonlyArray<readonly [name: string, sequence: unknown]> = [
    ["below 1", [0]],
    ["above 15", [16]],
    ["non-integer", [1, 2.5]],
    ["non-number", ["13"]],
    ["duplicate node", [13, 13]],
    ["duplicate node across 1-12", [1, 2, 1]],
    ["empty sequence", []],
  ];

  for (const [name, sequence] of invalid) {
    it(`rejects ${name}`, () => {
      expect(() => validateConfig(withSequence(sequence))).toThrow(ConfigError);
    });
  }
});
