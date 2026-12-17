import { describe, expect, it } from "vitest";
import {
  createBatchAnalyzer,
  launchHwgwBatch,
  planHwgwBatch,
  type BatchAnalyzer,
} from "../../packages/suite/src/economy/batch";
import { GROW_WORKER, HACK_WORKER, WEAKEN_WORKER } from "../../packages/suite/src/economy/workers";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { Observation, ServerObservation } from "../../packages/suite/src/orchestrator/types";
import { createClock } from "../../packages/suite/src/testing/clock";
import {
  createFakeNs,
  type FakeNsHandle,
  type FakeProcess,
} from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { DEFAULTS } from "../../packages/config-schema/src/index";
import { makeConfig } from "./orchestrator-fixtures";

const RATIO_TOLERANCE = DEFAULTS.batching.ratioTolerance;
const STEAL_LIMIT = DEFAULTS.batching.stealLimit;

/** Plan inputs with the configured batching thresholds. */
function planInput(
  target: ServerObservation,
  analyzer: BatchAnalyzer,
  freeRam: number,
  overrides: Partial<{ safetyMarginMs: number; ratioTolerance: number; stealLimit: number }> = {},
) {
  return {
    target,
    freeRam,
    workerRam: { hack: 0.001, grow: 0.001, weaken: 0.001 },
    safetyMarginMs: overrides.safetyMarginMs ?? 5_000,
    ratioTolerance: overrides.ratioTolerance ?? RATIO_TOLERANCE,
    stealLimit: overrides.stealLimit ?? STEAL_LIMIT,
    analyzer,
  };
}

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

/**
 * Runs a launched worker against the fake game and releases it when done. The
 * fake has no per-script thread context, so the runner passes `proc.threads`
 * explicitly, exactly as the game charges the launched threads.
 */
function runnerFor(fake: FakeNsHandle) {
  return (proc: FakeProcess): void => {
    const target = String(proc.args[0]);
    const additionalMsec = Number(proc.args[1]);
    const opts = { threads: proc.threads, additionalMsec };
    let action: Promise<number>;
    switch (proc.filename) {
      case HACK_WORKER:
        action = fake.ns.hack(target, opts);
        break;
      case GROW_WORKER:
        action = fake.ns.grow(target, opts);
        break;
      case WEAKEN_WORKER:
        action = fake.ns.weaken(target, opts);
        break;
      default:
        throw new Error(`test runner: unknown worker ${proc.filename}`);
    }
    void action.then(
      () => {
        fake.ns.kill(proc.pid);
      },
      () => {
        fake.ns.kill(proc.pid);
      },
    );
  };
}

/** Total threads launched for one leg; multi-host packing may emit several processes. */
function threadsOnLeg(procs: readonly FakeProcess[], filename: string, delay: number): number {
  return procs
    .filter((proc) => proc.filename === filename && proc.args[1] === delay)
    .reduce((sum, proc) => sum + proc.threads, 0);
}

/** Assert the launched processes carry exactly one batch's threads on every leg. */
function expectSingleBatch(
  procs: readonly FakeProcess[],
  plan: NonNullable<ReturnType<typeof launchHwgwBatch>["plan"]>,
): void {
  expect(threadsOnLeg(procs, HACK_WORKER, plan.delays.hack)).toBe(plan.threads.hack);
  expect(threadsOnLeg(procs, WEAKEN_WORKER, plan.delays.weaken1)).toBe(plan.threads.weaken1);
  expect(threadsOnLeg(procs, GROW_WORKER, plan.delays.grow)).toBe(plan.threads.grow);
  expect(threadsOnLeg(procs, WEAKEN_WORKER, plan.delays.weaken2)).toBe(plan.threads.weaken2);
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
    const plan = planHwgwBatch(planInput(target, createBatchAnalyzer(fake.ns), 1_000_000));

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
      expect(Math.abs(ratio - 1)).toBeLessThanOrEqual(RATIO_TOLERANCE);
    }
    expect(plan.threadRatioError).toBeLessThanOrEqual(RATIO_TOLERANCE);
  });

  it("derives growMultiplier independently and grows for the analyzer's thread count", () => {
    const { fake, observation } = matureSetup();
    const target = targetOf(observation, "foodnstuff");
    const analyzer = createBatchAnalyzer(fake.ns);
    const plan = planHwgwBatch(planInput(target, analyzer, 1_000_000));

    expect(plan.fits).toBe(true);
    const hackFraction = fake.ns.hackAnalyze("foodnstuff");
    const independentMultiplier =
      target.moneyMax / (target.moneyAvailable * (1 - hackFraction * plan.threads.hack));
    expect(plan.growMultiplier).toBeCloseTo(independentMultiplier, 12);

    const independentGrowThreads = fake.ns.growthAnalyze("foodnstuff", independentMultiplier);
    expect(plan.predictedThreads.grow).toBeCloseTo(independentGrowThreads, 12);
    expect(plan.threads.grow).toBe(Math.ceil(independentGrowThreads - 1e-9));
  });

  it("orders finishes hack → weaken1 → grow → weaken2 and keeps every delay non-negative", () => {
    const { fake, observation } = matureSetup();
    const target = targetOf(observation, "foodnstuff");
    const plan = planHwgwBatch(planInput(target, createBatchAnalyzer(fake.ns), 1_000_000));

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
    const observed = targetOf(observation, "n00dles");
    const target = { ...observed, moneyAvailable: observed.moneyMax };
    const analyzer = createBatchAnalyzer(fake.ns);
    for (const freeRam of [0, 1, 2, 4, 8, 16, 32, 48, 64]) {
      const plan = planHwgwBatch({
        ...planInput(target, analyzer, freeRam),
        workerRam: { hack: 1.75, grow: 1.75, weaken: 1.75 },
      });
      if (plan.fits) {
        expect(plan.totalRam, `freeRam=${freeRam}`).toBeLessThanOrEqual(freeRam);
        const threads =
          plan.threads.hack + plan.threads.grow + plan.threads.weaken1 + plan.threads.weaken2;
        expect(threads).toBeGreaterThan(0);
      }
    }

    const ample = planHwgwBatch({
      ...planInput(target, analyzer, 64),
      workerRam: { hack: 1.75, grow: 1.75, weaken: 1.75 },
    });
    expect(ample.fits).toBe(true);
    expect(ample.totalRam).toBeLessThanOrEqual(64);
  });

  it("refuses to plan against a server with no money", () => {
    const { fake, observation } = matureSetup();
    const empty = { ...targetOf(observation, "n00dles"), moneyAvailable: 0 };
    const plan = planHwgwBatch({
      ...planInput(empty, createBatchAnalyzer(fake.ns), 64),
      workerRam: { hack: 1.75, grow: 1.75, weaken: 1.75 },
    });
    expect(plan.fits).toBe(false);
    expect(plan.reason).toMatch(/holds no money/i);
  });

  it("launches only plans inside ratioTolerance across constrained home RAM, and parks when impossible", () => {
    for (const ram of [2, 64, 128]) {
      const fixture = loadBn1Fixture("fresh");
      fixture.home.maxRam = ram;
      const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
      for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
        fake.fs.seed(script, `// ${script}`);
      }
      fake.ns.nuke("n00dles");
      fake.mutate.setServer("n00dles", { money: 1_750_000 });
      const observation = observe(fake.ns, { now: 0, tick: 0 });
      const outcome = launchHwgwBatch(
        fake.ns,
        makeConfig(),
        { target: "n00dles", phase: "money", reason: `home ${ram}` },
        observation,
      );

      if (ram === 2) {
        // Four threads (hack + weaken + grow + weaken) need 7 GB; home 2 GB
        // plus the 4 GB target is 6 GB, so the batch parks.
        expect(outcome.launched, `home ${ram}`).toBe(0);
        expect(fake.inspect().procs).toEqual([]);
        expect((outcome.warnings ?? []).join(" ")).toMatch(/free RAM|ratioTolerance|fit/i);
      } else {
        expect(outcome.launched, `home ${ram}`).toBe(1);
        expect(outcome.plan?.fits).toBe(true);
        expect(outcome.plan?.threadRatioError ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
          makeConfig().batching.ratioTolerance,
        );
      }
    }
  });

  it("parks with the best error instead of marking an over-tolerance plan as fitting", () => {
    const { observation } = matureSetup();
    const target = targetOf(observation, "foodnstuff");
    // A deliberately awkward analyzer: predicted grow is 1.5 threads, which
    // rounds to 2 and has a 33% relative error, far above 5%.
    const awkward: BatchAnalyzer = {
      hackFraction: () => 0.01,
      hackSecurity: (threads) => 0.002 * threads,
      growthThreads: () => 1.5,
      growSecurity: (threads) => 0.004 * threads,
      weakenAmount: (threads) => 0.05 * threads,
      hackDuration: () => 1_000,
      growDuration: () => 3_000,
      weakenDuration: () => 4_000,
    };
    const plan = planHwgwBatch(planInput(target, awkward, 1_000_000));
    expect(plan.fits).toBe(false);
    expect(plan.threadRatioError).toBeGreaterThan(RATIO_TOLERANCE);
    expect(plan.reason).toMatch(/ratioTolerance/);
    expect(plan.reason).toMatch(/best error/);
  });
});

describe("economy proto-batcher launcher", () => {
  it("honors config.batching.ratioTolerance instead of a hardcoded default", () => {
    const launch = (ratioTolerance: number) => {
      const fixture = loadBn1Fixture("fresh");
      fixture.home.maxRam = 64;
      const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
      for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
        fake.fs.seed(script, `// ${script}`);
      }
      fake.ns.nuke("n00dles");
      fake.mutate.setServer("n00dles", { money: 1_750_000 });
      const outcome = launchHwgwBatch(
        fake.ns,
        makeConfig({ batching: { ratioTolerance } }),
        { target: "n00dles", phase: "money", reason: `tolerance ${ratioTolerance}` },
        observe(fake.ns, { now: 0, tick: 0 }),
      );
      return { outcome, fake };
    };

    const strict = launch(DEFAULTS.batching.ratioTolerance);
    expect(strict.outcome.launched).toBe(1);
    expect(strict.outcome.plan?.threads.hack).toBe(24);
    expect(strict.outcome.plan?.threadRatioError).toBe(0);

    // A looser configured tolerance admits a larger, less exact batch. The
    // difference proves the launcher reads config rather than a literal 0.05.
    const loose = launch(1);
    expect(loose.outcome.launched).toBe(1);
    expect(loose.outcome.plan?.threads.hack).toBeGreaterThan(
      strict.outcome.plan?.threads.hack ?? 0,
    );
    expect(loose.outcome.plan?.threadRatioError ?? 0).toBeGreaterThan(
      DEFAULTS.batching.ratioTolerance,
    );
    expect(loose.outcome.plan?.threadRatioError ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(1);
    // 64 GB home plus the rooted 4 GB target.
    expect(loose.outcome.plan?.totalRam).toBeLessThanOrEqual(68);
  });

  it("honors config.batching.stealLimit instead of a hardcoded half", () => {
    const launch = (stealLimit: number) => {
      const fixture = loadBn1Fixture("fresh");
      fixture.home.maxRam = 64;
      const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
      for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
        fake.fs.seed(script, `// ${script}`);
      }
      fake.ns.nuke("n00dles");
      fake.mutate.setServer("n00dles", { money: 1_750_000 });
      const outcome = launchHwgwBatch(
        fake.ns,
        makeConfig({ batching: { stealLimit } }),
        { target: "n00dles", phase: "money", reason: `steal ${stealLimit}` },
        observe(fake.ns, { now: 0, tick: 0 }),
      );
      return outcome;
    };

    const tight = launch(0.01);
    expect(tight.launched).toBe(1);
    expect(tight.plan?.threads.hack).toBe(2);
    const stolen =
      (tight.plan?.hackFraction ?? Number.POSITIVE_INFINITY) * (tight.plan?.threads.hack ?? 0);
    expect(stolen).toBeLessThanOrEqual(0.01);
    // The default 0.5 ceiling would have launched 24 hack threads on this host.
    expect(launch(DEFAULTS.batching.stealLimit).plan?.threads.hack).toBe(24);
  });

  it("caps the hack threads at the steal limit with ample RAM", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 1_024;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000 });
    const config = makeConfig({ batching: { ratioTolerance: 1, stealLimit: 0.5 } });
    const outcome = launchHwgwBatch(
      fake.ns,
      config,
      { target: "n00dles", phase: "money", reason: "largest compliant" },
      observe(fake.ns, { now: 0, tick: 0 }),
    );

    expect(outcome.launched).toBe(1);
    const plan = outcome.plan!;
    const cap = Math.floor(config.batching.stealLimit / plan.hackFraction);
    expect(plan.threads.hack).toBe(cap);
    expect(plan.threads.hack).toBe(121);
    // RAM is ample (234.5 GB of 1024), so the steal ceiling is what stops it.
    expect(plan.totalRam).toBeLessThanOrEqual(1_024);
    for (let hack = cap + 1; hack <= cap + 10; hack += 1) {
      expect(hack * plan.hackFraction).toBeGreaterThan(config.batching.stealLimit);
    }
  });

  it("launches one HWGW batch across every rooted host within RAM and finish order", async () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, clock: createClock(0), scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000 });
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    const outcome = launchHwgwBatch(
      fake.ns,
      makeConfig(),
      { target: "n00dles", phase: "money", reason: "test" },
      observation,
    );

    expect(outcome.launched).toBe(1);
    expect(outcome.plan?.fits).toBe(true);
    const plan = outcome.plan!;
    const procs = fake.inspect().procs;
    expect(procs.every((proc) => proc.args[0] === "n00dles")).toBe(true);
    expectSingleBatch(procs, plan);
    const usedRam = procs.reduce((sum, proc) => sum + 1.75 * proc.threads, 0);
    expect(usedRam).toBeCloseTo(plan.totalRam, 9);
    expect(usedRam).toBeLessThanOrEqual(68);
    for (const [host, maxRam] of [
      ["home", 64],
      ["n00dles", 4],
    ] as const) {
      const hostUsed = procs
        .filter((proc) => proc.host === host)
        .reduce((sum, proc) => sum + 1.75 * proc.threads, 0);
      expect(hostUsed).toBeLessThanOrEqual(maxRam);
    }
    expect(fake.inspect().logs.join("\n")).toMatch(/safetyMarginMs=5000/);
  });

  it("spreads one HWGW batch across every rooted host, including the target", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.ns.nuke("foodnstuff");
    fake.mutate.setServer("n00dles", { money: 1_750_000, security: 1 });
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    const outcome = launchHwgwBatch(
      fake.ns,
      makeConfig(),
      { target: "n00dles", phase: "money", reason: "multi-host" },
      observation,
    );

    expect(outcome.launched).toBe(1);
    const procs = fake.inspect().procs;
    const hosts = new Set(procs.map((proc) => proc.host));
    // The target n00dles (4 GB), foodnstuff (16 GB) and home (64 GB) all take part.
    expect(hosts).toEqual(new Set(["foodnstuff", "home", "n00dles"]));
    expect(procs.every((proc) => proc.args[0] === "n00dles")).toBe(true);
    const usedOn = (host: string): number =>
      procs
        .filter((proc) => proc.host === host)
        .reduce((sum, proc) => sum + 1.75 * proc.threads, 0);
    const targetUsed = usedOn("n00dles");
    const foodUsed = usedOn("foodnstuff");
    const homeUsed = usedOn("home");
    expect(targetUsed).toBeGreaterThan(0);
    expect(targetUsed).toBeLessThanOrEqual(4);
    expect(foodUsed).toBeLessThanOrEqual(16);
    expect(homeUsed).toBeLessThanOrEqual(64);
    expect(targetUsed + foodUsed + homeUsed).toBeCloseTo(outcome.plan!.totalRam, 6);
  });

  it("finishes hack before weaken1 before grow before weaken2, measured from the analyzer timings", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, clock: createClock(0), scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setHacking(1_000);
    // Full money and minimum security: no prep step, just the HWGW batch.
    fake.mutate.setServer("n00dles", { money: 1_750_000, security: 1 });
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    const outcome = launchHwgwBatch(
      fake.ns,
      makeConfig(),
      { target: "n00dles", phase: "money", reason: "finish order" },
      observation,
    );
    expect(outcome.launched).toBe(1);

    const procs = fake.inspect().procs;
    const durationOf = (filename: string): number => {
      switch (filename) {
        case HACK_WORKER:
          return fake.ns.getHackTime("n00dles");
        case GROW_WORKER:
          return fake.ns.getGrowTime("n00dles");
        case WEAKEN_WORKER:
          return fake.ns.getWeakenTime("n00dles");
        default:
          throw new Error(`unexpected worker ${filename}`);
      }
    };
    const plan = outcome.plan!;
    const legFinish = (filename: string, delay: number): number => {
      const legProcs = procs.filter(
        (proc) => proc.filename === filename && proc.args[1] === delay,
      );
      expect(legProcs.length).toBeGreaterThan(0);
      const finishes = new Set(
        legProcs.map((proc) => (proc.args[1] as number) + durationOf(proc.filename)),
      );
      expect(finishes.size).toBe(1);
      return delay + durationOf(filename);
    };
    const hackFinish = legFinish(HACK_WORKER, plan.delays.hack);
    const weaken1Finish = legFinish(WEAKEN_WORKER, plan.delays.weaken1);
    const growFinish = legFinish(GROW_WORKER, plan.delays.grow);
    const weaken2Finish = legFinish(WEAKEN_WORKER, plan.delays.weaken2);
    const margin = makeConfig().batching.safetyMarginMs;
    expect(hackFinish).toBeLessThan(weaken1Finish);
    expect(weaken1Finish).toBeLessThan(growFinish);
    expect(growFinish).toBeLessThan(weaken2Finish);
    expect(weaken1Finish - hackFinish).toBeCloseTo(margin, 6);
    expect(growFinish - weaken1Finish).toBeCloseTo(margin, 6);
    expect(weaken2Finish - growFinish).toBeCloseTo(margin, 6);
  });

  it("finishes the grow-prep grow before its weaken by the safety margin", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, clock: createClock(0), scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    // An empty target forces the production grow preparation.
    fake.mutate.setServer("n00dles", { money: 0, security: 1 });
    const observation = observe(fake.ns, { now: 0, tick: 0 });
    const config = makeConfig({ targeting: { minMoneyRatio: 0.5, maxSecurityRatio: 0.7 } });

    const outcome = launchHwgwBatch(
      fake.ns,
      config,
      { target: "n00dles", phase: "money", reason: "grow prep" },
      observation,
    );

    expect(outcome.launched).toBe(1);
    const procs = fake.inspect().procs;
    expect(procs.map((proc) => proc.filename)).toEqual([GROW_WORKER, WEAKEN_WORKER]);
    const growDelay = procs[0]!.args[1] as number;
    const weakenDelay = procs[1]!.args[1] as number;
    expect(weakenDelay).toBe(0);

    const growFinish = growDelay + fake.ns.getGrowTime("n00dles");
    const weakenFinish = weakenDelay + fake.ns.getWeakenTime("n00dles");
    const margin = config.batching.safetyMarginMs;
    // The grow must land before the weaken, which cleans the grow's security.
    expect(growFinish).toBeLessThan(weakenFinish);
    expect(weakenFinish - growFinish).toBeCloseTo(margin, 6);
  });

  it("completes one HWGW batch and restores money and security", async () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const clock = createClock(0);
    let fake!: FakeNsHandle;
    fake = createFakeNs({
      fixture,
      clock,
      scriptRam: { ...WORKER_RAM },
      onExec: (proc) => runnerFor(fake)(proc),
    });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000, security: 1 });
    const target = targetOf(observe(fake.ns, { now: clock.now(), tick: 0 }), "n00dles");
    const config = makeConfig();
    const outcome = launchHwgwBatch(
      fake.ns,
      config,
      { target: "n00dles", phase: "money", reason: "completed batch" },
      observe(fake.ns, { now: clock.now(), tick: 0 }),
    );
    expect(outcome.launched).toBe(1);
    const plan = outcome.plan!;
    const longest = Math.max(plan.durations.hack, plan.durations.grow, plan.durations.weaken);
    await clock.advance(longest + config.batching.safetyMarginMs * 3 + 1);

    const server = fake.ns.getServer("n00dles");
    // Stated tolerances: money within 0.01% of max (it is clamped to max) and
    // security within 1e-6 of the minimum (weaken clamps at the floor).
    expect(server.moneyAvailable / target.moneyMax).toBeGreaterThanOrEqual(0.9999);
    expect(server.moneyAvailable).toBeLessThanOrEqual(target.moneyMax);
    expect(Math.abs(server.hackDifficulty - target.minDifficulty)).toBeLessThanOrEqual(1e-6);
    expect(fake.inspect().procs).toEqual([]);
  });

  it("drops money when the hack lands and only restores it after grow", async () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const clock = createClock(0);
    let fake!: FakeNsHandle;
    fake = createFakeNs({
      fixture,
      clock,
      scriptRam: { ...WORKER_RAM },
      onExec: (proc) => runnerFor(fake)(proc),
    });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000, security: 1 });
    const config = makeConfig();
    const outcome = launchHwgwBatch(
      fake.ns,
      config,
      { target: "n00dles", phase: "money", reason: "mid-flight" },
      observe(fake.ns, { now: clock.now(), tick: 0 }),
    );
    expect(outcome.launched).toBe(1);
    const plan = outcome.plan!;
    const longest = Math.max(plan.durations.hack, plan.durations.grow, plan.durations.weaken);

    // Hack finishes first; grow is still one safety margin away and weaken2 is
    // two margins away. Money must be visibly below max here: a no-op hack
    // would leave it at max and cannot pass this assertion.
    await clock.advance(longest + 1);
    const mid = fake.ns.getServer("n00dles");
    expect(mid.moneyAvailable).toBeLessThan(1_750_000);
    expect(mid.moneyAvailable).toBeGreaterThan(0);

    await clock.advance(config.batching.safetyMarginMs * 3 + 1);
    const restored = fake.ns.getServer("n00dles");
    expect(restored.moneyAvailable / 1_750_000).toBeGreaterThanOrEqual(0.9999);
    expect(restored.moneyAvailable).toBeLessThanOrEqual(1_750_000);
  });

  it("drives launch delays from the configured safetyMarginMs", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000 });
    const observation = observe(fake.ns, { now: 0, tick: 0 });
    const config = makeConfig({ batching: { safetyMarginMs: 1_234 } });

    const outcome = launchHwgwBatch(
      fake.ns,
      config,
      { target: "n00dles", phase: "money", reason: "margin" },
      observation,
    );

    expect(outcome.launched).toBe(1);
    const plan = outcome.plan!;
    const finish = {
      hack: plan.durations.hack + plan.delays.hack,
      weaken1: plan.durations.weaken + plan.delays.weaken1,
      grow: plan.durations.grow + plan.delays.grow,
      weaken2: plan.durations.weaken + plan.delays.weaken2,
    };
    expect(finish.weaken1 - finish.hack).toBeCloseTo(1_234, 6);
    expect(finish.grow - finish.weaken1).toBeCloseTo(1_234, 6);
    expect(finish.weaken2 - finish.grow).toBeCloseTo(1_234, 6);
    const procs = fake.inspect().procs;
    expect([...new Set(procs.map((proc) => proc.args[1]))]).toEqual([
      plan.delays.hack,
      plan.delays.weaken1,
      plan.delays.grow,
      plan.delays.weaken2,
    ]);
    expectSingleBatch(procs, plan);
    expect(fake.inspect().logs.join("\n")).toContain("safetyMarginMs=1234");
  });

  it("launches exactly one batch across two calls at the same clock", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000 });
    const config = makeConfig();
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
      observation,
    );

    expect(first.launched).toBe(1);
    expect(second.launched).toBe(0);
    expect((second.warnings ?? []).join(" ")).toMatch(/still running/i);
    expectSingleBatch(fake.inspect().procs, first.plan!);
  });

  it("does not launch when the rooted hosts cannot fit one batch", () => {
    const fixture = loadBn1Fixture("fresh");
    // Home 2 GB plus the 4 GB target is 6 GB, below the 7 GB smallest proto-batch.
    fixture.home.maxRam = 2;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    // Full and quiet, so neither the grow nor the weaken prep applies.
    fake.mutate.setServer("n00dles", { money: 1_750_000, security: 1 });
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    const outcome = launchHwgwBatch(
      fake.ns,
      makeConfig({ targeting: { minMoneyRatio: 0 } }),
      { target: "n00dles", phase: "money", reason: "test" },
      observation,
    );

    expect(outcome.launched).toBe(0);
    expect(fake.inspect().procs).toEqual([]);
    expect((outcome.warnings ?? []).join(" ")).toMatch(/HWGW|free RAM|fit/i);
  });

  it("parks a RAM-sufficient plan whose best ratio error exceeds tolerance", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 64;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    // An awkward money state makes every exact-thread plan carry a small but
    // non-zero ratio error, so a near-zero tolerance must park without launching.
    fake.mutate.setServer("n00dles", { money: 1_234_567 });
    const observation = observe(fake.ns, { now: 0, tick: 0 });

    // Prove RAM is not the blocker: the same plan fits comfortably at 64 GB.
    const roomy = planHwgwBatch({
      target: targetOf(observation, "n00dles"),
      freeRam: 64,
      workerRam: { hack: 1.75, grow: 1.75, weaken: 1.75 },
      safetyMarginMs: 5_000,
      ratioTolerance: 1,
      stealLimit: DEFAULTS.batching.stealLimit,
      analyzer: createBatchAnalyzer(fake.ns),
    });
    expect(roomy.fits).toBe(true);
    expect(roomy.totalRam).toBeLessThanOrEqual(64);

    const outcome = launchHwgwBatch(
      fake.ns,
      makeConfig({ batching: { ratioTolerance: 1e-12 } }),
      { target: "n00dles", phase: "money", reason: "over tolerance" },
      observation,
    );

    expect(outcome.launched).toBe(0);
    expect(fake.inspect().procs).toEqual([]);
    expect((outcome.warnings ?? []).join(" ")).toMatch(/ratioTolerance/);
  });

  it("stops launching when maxBatches are already in flight", () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 128;
    const fake = createFakeNs({ fixture, scriptRam: { ...WORKER_RAM } });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000 });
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
    expectSingleBatch(fake.inspect().procs, first.plan!);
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
