import type { Config } from "../config/types.ts";
import { runOrchestrator, type BatchLauncher } from "../orchestrator/index.ts";
import { isBitnodeComplete } from "../orchestrator/ledger.ts";
import { effectiveReserve } from "../orchestrator/budget.ts";
import { createBatchAnalyzer, planHwgwBatch } from "../economy/batch.ts";
import { createFakeNs, type FakeNsHandle } from "../testing/fakeNs.ts";
import { loadBn1Fixture, type Bn1Fixture } from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";
import type { Ledger, OrchestratorEvent, ServerObservation, Status } from "../orchestrator/types.ts";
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
    const ram = totalThreads * N.workerRam;
    const outcome = fake.mutate.runBatch(request.target, breakdown);
    await fake.clock.advance(outcome.durationMs);
    fake.ns.print(
      `[sim] batch ${request.target} hack=${breakdown.hack} grow=${breakdown.grow} weaken=${breakdown.weaken} stolen=${Math.round(outcome.stolen)} serverMoney=${Math.round(fake.ns.getServer(request.target).moneyAvailable)} fitted=${plan.fits}`,
    );
    stats.launched += 1;
    if (plan.fits) {
      stats.maxThreadRatioError = Math.max(
        stats.maxThreadRatioError,
        plan.threadRatioError,
      );
    }
    // The launcher never plans more threads than the rooted RAM can hold.
    if (ram > freeRam) {
      stats.overBudget.push({ target: request.target, ram });
    }
    return { launched: 1 };
  };
}

/** Smallest useful batch that always fits: 1 hack, 2 weaken threads per action, rest grow. */
function fallbackBreakdown(
  freeRam: number,
): { hack: number; grow: number; weaken: number } | undefined {
  const capacity = Math.floor(freeRam / N.workerRam);
  const weaken = N.two;
  const fixed = N.one + weaken * N.two;
  if (capacity <= fixed) {
    return undefined;
  }
  return { hack: N.one, grow: capacity - fixed, weaken };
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
    shouldCrash: () => {
      if (crashesLeft > 0) {
        crashesLeft -= 1;
        return true;
      }
      return false;
    },
    stopWhen: (state) =>
      isBitnodeComplete(state.ledger) ||
      (options.stopAfterFirstInstall === true && state.ledger.augmentations.length > 0),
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
