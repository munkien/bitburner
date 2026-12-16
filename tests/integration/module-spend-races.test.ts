/**
 * Issue #16 spend-race coverage: stocks, Hacknet and the orchestrator phase
 * purchase all share one live wallet.
 *
 * The workers re-read live money before every access purchase, trade and
 * Hacknet buy, and the orchestrator's phase purchase/donation re-reads live
 * money before its gate. No stale observation may breach the shared reserve
 * or a module cap.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { decideHacknet } from "../../packages/suite/src/hacknet/strategy.ts";
import { executeHacknet } from "../../packages/suite/src/hacknet/execute.ts";
import { observeHacknet } from "../../packages/suite/src/hacknet/observe.ts";
import type { HacknetPort } from "../../packages/suite/src/hacknet/types.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act.ts";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger.ts";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns.ts";
import { runStocksCycle } from "../../packages/suite/src/stocks/run.ts";
import { executeStocks } from "../../packages/suite/src/stocks/execute.ts";
import { decideStocks } from "../../packages/suite/src/stocks/strategy.ts";
import { observeStocks } from "../../packages/suite/src/stocks/observe.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";

const RESERVE = 1_000_000_000;
const START_BALANCE = 100_000_000_000;
const PURCHASE_PRICE = 250_000_000;
const HACKNET_RESERVE = 99_999_000_000;

function config(): Config {
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    augmentations: {
      ...base.augmentations,
      keepReserve: 0,
      priority: ["Neural-Retention Enhancement"],
    },
    spending: { ...base.spending, reserve: RESERVE },
    stocks: { ...base.stocks },
    hacknet: {
      ...base.hacknet,
      reserve: HACKNET_RESERVE,
      maxSpendShare: 0.25,
      maxBuysPerCycle: 1,
    },
  };
}

function raceFake(): FakeNsHandle {
  const base = loadBn1Fixture("sf4");
  const stock = loadStockFixture("rally-one");
  const fake = createFakeNs({
    fixture: {
      ...base,
      servers: [],
      factions: base.factions,
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money: START_BALANCE },
      stock: { ...stock, balance: START_BALANCE },
    },
    scriptRam: {},
  });
  fake.mutate.setFaction("NiteSec", { invited: true, member: true, rep: 1_000_000 });
  return fake;
}

function phasePurchaseContext(observedMoney: number) {
  const ledger = createLedger("race", 0);
  return {
    ledger,
    observation: {
      tick: 0,
      now: 1_000,
      player: { money: observedMoney, hackingLevel: 1, portOpeners: [] },
      home: { hostname: "home", maxRam: 4, usedRam: 0, cores: 1 },
      servers: [],
      factions: [
        {
          name: "NiteSec",
          rep: 1_000_000,
          favor: 0,
          augmentations: ["Neural-Retention Enhancement"],
          isMember: true,
        },
      ],
      augmentations: [
        {
          name: "Neural-Retention Enhancement",
          price: PURCHASE_PRICE,
          repRequirement: 0,
          prerequisites: [],
          factions: ["NiteSec"],
        },
      ],
      installedAugmentations: [],
      ownedAugmentations: [],
      singularityAvailable: true,
    },
    decision: {
      phase: "augments" as const,
      target: null,
      nextGoal: "buy",
      reason: "race phase purchase",
      actions: [
        {
          type: "purchaseAugmentation" as const,
          faction: "NiteSec",
          name: "Neural-Retention Enhancement",
          price: PURCHASE_PRICE,
          reason: "race phase purchase",
        },
      ],
      warnings: [],
      thresholds: {},
      parked: false,
    },
  };
}

describe("stock + hacknet + phase purchase spend races", () => {
  it("stale stock and hacknet decisions cannot spend after a concurrent phase purchase", async () => {
    const fake = raceFake();
    const cfg = config();
    const moneyAtObserve = fake.peek.money();

    // Both module workers decide against the same pre-purchase wallet.
    const stockObs = observeStocks(fake.ns, { now: 1_000 });
    const stockDecision = decideStocks(stockObs, cfg, { tuning: {} });
    expect(stockDecision.actions.some((action) => action.kind === "enterLong")).toBe(true);
    const hacknetObs = observeHacknet(fake.ns, cfg);
    const hacknetDecision = decideHacknet(hacknetObs, cfg, {
      money: moneyAtObserve,
      savingFor: null,
    });
    expect(hacknetDecision.actions.length).toBeGreaterThan(0);

    // The orchestrator phase purchase runs first; live-wallet gate allows it
    // because the post-purchase balance still clears the shared reserve.
    const context = phasePurchaseContext(moneyAtObserve);
    const phaseResult = await createActionExecutor(fake.ns, { config: cfg }).execute(
      context.decision,
      {
        observation: context.observation as never,
        ledger: context.ledger,
        now: 1_000,
      },
    );
    expect(phaseResult.results[0]).toMatchObject({ action: "purchaseAugmentation", ok: true });
    const afterPurchase = moneyAtObserve - PURCHASE_PRICE;
    expect(fake.peek.money()).toBe(afterPurchase);
    expect(afterPurchase).toBeGreaterThanOrEqual(RESERVE);

    // Hacknet re-checks live money against its own reserve and refuses to buy.
    const hacknetWritesBefore = fake.inspect().hacknet.writes.length;
    const hacknetExecution = executeHacknet(hacknetDecision, fake.ns, cfg);
    expect(hacknetExecution.bought).toHaveLength(0);
    expect(hacknetExecution.stopReason).toMatch(/^reserve: /);
    expect(fake.inspect().hacknet.writes.length).toBe(hacknetWritesBefore);
    expect(fake.peek.money()).toBe(afterPurchase);

    // The stale stock action set is re-gated against the live wallet and
    // refused rather than breaching the shared reserve or opening a trade.
    const stockExecution = executeStocks(
      stockDecision,
      fake.ns,
      cfg,
      { tuning: {} },
      { now: 1_000 },
    );
    const entry = stockExecution.executed.find((action) => action.action === "enterLong");
    expect(entry?.ok).toBe(false);
    expect(stockExecution.logs.some((line) => line.includes("refused: "))).toBe(true);
    expect(fake.stock.inspect().trades).toEqual([]);
    expect(fake.peek.money()).toBe(afterPurchase);
    expect(afterPurchase).toBeGreaterThanOrEqual(RESERVE);
  });

  it("orchestrator donation re-reads the live wallet and never breaches the reserve", async () => {
    const fake = raceFake();
    const base = config();
    const reserve = 10_000_000;
    const cfg: Config = {
      ...base,
      spending: { ...base.spending, reserve },
      augmentations: { ...base.augmentations, keepReserve: 0 },
    };
    // Observation says $100m, but a concurrent spend left only $5m live.
    fake.mutate.setMoney(5_000_000);
    const context = phasePurchaseContext(100_000_000);
    const donationDecision = {
      ...context.decision,
      phase: "rep" as const,
      actions: [
        {
          type: "donateToFaction" as const,
          faction: "NiteSec",
          amount: 4_000_000,
          targetRep: 1_000_000,
          reason: "race donation",
        },
      ],
    };
    const result = await createActionExecutor(fake.ns, { config: cfg }).execute(donationDecision, {
      observation: context.observation as never,
      ledger: context.ledger,
      now: 1_000,
    });

    expect(result.results[0]).toMatchObject({ action: "donateToFaction", ok: false });
    expect(result.results[0]?.detail).toContain("below reserve");
    expect(fake.peek.money()).toBe(5_000_000);
  });

  it("orchestrator phase purchase re-reads the live wallet after a worker trade and refuses a reserve breach", async () => {
    const fake = raceFake();
    const cfg = config();
    const observedBefore = fake.peek.money();

    // A stocks worker cycle opens the full allocatable position.
    const cycle = runStocksCycle(fake.ns, cfg, 1_000, {
      state: { tuning: {} },
      cycle: 0,
    });
    expect(cycle.execution?.executed.some((action) => action.ok)).toBe(true);
    const afterTrade = fake.peek.money();
    expect(afterTrade).toBeGreaterThanOrEqual(RESERVE);
    expect(afterTrade).toBeLessThan(observedBefore - 90_000_000_000);

    // The orchestrator observed the earlier $100b wallet; its purchase must
    // re-read live money and refuse instead of taking the wallet below reserve.
    const context = phasePurchaseContext(observedBefore);
    const result = await createActionExecutor(fake.ns, { config: cfg }).execute(context.decision, {
      observation: context.observation as never,
      ledger: context.ledger,
      now: 1_000,
    });

    expect(result.results[0]).toMatchObject({ action: "purchaseAugmentation", ok: false });
    expect(result.results[0]?.detail).toContain("below reserve");
    expect(fake.peek.money()).toBe(afterTrade);
    expect(fake.peek.money()).toBeGreaterThanOrEqual(RESERVE);
  });

  it("hacknet re-gates the cycle cap against live money between buys", () => {
    const base = loadBn1Fixture("sf4");
    const fake = createFakeNs({
      fixture: {
        ...base,
        servers: [],
        home: { ...base.home, neighbors: [] },
        player: { ...base.player, money: 12_000_000 },
      },
      scriptRam: {},
    });
    const baseConfig = structuredClone(DEFAULTS);
    const cfg: Config = {
      ...baseConfig,
      hacknet: { ...baseConfig.hacknet, maxBuysPerCycle: 1000 },
    };
    const observation = observeHacknet(fake.ns, cfg);
    const decision = decideHacknet(observation, cfg, {
      money: 12_000_000,
      savingFor: null,
    });
    expect(decision.actions.length).toBeGreaterThan(1);

    let injected = false;
    const writeMethods = new Set([
      "purchaseNode",
      "upgradeLevel",
      "upgradeRam",
      "upgradeCore",
      "upgradeCache",
    ]);
    const hacknetProxy = new Proxy(fake.ns.hacknet as unknown as HacknetPort, {
      get(target, prop, receiver) {
        const member: unknown = Reflect.get(target, prop, receiver);
        if (typeof prop !== "string" || !writeMethods.has(prop) || typeof member !== "function") {
          return member;
        }
        return (...args: unknown[]): unknown => {
          const value = Reflect.apply(member as (...a: unknown[]) => unknown, target, args);
          if (!injected) {
            injected = true;
            // A concurrent phase purchase lands after the first Hacknet buy.
            fake.mutate.setMoney(fake.peek.money() - 1_000_000);
          }
          return value;
        };
      },
    });
    const ns = new Proxy(fake.ns as unknown as NsPort, {
      get(target, prop, receiver) {
        if (prop === "hacknet") {
          return hacknetProxy;
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const execution = executeHacknet(decision, ns as never, cfg);
    expect(execution.bought.length).toBeGreaterThan(0);
    // After the concurrent $1m spend the effective cycle cap is
    // 0.25 × ($11m − $10m) = $250k, not the initial 0.25 × ($12m − $10m) = $500k.
    expect(execution.spent).toBeLessThanOrEqual(250_000);
    expect(execution.stopReason).toMatch(/^cap: /);
  });
});
