import { describe, expect, it } from "vitest";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";
import { makeConfig, makeObservation } from "./orchestrator-fixtures";

/**
 * A fresh BitNode 1 has no Source-File 4, so every ns.singularity call throws.
 * Observed in-game as: "watchdog crashing because it exited" (three crashes, then
 * the run stops). The suite must degrade to the economy instead.
 */
describe("singularity-locked game (fresh BN1)", () => {
  function lockedNs(): NsPort {
    const base = {
      getPlayer: () => ({
        money: 1_000,
        skills: { hacking: 1 },
        mults: {},
      }),
      getServer: (host: string) => ({
        hostname: host,
        hasAdminRights: host === "home",
        purchasedByPlayer: false,
        moneyAvailable: 70_000,
        moneyMax: 1_750_000,
        hackDifficulty: 3,
        minDifficulty: 1,
        requiredHackingSkill: 1,
        numOpenPortsRequired: 0,
        openPortCount: 0,
        serverGrowth: 1,
        ramUsed: 0,
        maxRam: 8,
        cpuCores: 1,
        hackTime: 1_000,
      }),
      scan: () => [],
      getHackingLevel: () => 1,
      fileExists: () => false,
      singularity: new Proxy(
        {},
        {
          get: () => () => {
            throw new Error("This singularity function requires Source-File 4");
          },
        },
      ),
    };
    return base as unknown as NsPort;
  }

  it("observes without throwing and marks singularity unavailable", () => {
    const observation = observe(lockedNs());

    expect(observation.singularityAvailable).toBe(false);
    expect(observation.factions).toEqual([]);
    expect(observation.augmentations).toEqual([]);
  });

  it("decides an economy action instead of crashing", () => {
    const observation = observe(lockedNs());
    const decision = decide(observation, makeConfig(), createLedger("run-locked", 0));

    expect(decision.phase).toBe("money");
    expect(decision.actions.length).toBeGreaterThan(0);
  });

  it("still plans normally when singularity is available", () => {
    const decision = decide(
      makeObservation({ singularityAvailable: true }),
      makeConfig(),
      createLedger("run-ok", 0),
    );

    expect(decision.phase).toBe("money");
  });
});
