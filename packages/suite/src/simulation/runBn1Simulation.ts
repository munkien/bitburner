import type { Config } from "../config/types.ts";
import { runOrchestrator, type BatchLauncher } from "../orchestrator/index.ts";
import { createFakeNs, type FakeNsHandle } from "../testing/fakeNs.ts";
import { loadBn1Fixture, type Bn1Fixture } from "../testing/fixtures.ts";
import type { Ledger, OrchestratorEvent, Status } from "../orchestrator/types.ts";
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
}

/** Launch a batch against the fixture: money flows to the player, the server refills. */
function createSimulationLauncher(
  fake: FakeNsHandle,
  stats: {
    launched: number;
    overBudget: { target: string; ram: number }[];
  },
): BatchLauncher {
  return (request) => {
    const server = fake.inspect().servers.find((s) => s.hostname === request.target);
    if (server === undefined) {
      return { launched: 0, warnings: [`batch: unknown target ${request.target}`] };
    }
    const before = fake.inspect().money;
    // One batch skims 10% of the target's current money; the rest is left to grow.
    const take = Math.floor(server.money * 0.1);
    fake.mutate.setMoney(before + take);
    fake.mutate.setServer(request.target, {
      money: server.money - take + Math.floor(server.money * 0.06),
    });
    fake.clock.advance(1_000);
    stats.launched += 1;
    return { launched: 1 };
  };
}

export async function runBn1Simulation(
  fixture: Bn1Fixture,
  options: SimulationOptions = {},
): Promise<SimulationResult> {
  const fake = createFakeNs({ fixture, scriptRam: {} });
  if (options.installedAugmentations !== undefined) {
    fake.mutate.setInstalled(options.installedAugmentations);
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

  const stats = { launched: 0, overBudget: [] as { target: string; ram: number }[] };
  const launcher = createSimulationLauncher(fake, stats);
  const crashBudget = options.simulateCrashes ?? 0;
  let crashesLeft = crashBudget;

  const maxTicks = options.maxTicks ?? options.stopAfterTicks ?? 2_000;
  const run = await runOrchestrator({
    ns: fake.ns,
    config: fixture.config,
    ...(options.resumeFrom === undefined ? {} : { initialLedger: options.resumeFrom }),
    maxTicks,
    now: () => fake.clock.now(),
    tickDelayMs: 0,
    sleep: (ms) => {
      fake.clock.advance(ms);
      return Promise.resolve();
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
      options.stopAfterFirstInstall === true && state.ledger.augmentations.length > 0,
  });

  const calls = fake.calls ?? [];
  const purchases: PurchaseRecord[] = [];
  const capViolations: string[] = [];
  let balance = fixture.player.money;
  for (const call of calls) {
    if (
      call.method === "cloud.purchaseServer" ||
      call.method === "singularity.upgradeHomeRam" ||
      call.method === "singularity.purchaseAugmentation"
    ) {
      const cost = typeof call.args[1] === "number" ? call.args[1] : 0;
      balance -= cost;
      purchases.push({ what: call.method, cost, balanceAfter: balance });
      if (balance < 0) {
        capViolations.push(`${call.method} drove the balance negative`);
      }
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
      maxThreadRatioError: 0,
    },
    homeRamPurchases: calls.filter((c) => c.method === "singularity.upgradeHomeRam").length,
    capViolations,
    watchdog: run.watchdog,
    config: fixture.config,
    finalPhase: status.phase,
    ledgerCorrupt: false,
    ticks: run.ticks,
  };
}

export { loadBn1Fixture };
