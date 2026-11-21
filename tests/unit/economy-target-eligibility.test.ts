import { describe, expect, it } from "vitest";
import { isTargetEligible, scoreTarget } from "../../packages/suite/src/economy/scoring";
import { makeConfig, makeServer } from "./orchestrator-fixtures";

/**
 * In-game failure: "hack: cannot hack home server because it is your server".
 * The score heuristic happily ranked `home` (huge RAM, zero security), and the
 * batch launcher then tried to hack it.
 */
describe("target eligibility", () => {
  const config = makeConfig();

  it("never targets home", () => {
    const home = makeServer({
      hostname: "home",
      hasAdminRights: true,
      moneyAvailable: 0,
      moneyMax: 0,
    });

    expect(isTargetEligible(home, 1_000)).toBe(false);
  });

  it("never targets a purchased server even with money on it", () => {
    const bought = makeServer({
      hostname: "pserv-0",
      purchasedByPlayer: true,
      hasAdminRights: true,
      moneyAvailable: 1_000_000,
      moneyMax: 1_000_000,
    });

    expect(isTargetEligible(bought, 1_000)).toBe(false);
  });

  it("targets a normal rooted server in level", () => {
    const n00dles = makeServer({
      hostname: "n00dles",
      hasAdminRights: true,
      moneyAvailable: 70_000,
      moneyMax: 1_750_000,
      requiredHackingSkill: 1,
    });

    expect(isTargetEligible(n00dles, 10)).toBe(true);
    expect(Number.isFinite(scoreTarget(n00dles, config))).toBe(true);
  });

  it("rejects an unrooted or out-of-level server", () => {
    const unrooted = makeServer({
      hostname: "foodnstuff",
      hasAdminRights: false,
      moneyMax: 50_000_000,
    });
    const tooHigh = makeServer({
      hostname: "omega-net",
      hasAdminRights: true,
      moneyMax: 50_000_000,
      requiredHackingSkill: 500,
    });

    expect(isTargetEligible(unrooted, 100)).toBe(false);
    expect(isTargetEligible(tooHigh, 100)).toBe(false);
  });
});
