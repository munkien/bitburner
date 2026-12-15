import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { CONTRACTS_WORKER_SCRIPT } from "../../packages/suite/src/contracts/launch.ts";
import { GANG_WORKER_SCRIPT } from "../../packages/suite/src/gang/launch.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act.ts";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger.ts";
import type { Decision } from "../../packages/suite/src/orchestrator/types.ts";
import { SLEEVES_WORKER_SCRIPT } from "../../packages/suite/src/sleeves/launch.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withGangWorld, withSleeveWorld } from "../../packages/suite/src/testing/fixtures.ts";
import { GEN1, WORLD_DAEMON, makeObservation } from "./orchestrator-fixtures.ts";

function setup(): { fake: FakeNsHandle; config: Config } {
  const base = withGangWorld(
    withSleeveWorld(loadBn1Fixture("sf4"), { bitNode: 10, sourceFile10: 0, sleeves: [{ shock: 100 }] }),
    { faction: "Slum Snakes", bitNode: 10, sourceFile2: 2 },
  );
  const fake = createFakeNs({
    fixture: { ...base, home: { ...base.home, maxRam: 512 } },
    scriptRam: {
      [CONTRACTS_WORKER_SCRIPT]: 24.1,
      [SLEEVES_WORKER_SCRIPT]: 73.2,
      [GANG_WORKER_SCRIPT]: 50,
    },
  });
  for (const script of [CONTRACTS_WORKER_SCRIPT, SLEEVES_WORKER_SCRIPT, GANG_WORKER_SCRIPT]) {
    fake.fs.seed(script, "// worker");
  }
  return { fake, config: base.config };
}

function decision(actions: Decision["actions"], phase: Decision["phase"]): Decision {
  return {
    phase,
    target: null,
    nextGoal: "test",
    reason: "test",
    actions,
    warnings: [],
    thresholds: {},
    parked: false,
  };
}

const execIndex = (fake: FakeNsHandle, script: string) =>
  fake.calls.findIndex((call) => call.method === "exec" && call.args[0] === script);

async function executeTick(
  fake: FakeNsHandle,
  config: Config,
  actions: Decision["actions"],
  phase: Decision["phase"],
) {
  const executor = createActionExecutor(fake.ns, { config, destroyWorldDaemon: () => undefined });
  return executor.execute(decision(actions, phase), {
    observation: makeObservation({ ownedAugmentations: [GEN1] }),
    ledger: createLedger("run", 0),
    now: 1000,
  });
}

describe("act.ts gang launch", () => {
  it("launches gang after contracts and sleeves on an ordinary tick", async () => {
    const { fake, config } = setup();
    const result = await executeTick(fake, config, [], "augments");
    expect(execIndex(fake, CONTRACTS_WORKER_SCRIPT)).toBeGreaterThanOrEqual(0);
    expect(execIndex(fake, SLEEVES_WORKER_SCRIPT)).toBeGreaterThan(execIndex(fake, CONTRACTS_WORKER_SCRIPT));
    expect(execIndex(fake, GANG_WORKER_SCRIPT)).toBeGreaterThan(execIndex(fake, SLEEVES_WORKER_SCRIPT));
    expect(result.gangLaunch).toMatchObject({ state: "launched" });
  });

  it("does not launch on reset ticks", async () => {
    const { fake, config } = setup();
    const install = await executeTick(
      fake,
      config,
      [{ type: "installAugmentations", names: [GEN1], reason: "install" }],
      "augments",
    );
    expect(install.gangLaunch).toBeUndefined();
    const destroy = await executeTick(
      fake,
      config,
      [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates" }],
      "worlddaemon",
    );
    expect(destroy.gangLaunch).toBeUndefined();
  });

  it("honours a mid-run config disable", async () => {
    const { fake, config } = setup();
    fake.fs.seed(CONFIG_PATH, JSON.stringify({ ...config, gang: { ...config.gang, enabled: false } }));
    const result = await executeTick(fake, config, [], "augments");
    expect(result.gangLaunch).toEqual({ state: "disabled", reason: "gang.enabled is false" });
  });

  it("exposes the launch state in status.json through the loop", async () => {
    const { fake, config } = setup();
    const { runTick } = await import("../../packages/suite/src/orchestrator/loop.ts");
    const result = await runTick({
      ns: fake.ns,
      config,
      ledger: createLedger("run", 0),
      runId: "run",
      tick: 0,
      now: 1000,
      executor: createActionExecutor(fake.ns, { config, destroyWorldDaemon: () => undefined }),
    });
    expect(result.status.gang).toMatchObject({ state: "launched" });
  });
});
