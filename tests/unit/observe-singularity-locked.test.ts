import { describe, expect, it } from "vitest";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { runTick } from "../../packages/suite/src/orchestrator/loop";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { GEN1, makeConfig, makeObservation } from "./orchestrator-fixtures";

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

  it("routes the economy-only path to the first world-daemon state instead of crashing", () => {
    const observation = observe(lockedNs());
    const decision = decide(observation, makeConfig(), createLedger("run-locked", 0));

    expect(decision.phase).toBe("worlddaemon");
    expect(decision.actions.length).toBeGreaterThan(0);
    expect(decision.reason).toMatch(/singularity locked/i);
    expect(decision.reason).toMatch(/Source-File 4/i);
    expect(decision.nextGoal).toMatch(/w0r1d_d43m0n|scan path|hacking/i);
  });

  it("stops at the manual final action when the locked save reaches a rooted world daemon", () => {
    const base = lockedNs() as unknown as {
      getServer: (host: string) => unknown;
      scan: () => string[];
      getHackingLevel: () => number;
    };
    const originalGetServer = base.getServer;
    base.getServer = (host: string) => {
      const server = originalGetServer(host) as Record<string, unknown>;
      if (host === "w0r1d_d43m0n") {
        return { ...server, requiredHackingSkill: 3_000, hasAdminRights: true };
      }
      return server;
    };
    base.scan = () => ["w0r1d_d43m0n"];
    base.getHackingLevel = () => 3_000;
    const ns = {
      ...base,
      getPlayer: () => ({ money: 1_000, skills: { hacking: 1 }, mults: {} }),
      fileExists: () => false,
      singularity: lockedNs().singularity,
    } as unknown as NsPort;
    const observation = observe(ns);
    const decision = decide(observation, makeConfig(), createLedger("run-locked-hack", 0));

    expect(decision.phase).toBe("worlddaemon");
    expect(decision.parked).toBe(true);
    expect(decision.actions[0]?.type).toBe("idle");
    expect(decision.warnings.join(" ")).toMatch(/manual/i);
    expect(decision.warnings.join(" ")).toMatch(/hack or backdoor/i);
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

/**
 * v3.0.1 regression: `getOwnedAugmentations` lives on `ns.singularity`, not on
 * the top-level `ns` object. The shipped suite called the nonexistent
 * top-level method and its catch-all turned the resulting TypeError into
 * "singularity locked: no Source-File 4" on real SF4 saves.
 */
describe("v3.0.1 singularity namespace", () => {
  it("reads owned augmentations through ns.singularity on an SF4 save", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    fake.mutate.setInstalled([GEN1]);
    fake.mutate.setFaction("CyberSec", { invited: true, rep: 12_345, favor: 4 });

    const observation = observe(fake.ns);

    expect(observation.singularityAvailable).toBe(true);
    expect(observation.singularityError).toBeUndefined();
    expect(observation.factions.map((faction) => faction.name)).toContain("CyberSec");
    expect(observation.augmentations.find((augmentation) => augmentation.name === GEN1)).toEqual({
      name: GEN1,
      price: 70_000_000,
      repRequirement: 10_000,
      prerequisites: [],
      factions: ["CyberSec"],
    });
    expect(observation.installedAugmentations).toEqual([GEN1]);
    expect(observation.ownedAugmentations).toEqual([GEN1]);

    // Both owned-augmentation reads use the real game surface, and no call
    // reaches a top-level method that v3.0.1 does not define.
    expect(
      fake.calls.filter((call) => call.method === "singularity.getOwnedAugmentations"),
    ).toHaveLength(2);
    expect(fake.calls.some((call) => call.method === "getOwnedAugmentations")).toBe(false);
  });

  it("reports a fresh save as locked only for the actual Source-File 4 refusal", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("fresh"), scriptRam: {} });

    const observation = observe(fake.ns);

    expect(observation.singularityAvailable).toBe(false);
    expect(observation.singularityError).toBeUndefined();
    expect(observation.factions).toEqual([]);

    const decision = decide(observation, makeConfig(), createLedger("run-locked-2", 0));
    expect(decision.phase).toBe("worlddaemon");
    expect(decision.parked).toBe(false);
    expect(decision.reason).toMatch(/singularity locked/i);
    expect(decision.reason).toMatch(/Source-File 4/i);
    expect(decision.nextGoal).toMatch(/locate w0r1d_d43m0n|install The Red Pill/i);
    expect(decision.warnings.join(" ")).toMatch(/Red Pill/i);
  });

  it("surfaces an unrelated singularity error instead of misreporting a lock", async () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const singularity = new Proxy(fake.ns.singularity as object, {
      get(target, prop, receiver) {
        if (prop === "checkFactionInvitations") {
          return () => {
            throw new Error("boom");
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as typeof fake.ns.singularity;
    const ns = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "singularity") {
          return singularity;
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as typeof fake.ns;

    const observation = observe(ns);
    expect(observation.singularityAvailable).toBe(true);
    expect(observation.singularityError).toBe("boom");
    expect(observation.singularityError).not.toMatch(/Source-File 4/i);

    const config = { ...fixture.config, stocks: { ...fixture.config.stocks, enabled: false } };
    const result = await runTick({
      ns,
      config,
      ledger: createLedger("run-boom", 0),
      runId: "run-boom",
      tick: 0,
      now: 1_000,
      executor: createActionExecutor(ns, { config }),
    });

    expect(result.status.warnings).toContain("singularity error: boom");
    expect(result.status.warnings.join(" ")).not.toMatch(/singularity locked/i);
    expect(result.status.warnings.join(" ")).not.toMatch(/no Source-File 4/i);
  });

  it("fails loudly when the removed top-level getOwnedAugmentations is called", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });

    expect("getOwnedAugmentations" in fake.ns).toBe(false);
    expect(() =>
      (
        fake.ns as unknown as { getOwnedAugmentations: (purchased?: boolean) => string[] }
      ).getOwnedAugmentations(false),
    ).toThrow(/UnmockedNsCall/);
  });
});
