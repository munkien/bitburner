import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  CORPORATION_WORKER_SCRIPT,
  currentCorporationConfig,
  ensureCorporationWorker,
  planCorporationLaunch,
  type CorporationLaunchObservation,
} from "../../packages/suite/src/corporation/launch.ts";
import type { ResetInfoView } from "../../packages/suite/src/orchestrator/ns.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withCorporationWorld } from "../../packages/suite/src/testing/fixtures.ts";

const WORKER_RAM = 48;
const view = (currentNode: number, sf3 = 0): ResetInfoView => ({
  currentNode,
  lastAugReset: 0,
  lastNodeReset: 0,
  ownedSF: sf3 > 0 ? new Map([[3, sf3]]) : new Map(),
});
const observation = (over: Partial<CorporationLaunchObservation> = {}): CorporationLaunchObservation => ({
  enabled: true,
  access: view(3),
  running: false,
  homeFreeRam: 128,
  scriptRam: WORKER_RAM,
  ...over,
});

function setup(bitNode = 3, sourceFile3 = 3, homeRam = 128): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("fresh");
  const fixture = withCorporationWorld(base, { bitNode, sourceFile3 });
  const fake = createFakeNs({
    fixture: { ...fixture, home: { ...fixture.home, maxRam: homeRam } },
    scriptRam: { [CORPORATION_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(CORPORATION_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: base.config };
}

const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === CORPORATION_WORKER_SCRIPT);
const corpCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method.startsWith("corporation."));

describe("corporation launcher", () => {
  it("plans disabled, unavailable, running, missing-script, RAM and launch states", () => {
    expect(planCorporationLaunch(observation({ enabled: false }))).toMatchObject({ state: "disabled" });
    expect(planCorporationLaunch(observation({ access: view(1) }))).toEqual({
      launch: false,
      state: "unavailable",
      reason: "no Source-File 3 and not in BitNode 3 (getResetInfo: node=1, SF3=0)",
    });
    expect(planCorporationLaunch(observation({ running: true }))).toMatchObject({ state: "running" });
    expect(planCorporationLaunch(observation({ scriptRam: 0 }))).toMatchObject({ state: "not-launched" });
    expect(planCorporationLaunch(observation({ homeFreeRam: 10 }))).toEqual({
      launch: false,
      state: "not-launched",
      reason: "need 48.00 GB, free 10.00 GB",
    });
    expect(planCorporationLaunch(observation())).toEqual({ launch: true });
  });

  it("launches on SF3/BN3 without touching the corporation namespace from main", () => {
    const { fake, config } = setup();
    const result = ensureCorporationWorker(fake.ns, config);
    expect(result).toMatchObject({ state: "launched" });
    expect(workerExecs(fake)).toHaveLength(1);
    expect(corpCalls(fake)).toEqual([]);
  });

  it("does not launch without access, when disabled, or with insufficient RAM", () => {
    const noAccess = setup(1, 0);
    expect(ensureCorporationWorker(noAccess.fake.ns, noAccess.config).state).toBe("unavailable");
    expect(workerExecs(noAccess.fake)).toEqual([]);

    const { fake, config } = setup();
    fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...config, corporation: { ...config.corporation, enabled: false } }),
    );
    expect(currentCorporationConfig(fake.ns, config).enabled).toBe(false);
    expect(ensureCorporationWorker(fake.ns, config)).toEqual({
      state: "disabled",
      reason: "corporation.enabled is false",
    });
    expect(workerExecs(fake)).toEqual([]);

    const small = setup(3, 3, 10);
    expect(ensureCorporationWorker(small.fake.ns, small.config)).toMatchObject({ state: "not-launched" });
  });
});
