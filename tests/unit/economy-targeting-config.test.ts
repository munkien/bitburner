import { describe, expect, it } from "vitest";
import { launchHwgwBatch } from "../../packages/suite/src/economy/batch";
import { GROW_WORKER, HACK_WORKER, WEAKEN_WORKER } from "../../packages/suite/src/economy/workers";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { makeConfig, makeObservation, makeServer } from "./orchestrator-fixtures";

const WORKER_RAM = {
  [HACK_WORKER]: 1.75,
  [GROW_WORKER]: 1.75,
  [WEAKEN_WORKER]: 1.75,
};

describe("targeting.scoreWeights changes the production target", () => {
  const servers = [
    makeServer({
      hostname: "alpha",
      hasAdminRights: true,
      moneyAvailable: 1_000_000,
      moneyMax: 1_000_000,
      minDifficulty: 1,
      hackDifficulty: 6,
    }),
    makeServer({
      hostname: "zeta",
      hasAdminRights: true,
      moneyAvailable: 1_000_000,
      moneyMax: 1_000_000,
      minDifficulty: 1,
      hackDifficulty: 1,
    }),
  ];
  const observation = makeObservation({
    servers,
    player: { money: 1_000, hackingLevel: 100, portOpeners: [] },
  });

  it("picks the noisy server when security carries no weight, and the clean one when it does", () => {
    const indifferent = decide(
      observation,
      makeConfig({
        targeting: {
          minMoneyRatio: 0,
          maxSecurityRatio: 10,
          scoreWeights: { money: 1, security: 0 },
        },
      }),
      createLedger("run-weights-0", 0),
    );
    const noiseAverse = decide(
      observation,
      makeConfig({
        targeting: {
          minMoneyRatio: 0,
          maxSecurityRatio: 10,
          scoreWeights: { money: 1, security: 100 },
        },
      }),
      createLedger("run-weights-100", 0),
    );

    // Equal score with security weight 0: the hostname tiebreak picks alpha.
    expect(indifferent.actions[0]).toMatchObject({ type: "runBatches", target: "alpha" });
    expect(noiseAverse.actions[0]).toMatchObject({ type: "runBatches", target: "zeta" });
  });
});

function launcherSetup() {
  const fixture = loadBn1Fixture("fresh");
  fixture.home.maxRam = 64;
  const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
  for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
    fake.fs.seed(script, `// ${script}`);
  }
  fake.ns.nuke("n00dles");
  return fake;
}

function launch(fake: ReturnType<typeof launcherSetup>, config: ReturnType<typeof makeConfig>) {
  return launchHwgwBatch(
    fake.ns,
    config,
    { target: "n00dles", phase: "money", reason: "targeting config" },
    observe(fake.ns),
  );
}

describe("targeting.minMoneyRatio changes the production action", () => {
  it("hacks a below-ratio target when the threshold is zero, grows it when it is live", () => {
    const looseFake = launcherSetup();
    looseFake.mutate.setServer("n00dles", { money: 700_000, security: 1 });
    const loose = launch(
      looseFake,
      makeConfig({ targeting: { minMoneyRatio: 0, maxSecurityRatio: 10 } }),
    );
    expect(loose.launched).toBe(1);
    expect(looseFake.inspect().procs.map((proc) => proc.filename)).toContain(HACK_WORKER);

    const strictFake = launcherSetup();
    strictFake.mutate.setServer("n00dles", { money: 700_000, security: 1 });
    const strict = launch(
      strictFake,
      makeConfig({ targeting: { minMoneyRatio: 0.5, maxSecurityRatio: 10 } }),
    );
    expect(strict.launched).toBe(1);
    const files = strictFake.inspect().procs.map((proc) => proc.filename);
    expect(files).toEqual([GROW_WORKER, WEAKEN_WORKER]);
    expect(files).not.toContain(HACK_WORKER);
  });
});

describe("targeting.maxSecurityRatio changes the production action", () => {
  it("cleans an over-noisy target when the ratio is tight instead of batching it", () => {
    const tolerantFake = launcherSetup();
    tolerantFake.mutate.setServer("n00dles", { money: 1_750_000, security: 5 });
    const tolerant = launch(
      tolerantFake,
      makeConfig({ targeting: { minMoneyRatio: 0, maxSecurityRatio: 10 } }),
    );
    expect(tolerant.launched).toBe(1);
    expect(tolerantFake.inspect().procs.map((proc) => proc.filename)).toContain(HACK_WORKER);

    const strictFake = launcherSetup();
    strictFake.mutate.setServer("n00dles", { money: 1_750_000, security: 5 });
    const strict = launch(
      strictFake,
      makeConfig({ targeting: { minMoneyRatio: 0, maxSecurityRatio: 0.5 } }),
    );
    expect(strict.launched).toBe(1);
    const files = strictFake.inspect().procs.map((proc) => proc.filename);
    expect(files).toEqual([WEAKEN_WORKER]);
  });
});
