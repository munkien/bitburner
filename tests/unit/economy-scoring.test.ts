import { describe, expect, it } from "vitest";
import {
  bestTarget,
  isTargetEligible,
  rankTargets,
  scoreTarget,
  securityExcess,
} from "../../packages/suite/src/economy/scoring";
import type { ServerObservation } from "../../packages/suite/src/orchestrator/types";
import { makeConfig, makeServer } from "./orchestrator-fixtures";

function rooted(overrides: Partial<ServerObservation> & { hostname: string }): ServerObservation {
  return makeServer({
    hasAdminRights: true,
    moneyAvailable: overrides.moneyMax ?? 1_000_000,
    ...overrides,
  });
}

describe("economy scoring", () => {
  it("scores the documented maxMoney/minSecurity heuristic with config weights", () => {
    const config = makeConfig({ targeting: { scoreWeights: { money: 2, security: 0.5 } } });
    const server = rooted({
      hostname: "foodnstuff",
      moneyMax: 50_000_000,
      moneyAvailable: 25_000_000,
      minDifficulty: 3,
      hackDifficulty: 6,
      requiredHackingSkill: 1,
    });

    const moneyTerm = Math.log10(1 + 50_000_000 / 3);
    const excess = (6 - 3) / 3;
    expect(securityExcess(server)).toBeCloseTo(excess, 12);
    expect(scoreTarget(server, config)).toBeCloseTo(2 * moneyTerm - 0.5 * excess, 12);
  });

  it("ranks deterministically with a hostname tiebreak when scores are equal", () => {
    const config = makeConfig();
    const servers = [
      rooted({ hostname: "zulu", moneyMax: 10_000_000, minDifficulty: 5 }),
      rooted({ hostname: "alpha", moneyMax: 10_000_000, minDifficulty: 5 }),
      rooted({ hostname: "mike", moneyMax: 10_000_000, minDifficulty: 5 }),
    ];

    const ranked = rankTargets(servers, 1, config);
    expect(ranked.map((entry) => entry.hostname)).toEqual(["alpha", "mike", "zulu"]);
    expect(rankTargets([...servers].reverse(), 1, config)).toEqual(ranked);
    expect(bestTarget(servers, 1, config)?.hostname).toBe("alpha");
  });

  it("prefers the richer server when the other terms are equal", () => {
    const config = makeConfig();
    const ranked = rankTargets(
      [
        rooted({ hostname: "small", moneyMax: 1_000_000, minDifficulty: 5 }),
        rooted({ hostname: "large", moneyMax: 100_000_000, minDifficulty: 5 }),
      ],
      1,
      config,
    );
    expect(ranked.map((entry) => entry.hostname)).toEqual(["large", "small"]);
  });

  it("excludes a server above the hacking-level gate", () => {
    const config = makeConfig();
    const servers = [
      rooted({ hostname: "reachable", moneyMax: 1_000_000, requiredHackingSkill: 10 }),
      rooted({ hostname: "too-high", moneyMax: 1_000_000_000, requiredHackingSkill: 500 }),
    ];
    const ranked = rankTargets(servers, 100, config);
    expect(ranked.map((entry) => entry.hostname)).toEqual(["reachable"]);
    expect(isTargetEligible(servers[1]!, 100)).toBe(false);
    expect(isTargetEligible(servers[1]!, 500)).toBe(true);
  });

  it("excludes unrooted and zero-money servers by default, and can include unrooted on request", () => {
    const config = makeConfig();
    const servers = [
      makeServer({ hostname: "unrooted", moneyMax: 10_000_000, requiredHackingSkill: 1 }),
      makeServer({ hostname: "empty", hasAdminRights: true, moneyMax: 0 }),
    ];
    expect(rankTargets(servers, 1, config)).toEqual([]);
    expect(rankTargets(servers, 1, config, { requireRooted: false })[0]?.hostname).toBe("unrooted");
  });

  it("lets the security weight change the winner, not just the score", () => {
    const tolerant = makeConfig({ targeting: { scoreWeights: { money: 10, security: 0 } } });
    const strict = makeConfig({ targeting: { scoreWeights: { money: 10, security: 1000 } } });
    const servers = [
      rooted({
        hostname: "rich-but-hot",
        moneyMax: 1_000_000_000,
        minDifficulty: 1,
        hackDifficulty: 100,
      }),
      rooted({
        hostname: "calm",
        moneyMax: 100_000_000,
        minDifficulty: 1,
        hackDifficulty: 1,
      }),
    ];

    expect(bestTarget(servers, 1, tolerant)?.hostname).toBe("rich-but-hot");
    expect(bestTarget(servers, 1, strict)?.hostname).toBe("calm");
  });
});
