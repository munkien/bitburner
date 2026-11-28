/**
 * H5 (spec § 4.3, § 14.7): `act.ts` checks the contracts worker once per tick,
 * except on a tick that reset the game (installed augmentations or destroyed
 * the BitNode): the reset kills every script, so a launch there would be into
 * a world that no longer exists. A tick without a reset does launch, which is
 * the control that makes the reset assertions meaningful.
 */
import { describe, expect, it } from "vitest";
import { CONTRACTS_WORKER_SCRIPT } from "../../packages/suite/src/contracts/launch";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import type { Decision } from "../../packages/suite/src/orchestrator/types";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { GEN1, WORLD_DAEMON, makeObservation } from "./orchestrator-fixtures";

function setup(): { fake: FakeNsHandle; config: ReturnType<typeof loadBn1Fixture>["config"] } {
  const fixture = loadBn1Fixture("sf4");
  const fake = createFakeNs({
    fixture: { ...fixture, home: { ...fixture.home, maxRam: 64 } },
    scriptRam: { [CONTRACTS_WORKER_SCRIPT]: 24.1 },
  });
  fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: fixture.config };
}

function decision(actions: Decision["actions"], phase: Decision["phase"]): Decision {
  return {
    phase,
    target: null,
    nextGoal: "test",
    reason: "test decision",
    actions,
    warnings: [],
    thresholds: {},
    parked: false,
  };
}

const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === CONTRACTS_WORKER_SCRIPT);

async function executeTick(
  fake: FakeNsHandle,
  config: Parameters<typeof createActionExecutor>[1]["config"],
  actions: Decision["actions"],
  phase: Decision["phase"],
) {
  const executor = createActionExecutor(fake.ns, {
    config,
    destroyWorldDaemon: () => undefined,
  });
  return executor.execute(decision(actions, phase), {
    observation: makeObservation({ ownedAugmentations: [GEN1] }),
    ledger: createLedger("run", 0),
    now: 1_000,
  });
}

describe("act.ts contracts launch around game resets", () => {
  it("launches the worker on an ordinary tick (control)", async () => {
    const { fake, config } = setup();

    const result = await executeTick(fake, config, [], "augments");

    expect(workerExecs(fake).map((call) => call.args)).toEqual([
      [CONTRACTS_WORKER_SCRIPT, "home", 1],
    ]);
    expect(result.contractsLaunch).toMatchObject({ launched: true });
  });

  it("makes no worker exec on a tick that installs augmentations", async () => {
    const { fake, config } = setup();

    const result = await executeTick(
      fake,
      config,
      [{ type: "installAugmentations", names: [GEN1], reason: "install" }],
      "augments",
    );

    expect(result.results[0]).toMatchObject({ ok: true, action: "installAugmentations" });
    // The fake's install kills every process, so a launch check here would exec.
    expect(fake.inspect().procs).toEqual([]);
    expect(workerExecs(fake)).toEqual([]);
    expect(result.contractsLaunch).toBeUndefined();
  });

  it("makes no worker exec on a tick that destroys the world daemon", async () => {
    const { fake, config } = setup();

    const result = await executeTick(
      fake,
      config,
      [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
      "worlddaemon",
    );

    expect(result.results[0]).toMatchObject({ ok: true, action: "hackWorldDaemon" });
    expect(workerExecs(fake)).toEqual([]);
    expect(result.contractsLaunch).toBeUndefined();
  });
});
