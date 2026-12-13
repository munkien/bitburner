/**
 * S4 (spec § 4.2, § 14.7): `act.ts` checks the sleeves worker once per tick,
 * immediately after the contracts worker, and never on a tick that reset the
 * game (installed augmentations or destroyed the BitNode). The enabled check
 * reads the current `/data/config.json`, so a mid-run disable stops launches.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import type { Config } from "../../packages/suite/src/config/types";
import { CONTRACTS_WORKER_SCRIPT } from "../../packages/suite/src/contracts/launch";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import type { Decision } from "../../packages/suite/src/orchestrator/types";
import { SLEEVES_WORKER_SCRIPT } from "../../packages/suite/src/sleeves/launch";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, withSleeveWorld } from "../../packages/suite/src/testing/fixtures";
import { GEN1, WORLD_DAEMON, makeObservation } from "./orchestrator-fixtures";

function setup(): { fake: FakeNsHandle; config: Config } {
  const base = withSleeveWorld(loadBn1Fixture("sf4"), {
    bitNode: 10,
    sourceFile10: 0,
    sleeves: [{ shock: 100 }],
  });
  const fake = createFakeNs({
    fixture: { ...base, home: { ...base.home, maxRam: 256 } },
    scriptRam: { [CONTRACTS_WORKER_SCRIPT]: 24.1, [SLEEVES_WORKER_SCRIPT]: 73.4 },
  });
  fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundled worker");
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: base.config };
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

const execIndex = (fake: FakeNsHandle, script: string) =>
  fake.calls.findIndex((call) => call.method === "exec" && call.args[0] === script);
const sleevesExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === SLEEVES_WORKER_SCRIPT);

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
    now: 1_000,
  });
}

describe("act.ts sleeves launch", () => {
  it("launches the sleeves worker on an ordinary tick, right after the contracts worker", async () => {
    const { fake, config } = setup();

    const result = await executeTick(fake, config, [], "augments");

    const contracts = execIndex(fake, CONTRACTS_WORKER_SCRIPT);
    const sleeves = execIndex(fake, SLEEVES_WORKER_SCRIPT);
    expect(contracts).toBeGreaterThanOrEqual(0);
    expect(sleeves).toBeGreaterThan(contracts);
    // The access read comes after the contracts launch and before the sleeves exec.
    const access = fake.calls.findIndex((call) => call.method === "getResetInfo");
    expect(access).toBeGreaterThan(contracts);
    expect(access).toBeLessThan(sleeves);
    expect(sleevesExecs(fake).map((call) => call.args)).toEqual([
      [SLEEVES_WORKER_SCRIPT, "home", 1],
    ]);
    expect(result.sleevesLaunch).toMatchObject({ state: "launched" });
    expect(fake.counters.sleeveCalls).toBe(0);
  });

  it("makes no sleeves launch check on a tick that installs augmentations", async () => {
    const { fake, config } = setup();

    const result = await executeTick(
      fake,
      config,
      [{ type: "installAugmentations", names: [GEN1], reason: "install" }],
      "augments",
    );

    expect(result.results[0]).toMatchObject({ ok: true, action: "installAugmentations" });
    expect(sleevesExecs(fake)).toEqual([]);
    expect(fake.calls.some((call) => call.method === "getResetInfo")).toBe(false);
    expect(result.sleevesLaunch).toBeUndefined();
  });

  it("makes no sleeves launch check on a tick that destroys the world daemon", async () => {
    const { fake, config } = setup();

    const result = await executeTick(
      fake,
      config,
      [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
      "worlddaemon",
    );

    expect(result.results[0]).toMatchObject({ ok: true, action: "hackWorldDaemon" });
    expect(sleevesExecs(fake)).toEqual([]);
    expect(result.sleevesLaunch).toBeUndefined();
  });

  it("respects a mid-run disable written to /data/config.json over main's startup config", async () => {
    const { fake, config } = setup();
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, sleeves: { ...config.sleeves, enabled: false } }),
    );

    const result = await executeTick(fake, config, [], "augments");

    expect(result.sleevesLaunch).toEqual({ state: "disabled", reason: "sleeves.enabled is false" });
    expect(sleevesExecs(fake)).toEqual([]);
  });

  it("respects a per-BitNode override disabling the current node (spec § 5.2)", async () => {
    const { fake, config } = setup();
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({
        ...config,
        sleeves: { ...config.sleeves, bitnodeOverrides: { "10": { enabled: false } } },
      }),
    );

    const result = await executeTick(fake, config, [], "augments");

    expect(result.sleevesLaunch).toEqual({
      state: "disabled",
      reason: "sleeves.bitnodeOverrides.10.enabled is false",
    });
    expect(sleevesExecs(fake)).toEqual([]);
  });
});
