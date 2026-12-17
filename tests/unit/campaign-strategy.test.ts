/**
 * A13 gate: reads BitNode multipliers and selects the matching strategy over
 * all fifteen valid BitNode fixture profiles, plus the locked-API fallback.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BITNODE_NAMES,
  CAMPAIGN_SEQUENCE,
  VALID_BITNODES,
  matchBitNodeProfile,
  bitNodeProfile,
  bitNodeProfileMultipliers,
  selectBitNodeStrategy,
} from "../../packages/suite/src/campaign/index.ts";
import { observe } from "../../packages/suite/src/orchestrator/observe.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures.ts";

const EXPECTED_FOCUS: Readonly<Record<number, string>> = {
  1: "hacking",
  2: "gang",
  3: "corporation",
  4: "progression",
  5: "progression",
  6: "bladeburner",
  7: "bladeburner",
  8: "stocks",
  9: "hacknet",
  10: "sleeves",
  11: "hacking",
  12: "progression",
  13: "stanek",
  14: "go",
  15: "darknet",
};

interface CampaignFixture {
  readonly validBitnodes: readonly number[];
  readonly defaultCampaignSequence: readonly number[];
  readonly profiles: Readonly<
    Record<
      string,
      {
        readonly name: string;
        readonly focus: string;
        readonly recommendedModules: readonly string[];
        readonly multipliers: Readonly<Record<string, number>>;
      }
    >
  >;
}

const fixture = JSON.parse(
  readFileSync(new URL("../fixtures/campaign-profiles.json", import.meta.url), "utf8"),
) as CampaignFixture;

describe("A13 BitNode strategy profiles", () => {
  it("covers all valid v3.0.1 BitNodes 1-15 with matching names, focus and modules", () => {
    expect(VALID_BITNODES).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(CAMPAIGN_SEQUENCE).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(CAMPAIGN_SEQUENCE).toEqual(fixture.defaultCampaignSequence);
    expect(VALID_BITNODES).toEqual(fixture.validBitnodes);
    for (const node of VALID_BITNODES) {
      const profile = bitNodeProfile(node);
      expect(profile.node, String(node)).toBe(node);
      expect(profile.name, String(node)).toBe(BITNODE_NAMES[node]);
      expect(profile.name, String(node)).toBe(fixture.profiles[String(node)]?.name);
      expect(profile.focus, String(node)).toBe(EXPECTED_FOCUS[node]);
      expect(profile.focus, String(node)).toBe(fixture.profiles[String(node)]?.focus);
      expect(profile.recommendedModules, String(node)).toEqual(
        fixture.profiles[String(node)]?.recommendedModules,
      );
      expect(profile.recommendedModules.length, String(node)).toBeGreaterThan(0);
      expect(Object.keys(profile.multipliers).sort(), String(node)).toEqual(
        Object.keys(fixture.profiles[String(node)]!.multipliers).sort(),
      );
    }
  });

  it("keeps BN1-12 profile results unchanged against the pinned fixture", () => {
    for (const node of CAMPAIGN_SEQUENCE) {
      const profile = bitNodeProfile(node, 1);
      expect(
        {
          name: profile.name,
          focus: profile.focus,
          recommendedModules: profile.recommendedModules,
          multipliers: profile.multipliers,
        },
        `BN${node}`,
      ).toEqual(fixture.profiles[String(node)]);
    }
  });

  it("keeps v3.0.1 BN13-15 multipliers pinned to the source transcription", () => {
    expect(bitNodeProfileMultipliers(13, 1)).toEqual(fixture.profiles["13"]?.multipliers);
    expect(bitNodeProfileMultipliers(14, 1)).toEqual(fixture.profiles["14"]?.multipliers);
    expect(bitNodeProfileMultipliers(15, 1)).toEqual(fixture.profiles["15"]?.multipliers);
    expect(bitNodeProfileMultipliers(13, 1).WorldDaemonDifficulty).toBe(3);
    expect(bitNodeProfileMultipliers(14, 1).WorldDaemonDifficulty).toBe(5);
    expect(bitNodeProfileMultipliers(15, 1).DaedalusAugsRequirement).toBe(20);
    expect(new Set([13, 14, 15].map((node) => bitNodeProfile(node).focus)).size).toBe(3);
  });

  it("matches every BitNode fixture profile by its multipliers and selects its strategy", () => {
    for (const node of VALID_BITNODES) {
      const multipliers = bitNodeProfileMultipliers(node, 1);
      expect(matchBitNodeProfile(multipliers), String(node)).toEqual({ node, level: 1 });
      const strategy = selectBitNodeStrategy({ node, level: 1, multipliers });
      expect(strategy.node, String(node)).toBe(node);
      expect(strategy.focus, String(node)).toBe(EXPECTED_FOCUS[node]);
      expect(strategy.multiplierSource, String(node)).toBe("api");
      expect(strategy.multipliers).toEqual(multipliers);
    }
  });

  it("identifies BN13-15 from API-shaped multiplier tables regardless of reset node", () => {
    for (const node of [13, 14, 15]) {
      const multipliers = {
        ...bitNodeProfileMultipliers(node, 1),
        // Full game objects include theme fields outside the suite's subset;
        // unknown fields must not prevent matching.
        GoPower: 4,
        CrimeSuccessRate: 0.4,
        HackingSpeedMultiplier: 0.3,
        StaneksGiftPowerMultiplier: 2,
      };
      const strategy = selectBitNodeStrategy({ node: 1, level: 1, multipliers });
      expect(strategy.node, String(node)).toBe(node);
      expect(strategy.name, String(node)).toBe(BITNODE_NAMES[node]);
      expect(strategy.focus, String(node)).toBe(EXPECTED_FOCUS[node]);
      expect(strategy.multiplierSource, String(node)).toBe("api");
    }
  });

  it("matches every Source-File level of BN12 instead of only level 1", () => {
    for (const level of [1, 2, 3, 4]) {
      const multipliers = bitNodeProfileMultipliers(12, level);
      expect(matchBitNodeProfile(multipliers), `level ${level}`).toEqual({ node: 12, level });
      expect(selectBitNodeStrategy({ node: 12, level, multipliers }).focus).toBe("progression");
    }
  });

  it("falls back to the reset-info node profile when multipliers are locked", () => {
    const strategy = selectBitNodeStrategy({ node: 2, level: 1 });
    expect(strategy.node).toBe(2);
    expect(strategy.focus).toBe("gang");
    expect(strategy.multiplierSource).toBe("profile");
    expect(strategy.multipliers).toEqual(bitNodeProfileMultipliers(2, 1));
  });

  it("ignores an unknown multiplier table and uses the node fallback", () => {
    const strategy = selectBitNodeStrategy({
      node: 3,
      level: 1,
      multipliers: { HackingLevelMultiplier: 99, CrimeMoney: 99 },
    });
    expect(strategy.focus).toBe("corporation");
    expect(strategy.multiplierSource).toBe("profile");
  });
});

describe("observe reads the active BitNode", () => {
  it("uses the profile fallback on BN1 without Source-File 5", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    const observation = observe(fake.ns);
    expect(observation.bitnode?.node).toBe(1);
    expect(observation.bitnode?.multiplierSource).toBe("profile");
    expect(observation.bitnode?.strategy.focus).toBe("hacking");
  });

  it("reads getBitNodeMultipliers in BN5 and selects the matching strategy", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    fake.mutate.setSleeveWorld({ bitNode: 5 });
    const observation = observe(fake.ns);
    expect(observation.bitnode?.node).toBe(5);
    expect(observation.bitnode?.multiplierSource).toBe("api");
    expect(observation.bitnode?.multipliers).toEqual(bitNodeProfileMultipliers(5, 1));
    expect(observation.bitnode?.strategy.focus).toBe("progression");
  });
});
