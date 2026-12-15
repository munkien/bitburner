import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  GANG_WORKER_SCRIPT,
  currentGangConfig,
  ensureGangWorker,
  hasGangAccess,
  planGangLaunch,
  type GangLaunchObservation,
} from "../../packages/suite/src/gang/launch.ts";
import type { ResetInfoView } from "../../packages/suite/src/orchestrator/ns.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import {
  loadBn1Fixture,
  withGangWorld,
  type FixtureGangWorld,
} from "../../packages/suite/src/testing/fixtures.ts";

const WORKER_RAM = 50;
const view = (currentNode: number, sf2 = 0): ResetInfoView => ({
  currentNode,
  lastAugReset: 0,
  lastNodeReset: 0,
  ownedSF: sf2 > 0 ? new Map([[2, sf2]]) : new Map(),
});
const observation = (over: Partial<GangLaunchObservation> = {}): GangLaunchObservation => ({
  enabled: true,
  access: view(2),
  running: false,
  homeFreeRam: 128,
  scriptRam: WORKER_RAM,
  ...over,
});

function setup(world: Partial<FixtureGangWorld> = {}, homeRam = 128): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("fresh");
  const fixture = withGangWorld(base, {
    faction: "Slum Snakes",
    bitNode: 2,
    sourceFile2: 2,
    ...world,
  });
  const fake = createFakeNs({
    fixture: { ...fixture, home: { ...fixture.home, maxRam: homeRam } },
    scriptRam: { [GANG_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(GANG_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: base.config };
}

const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === GANG_WORKER_SCRIPT);
const gangCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method.startsWith("gang."));

describe("gang launcher", () => {
  it("requires BitNode-2 or Source-File 2", () => {
    expect(hasGangAccess(view(2))).toBe(true);
    expect(hasGangAccess(view(1, 1))).toBe(true);
    expect(hasGangAccess(view(1))).toBe(false);
  });

  it("plans disabled, unavailable, running, missing-script, RAM and launch states", () => {
    expect(planGangLaunch(observation({ enabled: false }))).toMatchObject({ state: "disabled" });
    expect(planGangLaunch(observation({ access: view(1) }))).toEqual({
      launch: false,
      state: "unavailable",
      reason: "no Source-File 2 and not in BitNode 2 (getResetInfo: node=1, SF2=0)",
    });
    expect(planGangLaunch(observation({ running: true }))).toMatchObject({ state: "running" });
    expect(planGangLaunch(observation({ scriptRam: 0 }))).toMatchObject({
      state: "not-launched",
      reason: "gang/worker.ts is not on home",
    });
    expect(planGangLaunch(observation({ homeFreeRam: 10 }))).toEqual({
      launch: false,
      state: "not-launched",
      reason: "need 50.00 GB, free 10.00 GB",
    });
    expect(planGangLaunch(observation())).toEqual({ launch: true });
  });

  it("launches the worker on access and makes zero gang calls from main", () => {
    const { fake, config } = setup();
    const result = ensureGangWorker(fake.ns, config);
    expect(result).toMatchObject({ state: "launched" });
    expect(workerExecs(fake)).toHaveLength(1);
    expect(gangCalls(fake)).toEqual([]);
  });

  it("does not launch without access or when disabled in the live config", () => {
    const noAccess = setup({ bitNode: 1, sourceFile2: 0 });
    expect(ensureGangWorker(noAccess.fake.ns, noAccess.config).state).toBe("unavailable");
    expect(workerExecs(noAccess.fake)).toEqual([]);

    const { fake, config } = setup();
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, gang: { ...config.gang, enabled: false } }),
    );
    expect(currentGangConfig(fake.ns, config).enabled).toBe(false);
    expect(ensureGangWorker(fake.ns, config)).toEqual({
      state: "disabled",
      reason: "gang.enabled is false",
    });
    expect(workerExecs(fake)).toEqual([]);
  });

  it("does not launch when home RAM is below the worker cost", () => {
    const { fake, config } = setup({}, 10);
    const result = ensureGangWorker(fake.ns, config);
    expect(result).toMatchObject({ state: "not-launched" });
    expect(workerExecs(fake)).toEqual([]);
  });
});
