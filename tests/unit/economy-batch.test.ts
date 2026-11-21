import { describe, expect, it } from "vitest";
import {
  createBatchAnalyzer,
  launchHwgwBatch,
  planHwgwBatch,
  RATIO_TARGET,
} from "../../packages/suite/src/economy/batch";
import { GROW_WORKER, HACK_WORKER, WEAKEN_WORKER } from "../../packages/suite/src/economy/workers";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { Observation, ServerObservation } from "../../packages/suite/src/orchestrator/types";
import { createClock } from "../../packages/suite/src/testing/clock";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { makeConfig } from "./orchestrator-fixtures";

const WORKER_RAM = {
  [HACK_WORKER]: 1.75,
  [GROW_WORKER]: 1.75,
  [WEAKEN_WORKER]: 1.75,
} as const;

function targetOf(observation: Observation, hostname: string): ServerObservation {
  const target = observation.servers.find((server) => server.hostname === hostname);
  if (target === undefined) {
    throw new Error(`missing ${hostname} in observation`);
  }
  return target;
}

function matureSetup() {
  const fixture = loadBn1Fixture("fresh");
  const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
  fake.mutate.setHacking(1_000);
  fake.ns.nuke("foodnstuff");
  const observation = observe(fake.ns, { now: 0, tick: 0 });
  return { fake, observation };
}

describe("economy HWGW batch sizing", () => {
  it("matches the analyzer thread predictions within 5% and uses one action per worker", () => {
    const { fake, observation } = matureSetup();
    const target = targetOf(observation, "foodnstuff");
    const plan = planHwgwBatch({
      target,
      freeRam: 1_000_000,
      workerRam: { hack: 0.001, grow: 0.001, weaken: 0.001 },
      safetyMarginMs: 5_000,
      analyzer: createBatchAnalyzer(fake.ns),
    });

    expect(plan.fits).toBe(true);
    expect(plan.threads.hack).toBeGreaterThan(0);
    expect(plan.threads.grow).toBeGreaterThan(0);
    expect(plan.threads.weaken1).toBeGreaterThan(0);
    expect(plan.threads.weaken2).toBeGreaterThan(0);

    // Recompute each prediction independently from the fake's analyzers.
    const predictedGrow = fake.ns.growthAnalyze("foodnstuff", plan.growMultiplier);
    const predictedWeaken1 =
      fake.ns.hackAnalyzeSecurity(plan.threads.hack) / fake.ns.weakenAnalyze(1);
    const predictedWeaken2 =
      fake.ns.growthAnalyzeSecurity(plan.threads.grow) / fake.ns.weakenAnalyze(1);

    expect(plan.predictedThreads.grow).toBeCloseTo(predictedGrow, 9);
    expect(plan.predictedThreads.weaken1).toBeCloseTo(predictedWeaken1, 9);
    expect(plan.predictedThreads.weaken2).toBeCloseTo(predictedWeaken2, 9);
    expect(plan.threads.grow).toBe(Math.ceil(predictedGrow));
    expect(plan.threads.weaken1).toBe(Math.ceil(predictedWeaken1));
    expect(plan.threads.weaken2).toBe(Math.ceil(predictedWeaken2));

    const ratios = [
      plan.threads.grow / predictedGrow,
      plan.threads.weaken1 / predictedWeaken1,
      plan.threads.weaken2 / predictedWeaken2,
    ];
    for (const ratio of ratios) {
      expect(Math.abs(ratio - 1)).toBeLessThanOrEqual(RATIO_TARGET);
    }
    expect(plan.threadRatioError).toBeLessThanOrEqual(RATIO_TARGET);
  });

  it("orders finishes hack → weaken1 → grow → weaken2 and keeps every delay non-negative", () => {
    const { fake, observation } = matureSetup();
    const target = targetOf(observation, "foodnstuff");
    const plan = planHwgwBatch({
      target,
      freeRam: 1_000_000,
      workerRam: { hack: 0.001, grow: 0.001, weaken: 0.001 },
      safetyMarginMs: 5_000,
      analyzer: createBatchAnalyzer(fake.ns),
    });

    const finish = {
      hack: plan.durations.hack + plan.delays.hack,
      weaken1: plan.durations.weaken + plan.delays.weaken1,
      grow: plan.durations.grow + plan.delays.grow,
      weaken2: plan.durations.weaken + plan.delays.weaken2,
    };
    expect(Object.values(plan.delays).every((delay) => delay >= 0)).toBe(true);
    expect(finish.hack).toBeLessThan(finish.weaken1);
    expect(finish.weaken1).toBeLessThan(finish.grow);
    expect(finish.grow).toBeLessThan(finish.weaken2);
    expect(finish.weaken1 - finish.hack).toBeCloseTo(5_000, 6);
    expect(finish.grow - finish.weaken1).toBeCloseTo(5_000, 6);
    expect(finish.weaken2 - finish.grow).toBeCloseTo(5_000, 6);
  });

  it("never plans more thread RAM than the free RAM it was given", () => {
    const { fake, observation } = matureSetup();
    const target = targetOf(observation, "n00dles");
    const analyzer = createBatchAnalyzer(fake.ns);
    for (const freeRam of [0, 1, 2, 4, 8, 16, 32, 48, 64]) {
      const plan = planHwgwBatch({
        target,
        freeRam,
        workerRam: { hack: 1.75, grow: 1.75, weaken: 1.75 },
        safetyMarginMs: 5_000,
        analyzer,
      });
      if (plan.fits) {
        expect(plan.totalRam, `freeRam=${freeRam}`).toBeLessThanOrEqual(freeRam);
        const threads =
          plan.threads.hack + plan.threads.grow + plan.threads.weaken1 + plan.threads.weaken2;
        expect(threads).toBeGreaterThan(0);
      }
    }

    const ample = planHwgwBatch({
      target,
      freeRam: 64,
      workerRam: { hack: 1.75, grow: 1.75, weaken: 1.75 },
      safetyMarginMs: 5_000,
      analyzer,
    });
    expect(ample.fits).toBe(true);
    expect(ample.totalRam).toBeLessThanOrEqual(64);
  });

  it("refuses to plan against a server with no money", () => {
    const { fake, observation } = matureSetup();
    const empty = { ...targetOf(observation, "n00dles"), moneyAvailable: 0 };
    const plan = planHwgwBatch({
      target: empty,
      freeRam: 64,
      workerRam: { hack: 1.75, grow: 1.75, weaken: 1.75 },
      safetyMarginMs: 5_000,
      analyzer: createBatchAnalyzer(fake.ns),
    });
    expect(plan.fits).toBe(false);
    expect(plan.reason).toMatch(/holds no money/i);
  });
});

describe("economy proto-batcher launcher", () => {
  it("launches four workers with analyzer-sized threads inside the host's free RAM", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, clock: createClock(0), scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    const outcome = launchHwgwBatch(
      fake.ns,
      makeConfig(),
      { target: "n00dles", phase: "money", reason: "test" },
      observation,
    );

    expect(outcome.launched).toBe(1);
    expect(outcome.plan?.fits).toBe(true);
    const procs = fake.inspect().procs;
    expect(procs.map((proc) => proc.filename)).toEqual([
      HACK_WORKER,
      WEAKEN_WORKER,
      GROW_WORKER,
      WEAKEN_WORKER,
    ]);
    const plan = outcome.plan!;
    expect(procs.map((proc) => proc.threads)).toEqual([
      plan.threads.hack,
      plan.threads.weaken1,
      plan.threads.grow,
      plan.threads.weaken2,
    ]);
    expect(procs.map((proc) => proc.args)).toEqual([
      ["n00dles", plan.delays.hack],
      ["n00dles", plan.delays.weaken1],
      ["n00dles", plan.delays.grow],
      ["n00dles", plan.delays.weaken2],
    ]);
    const usedRam = procs.reduce((sum, proc) => sum + 1.75 * proc.threads, 0);
    expect(usedRam).toBeCloseTo(plan.totalRam, 9);
    expect(usedRam).toBeLessThanOrEqual(64);
    expect(fake.inspect().logs.join("\n")).toMatch(/safetyMarginMs=5000/);
  });

  it("does not launch when the only host cannot fit one batch", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    const outcome = launchHwgwBatch(
      fake.ns,
      makeConfig(),
      { target: "n00dles", phase: "money", reason: "test" },
      observation,
    );

    expect(outcome.launched).toBe(0);
    expect(fake.inspect().procs).toEqual([]);
    expect((outcome.warnings ?? []).join(" ")).toMatch(/HWGW|free RAM|fit/i);
  });

  it("stops launching when maxBatches are already in flight", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 128;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    const base = makeConfig();
    const config = { ...base, batching: { ...base.batching, maxBatches: 1 } };
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    const first = launchHwgwBatch(
      fake.ns,
      config,
      { target: "n00dles", phase: "money", reason: "first" },
      observation,
    );
    const second = launchHwgwBatch(
      fake.ns,
      config,
      { target: "n00dles", phase: "money", reason: "second" },
      observe(fake.ns, { now: 1, tick: 1 }),
    );

    expect(first.launched).toBe(1);
    expect(second.launched).toBe(0);
    expect(fake.inspect().procs).toHaveLength(4);
  });

  it("throws loudly on an unsupported batchType instead of doing nothing", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    const base = makeConfig();
    const config = {
      ...base,
      batching: { ...base.batching, batchType: "shotgun" as unknown as "hack_grow_weaken" },
    };
    fake.ns.nuke("n00dles");
    const observation = observe(fake.ns, { now: 0, tick: 0 });
    expect(() =>
      launchHwgwBatch(
        fake.ns,
        config,
        { target: "n00dles", phase: "money", reason: "test" },
        observation,
      ),
    ).toThrow(/unsupported batchType/i);
  });
});
