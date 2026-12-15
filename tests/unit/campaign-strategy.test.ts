/**
 * A13 gate: reads BitNode multipliers and selects the matching strategy over
 * all twelve BitNode fixture profiles, plus the locked-API fallback.
 */
import { describe, expect, it } from "vitest";
import {
  BITNODE_NAMES,
  CAMPAIGN_SEQUENCE,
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
};

describe("A13 BitNode strategy profiles", () => {
  it("covers exactly BitNodes 1-12 with matching names, focus and modules", () => {
    expect(CAMPAIGN_SEQUENCE).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const node of CAMPAIGN_SEQUENCE) {
      const profile = bitNodeProfile(node);
      expect(profile.node, String(node)).toBe(node);
      expect(profile.name, String(node)).toBe(BITNODE_NAMES[node]);
      expect(profile.focus, String(node)).toBe(EXPECTED_FOCUS[node]);
      expect(profile.recommendedModules.length, String(node)).toBeGreaterThan(0);
    }
  });

  it("matches every BitNode fixture profile by its multipliers and selects its strategy", () => {
    for (const node of CAMPAIGN_SEQUENCE) {
      const multipliers = bitNodeProfileMultipliers(node, 1);
      expect(matchBitNodeProfile(multipliers), String(node)).toEqual({ node, level: 1 });
      const strategy = selectBitNodeStrategy({ node, level: 1, multipliers });
      expect(strategy.node, String(node)).toBe(node);
      expect(strategy.focus, String(node)).toBe(EXPECTED_FOCUS[node]);
      expect(strategy.multiplierSource, String(node)).toBe("api");
      expect(strategy.multipliers).toEqual(multipliers);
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
