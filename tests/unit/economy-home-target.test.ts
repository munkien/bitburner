import { describe, expect, it } from "vitest";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { launchHwgwBatch } from "../../packages/suite/src/economy/batch";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";
import { makeConfig, makeObservation, makeServer } from "./orchestrator-fixtures";

/**
 * In-game failure: batches still targeted `home`, so the game threw
 * "cannot hack home server because it is your server". The decision layer had its
 * own eligibility filter that ignored the home/purchased rules.
 */
describe("home is never a farm target", () => {
  it("does not pick home even when it is rooted and reports money", () => {
    const observation = makeObservation({
      servers: [
        makeServer({
          hostname: "home",
          hasAdminRights: true,
          moneyAvailable: 1_000_000,
          moneyMax: 1_000_000,
          requiredHackingSkill: 1,
        }),
        makeServer({
          hostname: "n00dles",
          hasAdminRights: true,
          moneyAvailable: 70_000,
          moneyMax: 1_750_000,
          requiredHackingSkill: 1,
        }),
      ],
    });

    const decision = decide(observation, makeConfig(), createLedger("run-home", 0));

    expect(decision.phase).toBe("money");
    expect(decision.actions[0]).toMatchObject({ type: "runBatches", target: "n00dles" });
  });

  it("ignores a non-finite moneyMax (home reports Infinity in-game)", () => {
    const observation = makeObservation({
      servers: [
        makeServer({
          hostname: "darkweb",
          hasAdminRights: true,
          moneyAvailable: 0,
          moneyMax: Number.POSITIVE_INFINITY,
        }),
        makeServer({
          hostname: "n00dles",
          hasAdminRights: true,
          moneyAvailable: 70_000,
          moneyMax: 1_750_000,
        }),
      ],
    });

    const decision = decide(observation, makeConfig(), createLedger("run-inf", 0));

    expect(decision.actions[0]).toMatchObject({ type: "runBatches", target: "n00dles" });
  });

  it("refuses to launch against home at the batcher level", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const observation = makeObservation({
      servers: [makeServer({ hostname: "home", hasAdminRights: true, moneyMax: 1_000_000 })],
    });

    const outcome = launchHwgwBatch(
      fake.ns as unknown as NsPort,
      fixture.config,
      { target: "home", phase: "money", reason: "test" },
      observation,
    );

    expect(outcome.launched).toBe(0);
    expect(outcome.warnings?.join(" ")).toMatch(/not a farmable target/);
  });

  it("refuses to launch against a purchased server", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const observation = makeObservation({
      servers: [
        makeServer({
          hostname: "pserv-0",
          purchasedByPlayer: true,
          hasAdminRights: true,
          moneyMax: 1_000_000,
        }),
      ],
    });

    const outcome = launchHwgwBatch(
      fake.ns as unknown as NsPort,
      fixture.config,
      { target: "pserv-0", phase: "money", reason: "test" },
      observation,
    );

    expect(outcome.launched).toBe(0);
    expect(outcome.warnings?.join(" ")).toMatch(/not a farmable target/);
  });
});
