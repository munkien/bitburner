import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  BLADEBURNER_WORKER_SCRIPT,
  currentBladeburnerConfig,
  ensureBladeburnerWorker,
  hasBladeburnerAccess,
  planBladeburnerLaunch,
  type BladeburnerLaunchObservation,
} from "../../packages/suite/src/bladeburner/launch.ts";
import type { ResetInfoView } from "../../packages/suite/src/orchestrator/ns.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withBladeburnerWorld } from "../../packages/suite/src/testing/fixtures.ts";

const WORKER_RAM = 40;
const view = (currentNode: number, sf: Record<number, number> = {}): ResetInfoView => ({
  currentNode,
  lastAugReset: 0,
  lastNodeReset: 0,
  ownedSF: new Map(Object.entries(sf).map(([k, v]) => [Number(k), v])),
});
const observation = (over: Partial<BladeburnerLaunchObservation> = {}): BladeburnerLaunchObservation => ({
  enabled: true,
  access: view(6),
  running: false,
  homeFreeRam: 128,
  scriptRam: WORKER_RAM,
  ...over,
});

function setup(bitNode = 6, sourceFile6 = 6, homeRam = 128): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("fresh");
  const fixture = withBladeburnerWorld(base, { bitNode, sourceFile6, sourceFile7: 0 });
  const fake = createFakeNs({
    fixture: { ...fixture, home: { ...fixture.home, maxRam: homeRam } },
    scriptRam: { [BLADEBURNER_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(BLADEBURNER_WORKER_SCRIPT, "// bundled worker");
  return { fake, config: base.config };
}

const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === BLADEBURNER_WORKER_SCRIPT);
const bbCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method.startsWith("bladeburner."));

describe("Bladeburner launcher", () => {
  it("requires BitNode 6/7 or SF6/SF7", () => {
    expect(hasBladeburnerAccess(view(6))).toBe(true);
    expect(hasBladeburnerAccess(view(7))).toBe(true);
    expect(hasBladeburnerAccess(view(1, { 6: 1 }))).toBe(true);
    expect(hasBladeburnerAccess(view(1, { 7: 1 }))).toBe(true);
    expect(hasBladeburnerAccess(view(1))).toBe(false);
  });

  it("plans launch states", () => {
    expect(planBladeburnerLaunch(observation({ enabled: false }))).toMatchObject({ state: "disabled" });
    expect(planBladeburnerLaunch(observation({ access: view(1) }))).toEqual({
      launch: false,
      state: "unavailable",
      reason: "no Source-File 6/7 and not in BitNode 6 or 7 (getResetInfo: node=1, SF6=0, SF7=0)",
    });
    expect(planBladeburnerLaunch(observation({ running: true }))).toMatchObject({ state: "running" });
    expect(planBladeburnerLaunch(observation({ scriptRam: 0 }))).toMatchObject({ state: "not-launched" });
    expect(planBladeburnerLaunch(observation({ homeFreeRam: 1 }))).toMatchObject({
      state: "not-launched",
      reason: "need 40.00 GB, free 1.00 GB",
    });
    expect(planBladeburnerLaunch(observation())).toEqual({ launch: true });
  });

  it("launches without touching bladeburner from main, and respects disable/access/RAM", () => {
    const { fake, config } = setup();
    expect(ensureBladeburnerWorker(fake.ns, config)).toMatchObject({ state: "launched" });
    expect(workerExecs(fake)).toHaveLength(1);
    expect(bbCalls(fake)).toEqual([]);

    const noAccess = setup(1, 0);
    expect(ensureBladeburnerWorker(noAccess.fake.ns, noAccess.config).state).toBe("unavailable");
    expect(workerExecs(noAccess.fake)).toEqual([]);

    const live = setup();
    live.fake.fs.seed(
      CONFIG_PATH,
      JSON.stringify({ ...live.config, bladeburner: { ...live.config.bladeburner, enabled: false } }),
    );
    expect(currentBladeburnerConfig(live.fake.ns, live.config).enabled).toBe(false);
    expect(ensureBladeburnerWorker(live.fake.ns, live.config)).toEqual({
      state: "disabled",
      reason: "bladeburner.enabled is false",
    });

    const small = setup(6, 6, 10);
    expect(ensureBladeburnerWorker(small.fake.ns, small.config)).toMatchObject({ state: "not-launched" });
  });
});
