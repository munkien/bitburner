import type { Config } from "../config/types.ts";
import { runOrchestrator, type BatchLauncher } from "../orchestrator/index.ts";
import {
  isBitnodeComplete,
  isLedger,
  LEDGER_PATH,
  LEDGER_CORRUPT_PATH,
} from "../orchestrator/ledger.ts";
import { effectiveReserve } from "../orchestrator/budget.ts";
import { launchHwgwBatch } from "../economy/batch.ts";
import {
  GROW_WORKER,
  HACK_WORKER,
  WEAKEN_WORKER,
  WORKER_SCRIPTS,
} from "../economy/workers/index.ts";
import { main as growWorker } from "../economy/workers/grow.ts";
import { main as hackWorker } from "../economy/workers/hack.ts";
import { main as weakenWorker } from "../economy/workers/weaken.ts";
import { runHacknetCycle } from "../hacknet/run.ts";
import { saveHacknetStatus } from "../hacknet/state.ts";
import { mergeModuleStatus } from "../module-status.ts";
import { readMainSignal } from "../orchestrator/signal.ts";
import { runStocksCycle } from "../stocks/run.ts";
import { loadStocksFile, saveStocksFile } from "../stocks/state.ts";
import type { StocksLedger } from "../stocks/types.ts";
import {
  createFakeNs,
  type CallRecord,
  type FakeNsHandle,
  type FakeProcess,
} from "../testing/fakeNs.ts";
import { loadBn1Fixture, type Bn1Fixture } from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import type { Ledger, OrchestratorEvent, Status } from "../orchestrator/types.ts";
import type { WatchdogSnapshot } from "../orchestrator/watchdog.ts";

/**
 * Headless driver for one BN1 run. Wires the real orchestrator, the production
 * HWGW launcher and the real worker scripts to the fake NS, so the acceptance
 * tests exercise exactly the code the game runs.
 *
 * Nothing here is a shortcut for the game: the fake NS implements the same
 * NsPort surface and throws on anything it does not model.
 */
/**
 * The fake game a simulation ran on. Passing `session` to a later run resumes
 * on the same world — server money/security, the player, faction state and the
 * home file system (including `/data/ledger.json`) all survive — instead of
 * starting from a fresh fixture with an injected ledger. `calls` keeps
 * accumulating across sessions, so call counts (not unique names) can prove a
 * restart did not replay a purchase or an install.
 */
export interface SimulationSession {
  readonly fake: FakeNsHandle;
}

export interface SimulationOptions {
  /** Resume on a previous run's fake world. Fixture seed options are ignored. */
  readonly session?: SimulationSession;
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
  /** Seed a corrupt `/data/ledger.json` before the run starts. */
  readonly corruptLedger?: boolean;
}

export interface PurchaseRecord {
  readonly what: string;
  readonly cost: number;
  readonly balanceAfter: number;
}

export interface BatchStats {
  readonly batchesLaunched: number;
  readonly overBudget: readonly { readonly target: string; readonly ram: number }[];
  /** Largest ratio error among full analyzer-sized plans (proto batches excluded). */
  readonly maxThreadRatioError: number;
  readonly fullBatches: number;
  readonly protoBatches: number;
}

/** Effects the run produced at the game boundary, not booleans the suite made up. */
export interface GameBoundary {
  readonly bitNodeFinished: boolean;
  readonly worldDaemonBackdoorInstalled: boolean;
}

export interface SimulationResult {
  readonly ledger: Ledger;
  /** The fake world this run used; pass it back to resume in place. */
  readonly session: SimulationSession;
  /** Every NS call observed on this world, cumulative across resumed sessions. */
  readonly calls: readonly CallRecord[];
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
  readonly ledgerCorruptBackup: boolean;
  readonly ticks: number;
  /** Decision/action trace emitted through `ns.print` during the run. */
  readonly logs: readonly string[];
  /** True when the last decision parked the phase with an explicit reason. */
  readonly parked: boolean;
  readonly parkedReason: string | null;
  readonly gameBoundary: GameBoundary;
  /** Number of `singularity.destroyW0r1dD43m0n` calls the run made. */
  readonly singularityDestroyCalls: number;
}

/**
 * Run one production worker script on the simulated game. The game gives a
 * script its thread count implicitly; the fake takes `threads` explicitly, so
 * the wrapper injects it while the worker's own `main(ns)`/`readWorkerArgs`
 * logic runs unchanged.
 */
function workerRunner(fake: FakeNsHandle): (proc: FakeProcess) => void {
  return (proc) => {
    const workerNs = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "args") {
          return [...proc.args];
        }
        if (prop === "hack" || prop === "grow" || prop === "weaken") {
          const action = target[prop] as (
            host: string,
            options?: { readonly threads?: number; readonly additionalMsec?: number },
          ) => Promise<number>;
          return (host: string, options?: { readonly additionalMsec?: number }) =>
            action(host, { ...options, threads: proc.threads });
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as NsPort;

    const entry =
      proc.filename === HACK_WORKER
        ? hackWorker
        : proc.filename === GROW_WORKER
          ? growWorker
          : proc.filename === WEAKEN_WORKER
            ? weakenWorker
            : undefined;
    if (entry === undefined) {
      throw new Error(`simulation: unknown worker script ${proc.filename}`);
    }
    const release = (): void => {
      fake.ns.kill(proc.pid);
    };
    void entry(workerNs).then(release, release);
  };
}

/** The production launcher, wrapped only to record the plan statistics. */
function recordingLauncher(
  fake: FakeNsHandle,
  config: Config,
  stats: {
    launched: number;
    overBudget: { target: string; ram: number }[];
    maxThreadRatioError: number;
    fullBatches: number;
    protoBatches: number;
  },
): BatchLauncher {
  return (request, context) => {
    const outcome = launchHwgwBatch(fake.ns, config, request, context.observation);
    stats.launched += outcome.launched;
    if (outcome.plan !== undefined) {
      if (outcome.plan.proto === true) {
        stats.protoBatches += 1;
      } else {
        stats.fullBatches += 1;
        stats.maxThreadRatioError = Math.max(
          stats.maxThreadRatioError,
          outcome.plan.threadRatioError,
        );
      }
      if (outcome.plan.totalRam > outcome.plan.freeRam) {
        stats.overBudget.push({ target: request.target, ram: outcome.plan.totalRam });
      }
    }
    return outcome;
  };
}

/** Build a fresh fake world with the production worker scripts seeded on home. */
function createSession(fixture: Bn1Fixture): SimulationSession {
  const scriptRam: Record<string, number> = {};
  for (const script of WORKER_SCRIPTS) {
    scriptRam[script] = N.workerRam;
  }
  const fake = createFakeNs({
    fixture,
    scriptRam,
    onExec: (proc) => workerRunner(fake)(proc),
  });
  for (const script of WORKER_SCRIPTS) {
    fake.fs.seed(script, `// ${script}`);
  }
  return { fake };
}

export async function runBn1Simulation(
  fixture: Bn1Fixture,
  options: SimulationOptions = {},
): Promise<SimulationResult> {
  const session = options.session ?? createSession(fixture);
  const fake = session.fake;
  if (options.session === undefined) {
    if (options.installedAugmentations !== undefined) {
      fake.mutate.setInstalled(options.installedAugmentations);
    }
    if (options.inviteDaedalus === true) {
      fake.mutate.setFaction("Daedalus", { invited: true });
    }
    if (options.daedalusRep !== undefined) {
      fake.mutate.setFaction("Daedalus", { rep: options.daedalusRep });
    }
    if (options.corruptLedger === true) {
      fake.fs.seed(LEDGER_PATH, "this is not a ledger");
    }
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
    fullBatches: 0,
    protoBatches: 0,
  };
  const launcher = recordingLauncher(fake, fixture.config, stats);
  const crashBudget = options.simulateCrashes ?? 0;
  let crashesLeft = crashBudget;

  const maxTicks = options.maxTicks ?? options.stopAfterTicks ?? 50_000;
  let stocksState: StocksLedger = loadStocksFile(fake.ns).state;
  let stocksLastActionAt: number | undefined;
  let stocksReason: string | undefined;
  let stocksStatus: Awaited<ReturnType<typeof runStocksCycle>>["status"];
  let stockCycle = 0;
  const run = await runOrchestrator({
    ns: fake.ns,
    config: fixture.config,
    ...(options.resumeFrom === undefined ? {} : { initialLedger: options.resumeFrom }),
    maxTicks,
    now: () => fake.clock.now(),
    tickDelayMs: N.simulationTickMs,
    sleep: async (ms) => {
      // Drive the dedicated stocks/Hacknet workers once per orchestrator tick,
      // at the same game time the old inline module act ran. The worker files
      // are written directly, never to /data/status.json.
      const now = fake.clock.now();
      if (fixture.config.stocks.enabled) {
        const cycle = runStocksCycle(fake.ns as unknown as NsPort, fixture.config, now, {
          state: stocksState,
          cycle: stockCycle,
          ...(stocksLastActionAt === undefined ? {} : { lastActionAt: stocksLastActionAt }),
          ...(stocksReason === undefined ? {} : { reason: stocksReason }),
          savingFor: readMainSignal(fake.ns).savingFor,
          bitnodeComplete: readMainSignal(fake.ns).bitnodeComplete,
          persist: (candidate) => saveStocksFile(fake.ns, candidate, stocksStatus) === null,
        });
        stocksState = cycle.state;
        stocksLastActionAt = cycle.actionAt ?? stocksLastActionAt;
        stocksReason = cycle.reason;
        stocksStatus = cycle.status;
        saveStocksFile(fake.ns, stocksState, cycle.status);
        stockCycle += 1;
      }
      if (fixture.config.hacknet.enabled) {
        const signal = readMainSignal(fake.ns);
        const cycle = runHacknetCycle(fake.ns as unknown as NsPort, fixture.config, now, {
          savingFor: signal.savingFor,
          secondsUntilNextEvaluation: ms / 1000,
          target: signal.economyTarget,
          bladeburnerActive: signal.bladeburnerActive,
        });
        saveHacknetStatus(fake.ns, cycle.status);
      }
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

  // Derive corruption from the persisted file, never from a constant. The
  // loader's own flag covers a ledger that was quarantined at start-up; the
  // re-read proves the file on disk now parses as a ledger.
  const persisted = fake.fs.read(LEDGER_PATH);
  let persistedCorrupt = false;
  try {
    persistedCorrupt = !isLedger(JSON.parse(persisted));
  } catch {
    persistedCorrupt = true;
  }

  const inspect = fake.inspect();
  const daemon = inspect.servers.find((server) => server.hostname === "w0r1d_d43m0n");
  const status = mergeModuleStatus(fake.ns, run.status).status;
  const finalDecision = run.finalDecision;
  return {
    ledger: run.ledger,
    session,
    calls: fake.calls.map((call) => ({ method: call.method, args: [...call.args] })),
    status,
    events: run.events,
    purchases,
    batchStats: {
      batchesLaunched: stats.launched,
      overBudget: stats.overBudget,
      maxThreadRatioError: stats.maxThreadRatioError,
      fullBatches: stats.fullBatches,
      protoBatches: stats.protoBatches,
    },
    homeRamPurchases: recorded.filter(
      (purchase) => purchase.method === "singularity.upgradeHomeRam",
    ).length,
    capViolations,
    watchdog: run.watchdog,
    config: fixture.config,
    finalPhase: status.phase,
    ledgerCorrupt: run.ledgerCorrupt || persistedCorrupt,
    ledgerCorruptBackup: fake.fs.exists(LEDGER_CORRUPT_PATH),
    ticks: run.ticks,
    logs: inspect.logs,
    parked: finalDecision?.parked ?? false,
    parkedReason: finalDecision?.parked === true ? finalDecision.reason : null,
    gameBoundary: {
      bitNodeFinished: inspect.bitNodeFinished,
      worldDaemonBackdoorInstalled: daemon?.backdoorInstalled ?? false,
    },
    singularityDestroyCalls: fake.calls.filter(
      (call) => call.method === "singularity.destroyW0r1dD43m0n",
    ).length,
  };
}

export { loadBn1Fixture };
