import type { Config } from "../config/types.ts";
import { runOrchestrator, type BatchLauncher } from "../orchestrator/index.ts";
import type { DestroyWorldDaemon } from "../orchestrator/act.ts";
import { isBitnodeComplete } from "../orchestrator/ledger.ts";
import { effectiveReserve } from "../orchestrator/budget.ts";
import { createBatchAnalyzer, planHwgwBatch } from "../economy/batch.ts";
import { createFakeNs, type FakeNsHandle } from "../testing/fakeNs.ts";
import { loadBn1Fixture, type Bn1Fixture } from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";
import { destroyWorldDaemon } from "../completion/worldDaemon.ts";
import type {
  Ledger,
  OrchestratorEvent,
  ServerObservation,
  Status,
} from "../orchestrator/types.ts";
import type { WatchdogSnapshot } from "../orchestrator/watchdog.ts";

/**
 * Headless driver for one BN1 run. Wires the real orchestrator to the fake NS so
 * the acceptance tests exercise the same decision/action path the game will.
 *
 * Nothing here is a shortcut for the game: the fake NS implements the same NsPort
 * surface and throws on anything it does not model.
 */
export interface SimulationOptions {
  readonly stopAfterTicks?: number;
  readonly stopAfterFirstInstall?: boolean;
  readonly resumeFrom?: Ledger;
  readonly simulateCrashes?: number;
  readonly forceUnmockedCall?: string;
  readonly maxTicks?: number;
  /** Seed augmentations the game already reports as installed (gate fixtures). */
  readonly installedAugmentations?: readonly string[];
  /** Seed Daedalus as invited so the unmet-precondition parking path can be tested. */
  readonly inviteDaedalus?: boolean;
  /** Seed Daedalus reputation (a run that has ground the Red Pill rep). */
  readonly daedalusRep?: number;
}

export interface PurchaseRecord {
  readonly what: string;
  readonly cost: number;
  readonly balanceAfter: number;
}

export interface BatchStats {
  readonly batchesLaunched: number;
  readonly overBudget: readonly { readonly target: string; readonly ram: number }[];
  readonly maxThreadRatioError: number;
}

export interface SimulationResult {
  readonly ledger: Ledger;
  readonly status: Status;
  readonly events: readonly OrchestratorEvent[];
  readonly purchases: readonly PurchaseRecord[];
  readonly batchStats: BatchStats;
  readonly homeRamPurchases: number;
  readonly capViolations: readonly string[];
  readonly watchdog: WatchdogSnapshot;
  readonly config: Config;
  readonly finalPhase: string;
  readonly ledgerCorrupt: boolean;
  readonly ticks: number;
  /** Decision/action trace emitted through `ns.print` during the run. */
  readonly logs: readonly string[];
}

/**
 * Total RAM the suite can run workers on: every rooted server plus home. The
 * mock keeps no live process table between ticks, so the free amount is the
 * host's maximum; that is the same value `getServer().ramUsed === 0` reports.
 */
function rootedRam(fake: FakeNsHandle): number {
  return fake
    .inspect()
    .servers.filter((server) => server.hasAdminRights && server.maxRam > 0)
    .reduce((sum, server) => sum + server.maxRam, 0);
}

/**
 * Launch one simulated HWGW batch. The mock applies the documented hack, grow
 * and weaken effects (including hacking experience) and the clock advances by
 * the weaken duration, so faction work and pending timers progress too.
 */
function createSimulationLauncher(
  fake: FakeNsHandle,
  config: Config,
  stats: {
    launched: number;
    overBudget: { target: string; ram: number }[];
    maxThreadRatioError: number;
  },
): BatchLauncher {
  return async (request) => {
    // Switching from faction work to batching is a task change: the game stops
    // the work timer when the player runs scripts instead of working. Without
    // this the clock advance below would replay thousands of work ticks.
    fake.mutate.stopWork();
    const server = fake.inspect().servers.find((s) => s.hostname === request.target);
    if (server === undefined) {
      return { launched: 0, warnings: [`batch: unknown target ${request.target}`] };
    }
    const live = fake.ns.getServer(request.target);
    if (!live.hasAdminRights) {
      return { launched: 0, warnings: [`batch: ${request.target} is not rooted`] };
    }
    if (fake.inspect().hacking < live.requiredHackingSkill) {
      return {
        launched: 0,
        warnings: [`batch: hacking level ${fake.inspect().hacking} is below ${request.target}`],
      };
    }
    const freeRam = rootedRam(fake);
    const workerRam = { hack: N.workerRam, grow: N.workerRam, weaken: N.workerRam };
    const target = live as ServerObservation;
    // A target that is still noisy is cleaned before it is batched. Without
    // this pass the weaken leg of an HWGW batch only offsets the security the
    // batch itself adds, so a server that started above minimum security keeps
    // its penalty forever and the economy never reaches full hack/grow rates.
    const excess =
      live.minDifficulty > N.zero
        ? (live.hackDifficulty - live.minDifficulty) / live.minDifficulty
        : N.zero;
    if (excess > config.targeting.maxSecurityRatio) {
      const capacity = Math.floor(freeRam / N.workerRam);
      if (capacity < N.one) {
        return { launched: 0, warnings: [`batch: no RAM to weaken ${request.target}`] };
      }
      const outcome = fake.mutate.runWeakenPrep(request.target, capacity);
      await fake.clock.advance(outcome.durationMs);
      fake.ns.print(
        `[sim] weakenPrep ${request.target} threads=${capacity} reduced=${outcome.reduced.toFixed(3)} security=${fake.ns.getServer(request.target).hackDifficulty.toFixed(3)}/${live.minDifficulty}`,
      );
      stats.launched += 1;
      return { launched: 1 };
    }
    const plan = planHwgwBatch({
      target,
      freeRam,
      workerRam,
      safetyMarginMs: config.batching.safetyMarginMs,
      analyzer: createBatchAnalyzer(fake.ns),
      stealLimit: config.batching.stealLimit,
      ratioTolerance: config.batching.ratioTolerance,
    });
    // A full HWGW batch may be larger than the early-game RAM. The game lets a
    // player run fewer hack threads and more grow threads instead; that is the
    // same proto-batcher the controller would launch, only sized to fit.
    const breakdown = plan.fits
      ? { hack: plan.threads.hack, grow: plan.threads.grow, weaken: plan.threads.weaken1 }
      : fallbackBreakdown(freeRam);
    if (breakdown === undefined) {
      return { launched: 0, warnings: [`batch: ${request.target} does not fit ${freeRam} GB`] };
    }
    const totalThreads = breakdown.hack + breakdown.grow + breakdown.weaken * N.two;
    // When the analyzer-sized plan fits, its recorded RAM is exact (weaken1 and
    // weaken2 may differ). The fallback uses one weaken count for both legs.
    const ram = plan.fits ? plan.totalRam : totalThreads * N.workerRam;
    const outcome = fake.mutate.runBatch(request.target, breakdown);
    await fake.clock.advance(outcome.durationMs);
    fake.ns.print(
      `[sim] batch ${request.target} hack=${breakdown.hack} grow=${breakdown.grow} weaken=${breakdown.weaken} stolen=${Math.round(outcome.stolen)} serverMoney=${Math.round(fake.ns.getServer(request.target).moneyAvailable)} fitted=${plan.fits}`,
    );
    stats.launched += 1;
    if (plan.fits) {
      stats.maxThreadRatioError = Math.max(stats.maxThreadRatioError, plan.threadRatioError);
    }
    // The launcher never plans more threads than the rooted RAM can hold.
    if (ram > freeRam) {
      stats.overBudget.push({ target: request.target, ram });
    }
    return { launched: 1 };
  };
}

/**
 * Smallest useful batch that always fits: one hack thread, enough weaken
 * threads to cancel the security the grow threads add, and the remaining
 * capacity in grow. A fixed two-thread weaken would let security ratchet up
 * every batch until hacking the target is worthless.
 */
function fallbackBreakdown(
  freeRam: number,
): { hack: number; grow: number; weaken: number } | undefined {
  const capacity = Math.floor(freeRam / N.workerRam);
  // Solve weaken >= ceil(grow * growSecurity / weakenPerThread) with
  // grow = capacity - 1 - 2 * weaken. A few fixed-point iterations converge;
  // the values only ever grow, so the last iteration is conservative.
  let weaken = N.two;
  for (let iteration = N.zero; iteration < N.fallbackWeakenIterations; iteration += N.one) {
    const grow = capacity - N.one - N.two * weaken;
    if (grow < N.one) {
      return undefined;
    }
    const growWeaken = Math.ceil((grow * N.growSecurityPerThread) / N.weakenPerThread);
    const hackWeaken = Math.ceil(N.hackSecurityPerThread / N.weakenPerThread);
    weaken = Math.max(weaken, growWeaken, hackWeaken);
  }
  const grow = capacity - N.one - N.two * weaken;
  if (grow < N.one) {
    return undefined;
  }
  return { hack: N.one, grow, weaken };
}

export async function runBn1Simulation(
  fixture: Bn1Fixture,
  options: SimulationOptions = {},
): Promise<SimulationResult> {
  const fake = createFakeNs({ fixture, scriptRam: {} });
  if (options.installedAugmentations !== undefined) {
    fake.mutate.setInstalled(options.installedAugmentations);
  }
  if (options.inviteDaedalus === true) {
    fake.mutate.setFaction("Daedalus", { invited: true });
  }
  if (options.daedalusRep !== undefined) {
    fake.mutate.setFaction("Daedalus", { rep: options.daedalusRep });
  }

  if (options.forceUnmockedCall !== undefined) {
    // Resolving a dotted path on the proxy throws UnmockedNsCall for unknown members.
    const path = options.forceUnmockedCall.split(".");
    let cursor: unknown = fake.ns;
    for (const part of path) {
      cursor = (cursor as Record<string, unknown>)[part];
    }
    if (typeof cursor === "function") {
      cursor();
    }
  }

  const stats = {
    launched: 0,
    overBudget: [] as { target: string; ram: number }[],
    maxThreadRatioError: 0,
  };
  const launcher = createSimulationLauncher(fake, fixture.config, stats);
  const crashBudget = options.simulateCrashes ?? 0;
  let crashesLeft = crashBudget;

  /**
   * The completion module's final hack awaits `ns.hack`, which in the mock
   * schedules a timer on the deterministic clock. The tick loop is the only
   * clock driver, so the simulation advances time by the target's hack
   * duration while the real `destroyWorldDaemon` logic (floor check, rooted
   * path check, print, hack) runs unchanged.
   */
  const simulatedDestroy: DestroyWorldDaemon = async (target, context) => {
    const pending = destroyWorldDaemon(target, context);
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await Promise.resolve();
    if (!settled) {
      await fake.clock.advance(fake.ns.getHackTime(target) + N.one);
    }
    return pending;
  };

  const maxTicks = options.maxTicks ?? options.stopAfterTicks ?? 50_000;
  const run = await runOrchestrator({
    ns: fake.ns,
    config: fixture.config,
    ...(options.resumeFrom === undefined ? {} : { initialLedger: options.resumeFrom }),
    maxTicks,
    now: () => fake.clock.now(),
    tickDelayMs: N.simulationTickMs,
    sleep: async (ms) => {
      await fake.clock.advance(ms);
    },
    batchLauncher: launcher,
    destroyWorldDaemon: simulatedDestroy,
    shouldCrash: () => {
      if (crashesLeft > 0) {
        crashesLeft -= 1;
        return true;
      }
      return false;
    },
    stopWhen: (state) =>
      isBitnodeComplete(state.ledger) ||
      (options.stopAfterFirstInstall === true &&
        state.ledger.augmentations.some((augmentation) => augmentation.installedAt !== null)),
  });

  const recorded = fake.inspect().purchases;
  const reserve = effectiveReserve(fixture.config);
  const purchases: PurchaseRecord[] = recorded.map((purchase) => ({
    what: purchase.what,
    cost: purchase.cost,
    balanceAfter: purchase.balanceAfter,
  }));
  const capViolations: string[] = [];
  for (const purchase of purchases) {
    if (purchase.balanceAfter < reserve) {
      capViolations.push(
        `${purchase.what} left ${purchase.balanceAfter}, below reserve ${reserve}`,
      );
    }
  }

  const status = run.status;
  return {
    ledger: run.ledger,
    status,
    events: run.events,
    purchases,
    batchStats: {
      batchesLaunched: stats.launched,
      overBudget: stats.overBudget,
      maxThreadRatioError: stats.maxThreadRatioError,
    },
    homeRamPurchases: recorded.filter(
      (purchase) => purchase.method === "singularity.upgradeHomeRam",
    ).length,
    capViolations,
    watchdog: run.watchdog,
    config: fixture.config,
    finalPhase: status.phase,
    ledgerCorrupt: false,
    ticks: run.ticks,
    logs: fake.inspect().logs,
  };
}

export { loadBn1Fixture };
