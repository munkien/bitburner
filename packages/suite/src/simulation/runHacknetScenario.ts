/**
 * Headless Hacknet scenario driver (A4, decomposition § Interface Contracts).
 *
 * `runHacknetScenario(options)` drives the *production* loop — `runOrchestrator`,
 * observe → decide → act → persist — over the fail-loud fake NS. The world is
 * the `sf4` BN1 fixture with its servers stripped, so the phase machine can
 * neither root nor buy capacity: every wallet change is attributable to the
 * Hacknet module (or a hash sale feeding it). Nothing here re-implements the
 * strategy; the runner only seeds the fake, advances game time between ticks,
 * and records what the real executor did.
 *
 * Time: one orchestrator tick per `main.ts` loop delay (1 s). Between ticks the
 * fake accrues hashes from its own v3.0.1 production formula. `hashTrace` holds
 * the hash count after every spend and at every tick end (after the act), as
 * the contract defines; accrual between ticks is reported in `hashesWasted`.
 *
 * `augmentationSaving` uses the real planner path: one fixture faction is made
 * a member with enough reputation for one of its augmentations priced above
 * the scenario's money, which the config makes the only priority. Its price is
 * out of reach, so the planner reports it unaffordable and `decide` sets
 * `savingFor` (spec § 4.2: judged against the price, not the global reserve). After N ticks the augmentation is installed in the fake, the
 * planner stops reporting it, and Hacknet resumes. No decision is overridden.
 */

import { applyPreset } from "bitburner4-config-schema";
import type { Config, HashSpendEntry, HashUpgradeName, PresetName } from "../config/types.ts";
import type { HacknetExecution } from "../hacknet/execute.ts";
import type { HacknetPort, HacknetUpgradeKind } from "../hacknet/types.ts";
import { createActionExecutor, type ActionExecutor } from "../orchestrator/act.ts";
import { STATUS_PATH } from "../orchestrator/ledger.ts";
import { runOrchestrator } from "../orchestrator/loop.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import { createFakeNs, type FakeNsHandle } from "../testing/fakeNs.ts";
import { loadBn1Fixture, type Bn1Fixture } from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";

const RUN_ID = "hacknet-scenario";

export interface HacknetScenarioOptions {
  mode: "nodes" | "servers";
  money: number;
  nodes: { level: number; ram: number; cores: number; cache?: number }[];
  ticks: number;
  /** Default balanced. */
  preset?: "conservative" | "balanced" | "aggressive";
  /** Servers mode. */
  hashes?: number;
  hashCapacity?: number;
  hashSpend?: {
    upgrade: string;
    target?: string;
    targetFrom?: "currentTarget";
    when?: "bladeburnerActive" | "bladeburnerInactive";
    maxLevel?: number;
  }[];
  /**
   * The fixture makes the planner report an unaffordable augmentation for the
   * first N ticks (real planner path, not a decision override).
   */
  augmentationSaving?: { ticks: number };
  /** The fake multiplies live costs of a kind after its first buy, forcing projection drift. */
  liveCostInflation?: number;
  /**
   * Extension beyond the interface contract: game time per tick. Defaults to the
   * `main.ts` loop delay (1 s); long simulations (24 h) pass a coarser step.
   */
  tickMs?: number;
  /**
   * Extension beyond the interface contract: overrides applied to the preset's
   * `hacknet` section (e.g. a larger `maxBuysPerCycle` so a cycle meets its cap).
   */
  hacknet?: Partial<Omit<Config["hacknet"], "hashSpend">>;
}

export interface HacknetScenarioResult {
  buys: {
    tick: number;
    kind: "node" | "level" | "ram" | "core" | "cache";
    node: number;
    cost: number;
    paybackHours: number;
  }[];
  /** Last cycle's stop reason line. */
  stopReason: string;
  /** Money after every write call and at every tick end. */
  moneyTrace: number[];
  /** Hashes at every tick end and after every spend. */
  hashTrace: number[];
  overflowSpends: { tick: number; count: number }[];
  listSpends: { tick: number; upgrade: string; target?: string }[];
  /** Overflow + list, in call order. */
  hashSpends: { tick: number; upgrade: string; target?: string }[];
  /** Calls to any hash API on the fake. */
  hashCalls: number;
  /** Hacknet buy/upgrade calls on the fake. */
  writeCalls: number;
  /** Print channel only. */
  printLogs: string[];
  /** Parsed `/data/status.json`. */
  status: { hacknet?: { count: number; mode: string } } | undefined;
  /** Extension: hashes lost to the capacity cap while accruing between ticks. */
  hashesWasted: number;
}

const WRITE_METHODS: ReadonlySet<string> = new Set([
  "purchaseNode",
  "upgradeLevel",
  "upgradeRam",
  "upgradeCore",
  "upgradeCache",
]);

function scenarioConfig(fixture: Bn1Fixture, options: HacknetScenarioOptions): Config {
  const preset: PresetName = options.preset ?? "balanced";
  const base = applyPreset(fixture.config, preset) as Config;
  const hashSpend: readonly HashSpendEntry[] =
    options.hashSpend === undefined
      ? base.hacknet.hashSpend
      : options.hashSpend.map((entry) => ({
          upgrade: entry.upgrade as HashUpgradeName,
          ...(entry.target === undefined ? {} : { target: entry.target }),
          ...(entry.targetFrom === undefined ? {} : { targetFrom: entry.targetFrom }),
          ...(entry.when === undefined ? {} : { when: entry.when }),
          ...(entry.maxLevel === undefined ? {} : { maxLevel: entry.maxLevel }),
        }));
  return { ...base, hacknet: { ...base.hacknet, ...options.hacknet, hashSpend } };
}

/** The fixture faction/augmentation the planner will report as unaffordable. */
function savingTarget(
  fixture: Bn1Fixture,
  money: number,
): { faction: string; name: string; repReq: number } {
  for (const augmentation of fixture.augmentations) {
    if (augmentation.prereqs.length > 0 || augmentation.price <= money) {
      continue;
    }
    const seller = fixture.factions.find((faction) =>
      faction.augmentations.includes(augmentation.name),
    );
    if (seller !== undefined && seller.name !== "Daedalus") {
      return { faction: seller.name, name: augmentation.name, repReq: augmentation.repReq };
    }
  }
  throw new Error("runHacknetScenario: the BN1 fixture offers no augmentation to save for");
}

/** An isolated BN1 world: sf4 profile, no servers, the scenario's money. */
function createWorld(options: HacknetScenarioOptions): {
  fake: FakeNsHandle;
  fixture: Bn1Fixture;
} {
  const base = loadBn1Fixture("sf4");
  const fixture: Bn1Fixture = {
    ...base,
    servers: [],
    home: { ...base.home, neighbors: [] },
    player: { ...base.player, money: options.money },
  };
  const fake = createFakeNs({ fixture, scriptRam: {} });
  fake.mutate.setHacknetMode(options.mode);
  fake.mutate.setHacknetNodes(options.nodes);
  if (options.mode === "servers") {
    if (options.hashCapacity !== undefined) {
      fake.mutate.setHashCapacity(options.hashCapacity);
    }
    fake.mutate.setHashes(options.hashes ?? N.zero);
  }
  if (options.liveCostInflation !== undefined) {
    fake.mutate.setLiveCostInflation(options.liveCostInflation);
  }
  return { fake, fixture };
}

export async function runHacknetScenario(
  options: HacknetScenarioOptions,
): Promise<HacknetScenarioResult> {
  const { fake, fixture } = createWorld(options);
  let config = scenarioConfig(fixture, options);

  const saving = options.augmentationSaving;
  const target = saving === undefined ? undefined : savingTarget(fixture, options.money);
  if (target !== undefined) {
    fake.mutate.setFaction(target.faction, { invited: true, member: true, rep: target.repReq });
    config = { ...config, augmentations: { ...config.augmentations, priority: [target.name] } };
  }

  let tick = N.zero;
  const buys: HacknetScenarioResult["buys"] = [];
  const moneyTrace: number[] = [];
  const hashTrace: number[] = [];
  const overflowSpends: HacknetScenarioResult["overflowSpends"] = [];
  const listSpends: HacknetScenarioResult["listSpends"] = [];
  const hashSpends: HacknetScenarioResult["hashSpends"] = [];
  const printLogs: string[] = [];
  let stopReason = "";
  let hashesWasted = N.zero;

  // Instrument the namespace: money after every write, hashes after every spend.
  const rawHacknet = fake.ns.hacknet as unknown as HacknetPort;
  const hacknet = new Proxy(rawHacknet, {
    get(target, prop, receiver) {
      const member: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop !== "string" || typeof member !== "function") {
        return member;
      }
      return (...args: unknown[]): unknown => {
        const value: unknown = Reflect.apply(member as (...a: unknown[]) => unknown, target, args);
        if (WRITE_METHODS.has(prop)) {
          moneyTrace.push(fake.peek.money());
        } else if (prop === "spendHashes") {
          hashTrace.push(fake.peek.hashes());
        }
        return value;
      };
    },
  });
  const ns = new Proxy(fake.ns as unknown as NsPort, {
    get(target, prop, receiver) {
      if (prop === "hacknet") {
        return hacknet;
      }
      if (prop === "print") {
        return (...args: unknown[]): void => {
          printLogs.push(args.map(String).join(" "));
          target.print(...args);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const record = (execution: HacknetExecution | undefined): void => {
    if (execution === undefined) {
      return;
    }
    stopReason = execution.stopReason;
    for (const buy of execution.bought) {
      buys.push({
        tick,
        kind: buy.kind satisfies HacknetUpgradeKind,
        node: buy.node,
        cost: buy.cost,
        paybackHours: buy.paybackHours,
      });
    }
    for (const spend of execution.hashSpends) {
      const named = {
        tick,
        upgrade: spend.upgrade,
        ...(spend.target === undefined ? {} : { target: spend.target }),
      };
      hashSpends.push(named);
      if (spend.source === "overflow") {
        overflowSpends.push({ tick, count: spend.count });
      } else {
        listSpends.push(named);
      }
    }
  };

  const production = createActionExecutor(ns, { config });
  const executor: ActionExecutor = {
    async execute(decision, context) {
      const result = await production.execute(decision, context);
      record(result.hacknet);
      moneyTrace.push(fake.peek.money());
      hashTrace.push(fake.peek.hashes());
      return result;
    },
  };

  const tickMs = options.tickMs ?? N.hacknetScenarioTickMs;
  await runOrchestrator({
    ns,
    config,
    runId: RUN_ID,
    now: () => fake.clock.now(),
    maxTicks: options.ticks,
    tickDelayMs: tickMs,
    executor,
    // The loop's sleep is game time passing: accrue hashes, end the saving window.
    sleep: async (ms: number) => {
      tick += N.one;
      await fake.clock.advance(ms);
      hashesWasted += fake.mutate.generateHashes(ms / N.msPerSecond);
      if (target !== undefined && saving !== undefined && tick === saving.ticks) {
        fake.mutate.setInstalled([target.name]);
      }
    },
  });

  const status = fake.fs.exists(STATUS_PATH)
    ? (JSON.parse(fake.fs.read(STATUS_PATH)) as HacknetScenarioResult["status"])
    : undefined;
  return {
    buys,
    stopReason,
    moneyTrace,
    hashTrace,
    overflowSpends,
    listSpends,
    hashSpends,
    hashCalls: fake.counters.hashCalls,
    writeCalls: fake.counters.writeCalls,
    printLogs,
    status,
    hashesWasted,
  };
}
