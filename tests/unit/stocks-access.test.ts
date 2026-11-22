/**
 * S3: the stock access ladder (spec § 7.1).
 *
 * Oracles come from the pinned v3.0.1 costs in
 * `packages/suite/src/testing/data/numbers.json`:
 *
 *   WSE $200m, TIX $5b (cumulative $5.2b), 4S TIX API $25b (cumulative $30.2b).
 *
 * Every assertion is an observable outcome: the tier bought, the money the
 * wallet lost, the access flags, the blocked/success reason, and the C3 line.
 * The UI-only 4S data purchase is checked by call recording, not by trusting
 * the implementation to avoid it.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  nextAccessPurchase,
  purchaseAccess,
  type AccessStockPort,
} from "../../packages/suite/src/stocks/access.ts";
import { observeStocks } from "../../packages/suite/src/stocks/observe.ts";
import type { AccessTier, StocksLedger } from "../../packages/suite/src/stocks/types.ts";
import type { FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures.ts";
import type { StockFixture } from "../../packages/suite/src/testing/stockMarket.ts";

const WSE = 200_000_000;
const TIX_CUMULATIVE = 5_200_000_000;
const TIX_CHARGE = 5_000_000_000;
const FOUR_S_CUMULATIVE = 30_200_000_000;
const FOUR_S_CHARGE = 25_000_000_000;
const SPEND_CAP = DEFAULTS.stocks.access.spendCap;
const NOW = 1_000;

function accessConfig(
  overrides: Partial<Config["stocks"]["access"]> = {},
  options: {
    readonly reserve?: number;
    readonly keepReserve?: number;
    readonly stocksEnabled?: boolean;
  } = {},
): Config {
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    spending: { ...base.spending, reserve: options.reserve ?? 0 },
    augmentations: { ...base.augmentations, keepReserve: options.keepReserve ?? 0 },
    stocks: {
      ...base.stocks,
      enabled: options.stocksEnabled ?? true,
      access: { ...base.stocks.access, ...overrides },
    },
  };
}

function market(access: AccessTier, balance: number): FakeNsHandle {
  const base = loadBn1Fixture("fresh");
  const fixture: StockFixture = {
    ...loadStockFixture("flat"),
    name: `access-${access}`,
    description: "inline access-ladder market",
    access,
    balance,
  };
  return createFakeNs({
    fixture: {
      ...base,
      player: { ...base.player, money: balance },
      stock: fixture,
    },
  });
}

const LEDGER: StocksLedger = { tuning: {} };

function observe(handle: FakeNsHandle) {
  return observeStocks(handle.ns, { now: NOW });
}

function planFor(handle: FakeNsHandle, config: Config, ledger: StocksLedger = LEDGER) {
  return nextAccessPurchase(observe(handle), config, ledger);
}

function purchase(handle: FakeNsHandle, plan: ReturnType<typeof nextAccessPurchase>) {
  return purchaseAccess(plan, handle.ns.stock as AccessStockPort);
}

function accessPurchases(handle: FakeNsHandle): string[] {
  return handle.calls
    .map((call) => call.method)
    .filter((method) => method.startsWith("stock.purchase"));
}

describe("access ladder gating", () => {
  it("buys WSE at exactly netWorthMultiple × cost and not one dollar below", () => {
    const config = accessConfig({ netWorthMultiple: 5 });
    const below = market("none", 5 * WSE - 1);
    const belowPlan = planFor(below, config);

    expect(belowPlan).not.toBeNull();
    expect(belowPlan?.tier).toBe("wse");
    expect(belowPlan?.allowed).toBe(false);
    expect(belowPlan?.cost).toBe(WSE);
    expect(belowPlan?.reason).toContain(`requires balance ${5 * WSE}`);
    expect(belowPlan?.reason).toContain(`balance ${5 * WSE - 1}`);
    const refused = purchase(below, belowPlan);
    expect(refused.purchased).toBe(false);
    expect(refused.reason).toContain(`cost ${WSE}`);
    expect(refused.reason).toContain(`balance ${5 * WSE - 1}`);
    expect(below.stock.inspect().access).toBe("none");
    expect(below.stock.inspect().money).toBe(5 * WSE - 1);
    expect(accessPurchases(below)).toEqual([]);

    const exact = market("none", 5 * WSE);
    const exactPlan = planFor(exact, config);
    expect(exactPlan?.allowed).toBe(true);
    const bought = purchase(exact, exactPlan);

    expect(bought.purchased).toBe(true);
    expect(bought.tier).toBe("wse");
    expect(bought.incrementalCost).toBe(WSE);
    expect(exact.stock.inspect().access).toBe("wse");
    expect(exact.stock.inspect().money).toBe(4 * WSE);
  });

  it("never buys TIX before WSE, even with enough money for the whole ladder", () => {
    const handle = market("none", 1_000_000_000_000);
    const config = accessConfig();

    const first = planFor(handle, config);
    expect(first?.tier).toBe("wse");
    expect(first?.allowed).toBe(true);

    const bought = purchase(handle, first);
    expect(bought.purchased).toBe(true);
    // One tier per cycle: the same call did not buy TIX or 4S.
    expect(accessPurchases(handle)).toEqual(["stock.purchaseWseAccount"]);
    expect(handle.stock.inspect().access).toBe("wse");
    expect(handle.stock.inspect().money).toBe(1_000_000_000_000 - WSE);

    const second = planFor(handle, config);
    expect(second?.tier).toBe("tix");
    expect(second?.allowed).toBe(true);
    expect(handle.stock.inspect().access).toBe("wse");
  });

  it("charges TIX the incremental $5b against the $5.2b cumulative gate", () => {
    const handle = market("wse", 26_000_000_000);
    const config = accessConfig({ netWorthMultiple: 5 });

    const plan = planFor(handle, config);
    expect(plan?.tier).toBe("tix");
    expect(plan?.cost).toBe(TIX_CUMULATIVE);
    expect(plan?.incrementalCost).toBe(TIX_CHARGE);
    expect(plan?.allowed).toBe(true);

    const bought = purchase(handle, plan);
    expect(bought.purchased).toBe(true);
    expect(accessPurchases(handle)).toEqual(["stock.purchaseTixApi"]);
    expect(handle.stock.inspect().access).toBe("tix");
    // Already-paid WSE is not charged twice.
    expect(handle.stock.inspect().money).toBe(26_000_000_000 - TIX_CHARGE);
  });

  it("buys the 4S TIX API, never the UI-only 4S data", () => {
    const handle = market("tix", 151_000_000_000);
    const config = accessConfig({ netWorthMultiple: 5 });

    const plan = planFor(handle, config);
    expect(plan?.tier).toBe("4s");
    expect(plan?.cost).toBe(FOUR_S_CUMULATIVE);
    expect(plan?.incrementalCost).toBe(FOUR_S_CHARGE);
    expect(plan?.allowed).toBe(true);

    const bought = purchase(handle, plan);
    expect(bought.purchased).toBe(true);
    expect(accessPurchases(handle)).toEqual(["stock.purchase4SMarketDataTixApi"]);
    expect(accessPurchases(handle)).not.toContain("stock.purchase4SMarketData");
    expect(handle.stock.inspect().access).toBe("4s");
    expect(handle.stock.inspect().has4SData).toBe(false);
    expect(handle.stock.inspect().money).toBe(151_000_000_000 - FOUR_S_CHARGE);
  });

  it("returns null at 4S access and charges nothing", () => {
    const handle = market("4s", 151_000_000_000);
    const plan = planFor(handle, accessConfig());
    expect(plan).toBeNull();

    const bought = purchase(handle, plan);
    expect(bought.purchased).toBe(false);
    expect(bought.tier).toBeNull();
    expect(bought.logs).toEqual([]);
    expect(accessPurchases(handle)).toEqual([]);
    expect(handle.stock.inspect().money).toBe(151_000_000_000);
  });
});

describe("access spend caps and the shared reserve", () => {
  it("refuses a tier whose cumulative cost exceeds access.spendCap", () => {
    // WSE fits; the cumulative TIX cost does not.
    const wseCap = accessConfig({ spendCap: WSE });
    const tix = market("wse", 100_000_000_000);
    const blocked = planFor(tix, wseCap);

    expect(blocked?.tier).toBe("tix");
    expect(blocked?.allowed).toBe(false);
    expect(blocked?.reason).toContain(`cumulative cost ${TIX_CUMULATIVE}`);
    expect(blocked?.reason).toContain(`spendCap ${WSE}`);
    expect(blocked?.reason).toContain(`balance 100000000000`);
    const refused = purchase(tix, blocked);
    expect(refused.purchased).toBe(false);
    expect(accessPurchases(tix)).toEqual([]);
    expect(tix.stock.inspect().access).toBe("wse");

    // Exactly at the cap is allowed.
    const exactCap = accessConfig({ spendCap: TIX_CUMULATIVE });
    const exact = market("wse", 26_000_000_000);
    expect(planFor(exact, exactCap)?.allowed).toBe(true);
  });

  it("refuses a purchase that would breach the shared reserve", () => {
    const handle = market("none", 1_000_000_000);
    // 5 × $200m is affordable, but after the $200m charge only $800m remains.
    const config = accessConfig({ netWorthMultiple: 5 }, { reserve: 900_000_000 });

    const plan = planFor(handle, config);
    expect(plan?.tier).toBe("wse");
    expect(plan?.allowed).toBe(false);
    expect(plan?.reserve).toBe(900_000_000);
    expect(plan?.reason).toMatch(/below reserve 900000000/);
    expect(plan?.reason).toContain("stock access wse");

    const refused = purchase(handle, plan);
    expect(refused.purchased).toBe(false);
    expect(accessPurchases(handle)).toEqual([]);
    expect(handle.stock.inspect().money).toBe(1_000_000_000);
  });

  it("uses the larger of spending.reserve and augmentations.keepReserve", () => {
    const handle = market("none", 1_000_000_000);
    const config = accessConfig(
      { netWorthMultiple: 5 },
      { reserve: 100_000_000, keepReserve: 900_000_000 },
    );

    const plan = planFor(handle, config);
    expect(plan?.allowed).toBe(false);
    expect(plan?.reserve).toBe(900_000_000);
    expect(plan?.reason).toMatch(/below reserve 900000000/);
  });
});

describe("access disabled and refusal handling", () => {
  it("does not buy when the ladder is disabled, with a reason carrying cost and balance", () => {
    const handle = market("none", 1_000_000_000);
    const config = accessConfig({ enabled: false });

    const plan = planFor(handle, config);
    expect(plan?.tier).toBe("wse");
    expect(plan?.allowed).toBe(false);
    expect(plan?.reason).toMatch(/disabled/);
    expect(plan?.cost).toBe(WSE);
    expect(plan?.balance).toBe(1_000_000_000);

    const refused = purchase(handle, plan);
    expect(refused.purchased).toBe(false);
    expect(refused.reason).toMatch(/disabled/);
    expect(refused.cost).toBe(WSE);
    expect(refused.balanceBefore).toBe(1_000_000_000);
    expect(accessPurchases(handle)).toEqual([]);
  });

  it("does not buy when the stocks module itself is disabled", () => {
    const handle = market("none", 1_000_000_000);
    const config = accessConfig({}, { stocksEnabled: false });

    const plan = planFor(handle, config);
    expect(plan?.allowed).toBe(false);
    expect(plan?.reason).toMatch(/stocks module disabled/);
    expect(purchase(handle, plan).purchased).toBe(false);
    expect(accessPurchases(handle)).toEqual([]);
  });

  it("survives a game refusal without throwing and logs cost, balance and cap", () => {
    const handle = market("none", 1_000_000_000);
    const config = accessConfig({ netWorthMultiple: 5 });
    const plan = planFor(handle, config);
    expect(plan?.allowed).toBe(true);

    // The wallet drops after the observation: the purchase call now refuses.
    handle.mutate.setMoney(0);
    const refused = purchase(handle, plan);

    expect(refused.purchased).toBe(false);
    expect(refused.reason).toMatch(/game refused stock access wse/);
    expect(refused.reason).toContain(`cost ${WSE}`);
    expect(refused.logs).toHaveLength(1);
    expect(refused.logs[0]).toContain("stocks: access tier=wse");
    expect(refused.logs[0]).toContain(`cost=${WSE}`);
    expect(refused.logs[0]).toContain(`balance=${1_000_000_000}`);
    expect(refused.logs[0]).toContain(`spendCap=${SPEND_CAP}`);
    expect(refused.logs[0]).toContain("reserve=0");
    expect(refused.logs[0]).toContain("ok=false");
    expect(handle.stock.inspect().access).toBe("none");
  });

  it("converts a throwing purchase into a result instead of wedging the tick", () => {
    const handle = market("none", 1_000_000_000);
    const plan = planFor(handle, accessConfig());
    const throwing: AccessStockPort = {
      hasWseAccount: () => handle.stock.hasWseAccount(),
      hasTixApiAccess: () => handle.stock.hasTixApiAccess(),
      has4SDataTixApi: () => handle.stock.has4SDataTixApi(),
      purchaseWseAccount: () => {
        throw new Error("game exploded");
      },
      purchaseTixApi: () => handle.stock.purchaseTixApi(),
      purchase4SMarketDataTixApi: () => handle.stock.purchase4SMarketDataTixApi(),
    };

    const result = purchaseAccess(plan, throwing);
    expect(result.purchased).toBe(false);
    expect(result.reason).toContain("game exploded");
    expect(result.logs[0]).toContain("ok=false");
  });

  it("does not charge twice from a stale plan for an already-held tier", () => {
    const handle = market("none", 1_000_000_000);
    const config = accessConfig();
    const plan = planFor(handle, config);
    expect(purchase(handle, plan).purchased).toBe(true);
    const afterFirst = handle.stock.inspect().money;

    const stale = purchase(handle, plan);
    expect(stale.purchased).toBe(false);
    expect(stale.reason).toMatch(/already held/);
    expect(accessPurchases(handle)).toEqual(["stock.purchaseWseAccount"]);
    expect(handle.stock.inspect().money).toBe(afterFirst);
  });

  it("re-checks the gates against a stale plan before charging", () => {
    const handle = market("none", 1_000_000_000);
    const config = accessConfig({ netWorthMultiple: 5 });
    const plan = planFor(handle, config);
    expect(plan?.allowed).toBe(true);

    const stale = purchaseAccess(plan, handle.ns.stock as AccessStockPort, { balance: 0 });
    expect(stale.purchased).toBe(false);
    expect(stale.reason).toContain(`cost ${WSE}`);
    expect(stale.reason).toContain("balance 0");
    expect(stale.logs).toEqual([]);
    expect(accessPurchases(handle)).toEqual([]);
    expect(handle.stock.inspect().access).toBe("none");
  });

  it("rejects a hand-built allowed plan that skipped the planner's cap gate", () => {
    const handle = market("none", 1_000_000_000);
    const plan = planFor(handle, accessConfig());
    expect(plan).not.toBeNull();
    const tampered = { ...plan!, allowed: true, spendCap: WSE - 1 };

    const result = purchaseAccess(tampered, handle.ns.stock as AccessStockPort);
    expect(result.purchased).toBe(false);
    expect(result.reason).toContain(`exceeds spendCap ${WSE - 1}`);
    expect(accessPurchases(handle)).toEqual([]);
    expect(handle.stock.inspect().access).toBe("none");
  });

  it("logs every successful purchase with cost, balance, cap and reserve", () => {
    const handle = market("wse", 26_000_000_000);
    const config = accessConfig({ netWorthMultiple: 5 }, { reserve: 1_000_000_000 });
    const plan = planFor(handle, config);
    expect(plan?.allowed).toBe(true);

    const result = purchase(handle, plan);
    expect(result.purchased).toBe(true);
    expect(result.logs).toHaveLength(1);
    expect(result.logs[0]).toBe(
      `stocks: access tier=tix cost=${TIX_CUMULATIVE} charge=${TIX_CHARGE} ` +
        `balance=26000000000 spendCap=${SPEND_CAP} reserve=1000000000 ok=true`,
    );
    expect(result.balanceAfter).toBe(26_000_000_000 - TIX_CHARGE);
  });
});

describe("access planner purity", () => {
  it("is deterministic and never mutates its inputs", () => {
    const handle = market("none", 1_000_000_000);
    const observation = Object.freeze(observe(handle));
    const config = Object.freeze(accessConfig());
    const ledger = Object.freeze({ ...LEDGER });

    const first = nextAccessPurchase(observation, config, ledger);
    const second = nextAccessPurchase(observation, config, ledger);

    expect(second).toEqual(first);
    expect(observation.access).toBe("none");
    expect(handle.stock.inspect().money).toBe(1_000_000_000);
    expect(accessPurchases(handle)).toEqual([]);
  });
});
