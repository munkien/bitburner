/**
 * Deterministic fake stock market for the A9 harness.
 *
 * Modelled from the pinned v3.0.1 source (see
 * `.tenet/runs/2026-11-22-stocks/research/stock-api-v3.md` and
 * `research/order-lifecycle.md`):
 *
 * - access ladder WSE -> TIX -> 4S TIX API with the real costs and refusals,
 * - market orders with the $100k commission deducted exactly once,
 * - `maxShares` refusal (v3.0.1 refuses a purchase that would exceed the cap;
 *   the fake refuses too, so an oversized order is observable instead of
 *   silently clipped — sizing to remaining capacity is the strategy's job),
 * - shorts gated on BitNode-8 / Source-File 8 L2,
 * - order book gated on BitNode-8 / Source-File 8 L3,
 * - limit/stop fill conditions exactly as `processOrders` implements them; a
 *   fill executes at the current market price and pays the normal commission,
 * - orders persist until filled or cancelled; `getOrders` has no timestamps, so
 *   the caller (our ledger) tracks `submittedAt`.
 *
 * The market is the only place a fake trade mutates money. It takes a wallet
 * adapter so the fake NS can bind it to `ns.getPlayer().money` while a
 * standalone fixture test uses the fixture's own balance.
 */

import type {
  AccessTier,
  OrderType,
  PositionType,
  StockConstants,
  StockOrderBook,
  StockOrderRow,
  StockPort,
  StockPosition,
  StockPositionTuple,
  StockQuote,
} from "../stocks/types.ts";
import { N } from "./numbers.ts";

/** One documented market update for one symbol. */
export interface StockTick {
  readonly price: number;
  readonly ask: number;
  readonly bid: number;
  readonly forecast: number;
  readonly maxShares: number;
  /** Optional; defaults to `N.stockDefaultVolatility`. */
  readonly volatility?: number;
}

export interface StockFixturePosition {
  readonly longShares: number;
  readonly longAvgPrice: number;
  readonly shortShares: number;
  readonly shortAvgPrice: number;
}

/** The on-disk fixture shape in `testing/data/stocks/*.json`. */
export interface StockFixture {
  readonly name: string;
  readonly description: string;
  readonly access: AccessTier;
  readonly balance: number;
  readonly reserve: number;
  readonly shortsAvailable: boolean;
  readonly orderBookAvailable: boolean;
  readonly portfolioStartValue?: number;
  readonly positions: Readonly<Record<string, StockFixturePosition>>;
  readonly symbols: Readonly<Record<string, { readonly ticks: readonly StockTick[] }>>;
}

/** A fill the fake executed, recorded for the simulation's result. */
export type StockTradeSide = "buy" | "sell" | "short" | "cover";

export interface StockTrade {
  readonly symbol: string;
  readonly side: StockTradeSide;
  readonly position: PositionType;
  readonly shares: number;
  /** The tick's market price; the value the strategy and P&L use. */
  readonly price: number;
  /** The actual fill price: ask for buys/shorts, bid for sells/covers. */
  readonly executionPrice: number;
  readonly commission: number;
  /** Market update counter at execution. */
  readonly at: number;
}

/** Money adapter; the fake NS binds this to the player's balance. */
export interface StockWallet {
  money(): number;
  lose(amount: number): void;
  gain(amount: number): void;
}

export interface StockMarketOptions {
  readonly wallet?: StockWallet;
}

/** Introspection surface for tests. Never part of `StockPort`. */
export interface StockMarketSnapshot {
  readonly name: string;
  readonly access: AccessTier;
  readonly money: number;
  readonly has4SData: boolean;
  readonly shortsAvailable: boolean;
  readonly orderBookAvailable: boolean;
  readonly update: number;
  readonly quotes: readonly StockQuote[];
  readonly positions: readonly StockPosition[];
  readonly openOrders: StockOrderBook;
  readonly trades: readonly StockTrade[];
}

export interface StockMarket extends StockPort {
  /** Advance the documented series (once per stock update) and process orders. */
  advance(updates?: number): void;
  inspect(): StockMarketSnapshot;
}

interface SymbolState {
  readonly symbol: string;
  readonly ticks: readonly StockTick[];
  index: number;
  longShares: number;
  longAvgPrice: number;
  shortShares: number;
  shortAvgPrice: number;
}

interface InternalOrder {
  readonly symbol: string;
  readonly shares: number;
  readonly price: number;
  readonly type: OrderType;
  readonly position: PositionType;
}

const STOCK_CONSTANTS: StockConstants = {
  msPerStockUpdate: N.stockMsPerUpdate,
  msPerStockUpdateMin: N.stockMsPerUpdateMin,
  TicksPerCycle: N.stockTicksPerCycle,
  WseAccountCost: N.stockWseAccountCost,
  TixApiCost: N.stockTixApiCost,
  MarketData4SCost: N.stockMarketData4SCost,
  MarketDataTixApi4SCost: N.stockMarketDataTixApi4SCost,
  StockMarketCommission: N.stockCommission,
};

const TIX_REFUSAL = "You don't have TIX API Access! Cannot use";
const FOUR_S_REFUSAL = "You don't have 4S Market Data TIX API Access!";
const SHORT_REFUSAL = "You must either be in BitNode-8 or you must have Source-File 8 Level 2.";
const ORDER_BOOK_REFUSAL =
  "You must either be in BitNode-8 or you must have Source-File 8 Level 3.";

const ACCESS_TIERS: readonly AccessTier[] = ["none", "wse", "tix", "4s"];

/**
 * The exact strings the v3.0.1 enum helper accepts (`src/StockMarket/Enums.ts`).
 * Anything else, including the internal member names (`LimitBuy`), is refused
 * with the game's `Invalid ...` error.
 */
const ORDER_TYPES: readonly OrderType[] = [
  "Limit Buy Order",
  "Limit Sell Order",
  "Stop Buy Order",
  "Stop Sell Order",
];
const POSITION_TYPES: readonly PositionType[] = ["L", "S"];

/** Mirrors the game's `getEnumHelper(...).nsGetMember` validation. */
function validatedOrderType(value: unknown): OrderType {
  if (!ORDER_TYPES.includes(value as OrderType)) {
    throw new Error(`Invalid OrderType: '${String(value)}'`);
  }
  return value as OrderType;
}

function validatedPositionType(value: unknown): PositionType {
  if (!POSITION_TYPES.includes(value as PositionType)) {
    throw new Error(`Invalid PositionType: '${String(value)}'`);
  }
  return value as PositionType;
}

function defaultWallet(initial: number): StockWallet {
  let cash = initial;
  return {
    money: () => cash,
    lose: (amount) => {
      cash -= amount;
    },
    gain: (amount) => {
      cash += amount;
    },
  };
}

function accessOf(fixture: StockFixture): {
  wse: boolean;
  tix: boolean;
  fourS: boolean;
} {
  return {
    wse: fixture.access !== "none",
    tix: fixture.access === "tix" || fixture.access === "4s",
    fourS: fixture.access === "4s",
  };
}

/**
 * Build a fresh market. Every call returns independent state; two calls with
 * the same fixture are deep-equal until one advances.
 */
export function createStockMarket(
  fixture: StockFixture,
  options: StockMarketOptions = {},
): StockMarket {
  if (!ACCESS_TIERS.includes(fixture.access)) {
    throw new Error(`stock fixture ${fixture.name}: unknown access tier ${String(fixture.access)}`);
  }
  // The real ladder implies this: the order book needs Source-File 8 Level 3,
  // which implies Level 2 (shorts). A fixture claiming a book without shorts is
  // impossible in the game and would let a test prove a state that cannot exist.
  if (fixture.orderBookAvailable && !fixture.shortsAvailable) {
    throw new Error(
      `stock fixture ${fixture.name}: orderBookAvailable requires shortsAvailable ` +
        "(Source-File 8 Level 3 implies Level 2)",
    );
  }
  const wallet = options.wallet ?? defaultWallet(fixture.balance);
  const access = accessOf(fixture);
  let wse = access.wse;
  let tix = access.tix;
  let fourS = access.fourS;
  let has4SData = false;
  let update = N.zero;

  const symbols = new Map<string, SymbolState>();
  for (const [symbol, series] of Object.entries(fixture.symbols)) {
    const ticks = series.ticks;
    if (ticks.length === N.zero) {
      throw new Error(`stock fixture ${fixture.name}: symbol ${symbol} has no ticks`);
    }
    const first = ticks[N.zero] as StockTick;
    if (!Number.isFinite(first.price) || first.price <= N.zero) {
      throw new Error(`stock fixture ${fixture.name}: symbol ${symbol} has an invalid price`);
    }
    symbols.set(symbol, {
      symbol,
      ticks,
      index: N.zero,
      longShares: N.zero,
      longAvgPrice: N.zero,
      shortShares: N.zero,
      shortAvgPrice: N.zero,
    });
  }
  for (const [symbol, position] of Object.entries(fixture.positions)) {
    const state = symbols.get(symbol);
    if (state === undefined) {
      throw new Error(`stock fixture ${fixture.name}: position for unknown symbol ${symbol}`);
    }
    state.longShares = position.longShares;
    state.longAvgPrice = position.longAvgPrice;
    state.shortShares = position.shortShares;
    state.shortAvgPrice = position.shortAvgPrice;
  }

  const orderBook = new Map<string, InternalOrder[]>();
  for (const symbol of symbols.keys()) {
    orderBook.set(symbol, []);
  }
  const trades: StockTrade[] = [];

  const requireTix = (method: string): void => {
    if (!tix) {
      throw new Error(`${TIX_REFUSAL} ${method}()`);
    }
  };

  const requireForecast = (): void => {
    if (!fourS) {
      throw new Error(FOUR_S_REFUSAL);
    }
  };

  const requireShorts = (): void => {
    if (!fixture.shortsAvailable) {
      throw new Error(SHORT_REFUSAL);
    }
  };

  const requireOrderBook = (): void => {
    if (!fixture.orderBookAvailable) {
      throw new Error(ORDER_BOOK_REFUSAL);
    }
  };

  const stateOf = (symbol: string): SymbolState => {
    const state = symbols.get(symbol);
    if (state === undefined) {
      throw new Error(`Invalid stock symbol: '${symbol}'`);
    }
    return state;
  };

  const tickOf = (state: SymbolState): StockTick => {
    const tick = state.ticks[state.index];
    if (tick === undefined) {
      throw new Error(`stock fixture ${fixture.name}: ${state.symbol} has no current tick`);
    }
    return tick;
  };

  const volatilityOf = (tick: StockTick): number => tick.volatility ?? N.stockDefaultVolatility;

  /**
   * Shares still buyable on either side. v3.0.1 refuses a purchase when
   * `shares + playerShares + playerShortShares > maxShares`; the fake refuses
   * too rather than clipping, so an oversized order is observable (the
   * strategy's job is to size to the remaining capacity).
   */
  const capacityOf = (state: SymbolState): number =>
    Math.max(N.zero, tickOf(state).maxShares - state.longShares - state.shortShares);

  const recordTrade = (
    side: StockTradeSide,
    position: PositionType,
    state: SymbolState,
    shares: number,
    executionPrice: number,
  ): void => {
    trades.push({
      symbol: state.symbol,
      side,
      position,
      shares,
      price: tickOf(state).price,
      executionPrice,
      commission: STOCK_CONSTANTS.StockMarketCommission,
      at: update,
    });
  };

  const buyLong = (state: SymbolState, requested: number): number => {
    const tick = tickOf(state);
    const shares = Math.round(requested);
    if (!Number.isFinite(shares) || shares <= N.zero) {
      return N.zero;
    }
    // v3.0.1 refuses (does not clip) when long + short + requested > maxShares.
    if (shares > capacityOf(state)) {
      return N.zero;
    }
    const total = shares * tick.ask + STOCK_CONSTANTS.StockMarketCommission;
    if (wallet.money() < total) {
      return N.zero;
    }
    const original = state.longShares * state.longAvgPrice;
    wallet.lose(total);
    state.longShares += shares;
    state.longAvgPrice =
      (original + total - STOCK_CONSTANTS.StockMarketCommission) / state.longShares;
    recordTrade("buy", "L", state, shares, tick.ask);
    return tick.ask;
  };

  const sellLong = (state: SymbolState, requested: number): number => {
    const tick = tickOf(state);
    if (!Number.isFinite(requested) || requested < N.zero) {
      return N.zero;
    }
    const shares = Math.min(Math.round(requested), state.longShares);
    if (shares <= N.zero) {
      return N.zero;
    }
    const gain = shares * tick.bid - STOCK_CONSTANTS.StockMarketCommission;
    wallet.gain(gain);
    state.longShares -= shares;
    if (state.longShares === N.zero) {
      state.longAvgPrice = N.zero;
    }
    recordTrade("sell", "L", state, shares, tick.bid);
    return tick.bid;
  };

  const buyShortPosition = (state: SymbolState, requested: number): number => {
    const tick = tickOf(state);
    const shares = Math.round(requested);
    if (!Number.isFinite(shares) || shares <= N.zero) {
      return N.zero;
    }
    // v3.0.1 refuses (does not clip) when long + short + requested > maxShares.
    if (shares > capacityOf(state)) {
      return N.zero;
    }
    const total = shares * tick.bid + STOCK_CONSTANTS.StockMarketCommission;
    if (wallet.money() < total) {
      return N.zero;
    }
    const original = state.shortShares * state.shortAvgPrice;
    wallet.lose(total);
    state.shortShares += shares;
    state.shortAvgPrice =
      (original + total - STOCK_CONSTANTS.StockMarketCommission) / state.shortShares;
    recordTrade("short", "S", state, shares, tick.bid);
    return tick.bid;
  };

  const sellShortPosition = (state: SymbolState, requested: number): number => {
    const tick = tickOf(state);
    if (!Number.isFinite(requested) || requested < N.zero) {
      return N.zero;
    }
    const shares = Math.min(Math.round(requested), state.shortShares);
    if (shares <= N.zero) {
      return N.zero;
    }
    const originalCost = shares * state.shortAvgPrice;
    const profit =
      (state.shortAvgPrice - tick.ask) * shares - STOCK_CONSTANTS.StockMarketCommission;
    wallet.gain(originalCost + profit);
    state.shortShares -= shares;
    if (state.shortShares === N.zero) {
      state.shortAvgPrice = N.zero;
    }
    recordTrade("cover", "S", state, shares, tick.ask);
    return tick.ask;
  };

  /** v3.0.1 `processOrders` fill table, evaluated at the current market price. */
  const fills = (order: InternalOrder, price: number): boolean => {
    if (order.type === "Limit Buy Order") {
      return order.position === "L" ? price <= order.price : price >= order.price;
    }
    if (order.type === "Limit Sell Order") {
      return order.position === "L" ? price >= order.price : price <= order.price;
    }
    if (order.type === "Stop Buy Order") {
      return order.position === "L" ? price >= order.price : price <= order.price;
    }
    return order.position === "L" ? price <= order.price : price >= order.price;
  };

  const execute = (order: InternalOrder): boolean => {
    const state = stateOf(order.symbol);
    const isBuy = order.type === "Limit Buy Order" || order.type === "Stop Buy Order";
    const price = isBuy
      ? order.position === "L"
        ? buyLong(state, order.shares)
        : buyShortPosition(state, order.shares)
      : order.position === "L"
        ? sellLong(state, order.shares)
        : sellShortPosition(state, order.shares);
    return price > N.zero;
  };

  const processOrders = (state: SymbolState, type?: OrderType, position?: PositionType): void => {
    const orders = orderBook.get(state.symbol);
    if (orders === undefined) {
      return;
    }
    for (const order of [...orders]) {
      if (type !== undefined && order.type !== type) {
        continue;
      }
      if (position !== undefined && order.position !== position) {
        continue;
      }
      if (!fills(order, tickOf(state).price)) {
        continue;
      }
      if (!execute(order)) {
        continue;
      }
      const index = orders.indexOf(order);
      if (index >= N.zero) {
        orders.splice(index, N.one);
      }
    }
  };

  const market: StockMarket = {
    getConstants: () => ({ ...STOCK_CONSTANTS }),
    hasWseAccount: () => wse,
    hasTixApiAccess: () => tix,
    has4SData: () => has4SData,
    has4SDataTixApi: () => fourS,
    purchaseWseAccount: () => {
      if (wse) {
        return true;
      }
      if (wallet.money() < STOCK_CONSTANTS.WseAccountCost) {
        return false;
      }
      wallet.lose(STOCK_CONSTANTS.WseAccountCost);
      wse = true;
      return true;
    },
    purchaseTixApi: () => {
      if (tix) {
        return true;
      }
      if (wallet.money() < STOCK_CONSTANTS.TixApiCost) {
        return false;
      }
      // v3.0.1 purchaseTixApi itself does not re-check the WSE account; the
      // suite's access ladder is what keeps the WSE -> TIX order.
      wallet.lose(STOCK_CONSTANTS.TixApiCost);
      tix = true;
      return true;
    },
    purchase4SMarketData: () => {
      if (has4SData) {
        return true;
      }
      if (!wse || wallet.money() < STOCK_CONSTANTS.MarketData4SCost) {
        return false;
      }
      wallet.lose(STOCK_CONSTANTS.MarketData4SCost);
      has4SData = true;
      return true;
    },
    purchase4SMarketDataTixApi: () => {
      requireTix("purchase4SMarketDataTixApi");
      if (fourS) {
        return true;
      }
      if (wallet.money() < STOCK_CONSTANTS.MarketDataTixApi4SCost) {
        return false;
      }
      wallet.lose(STOCK_CONSTANTS.MarketDataTixApi4SCost);
      fourS = true;
      return true;
    },

    getSymbols: (): string[] => {
      requireTix("getSymbols");
      return [...symbols.keys()];
    },
    getPrice: (symbol: string): number => {
      requireTix("getPrice");
      return tickOf(stateOf(symbol)).price;
    },
    getAskPrice: (symbol: string): number => {
      requireTix("getAskPrice");
      return tickOf(stateOf(symbol)).ask;
    },
    getBidPrice: (symbol: string): number => {
      requireTix("getBidPrice");
      return tickOf(stateOf(symbol)).bid;
    },
    getMaxShares: (symbol: string): number => {
      requireTix("getMaxShares");
      return tickOf(stateOf(symbol)).maxShares;
    },
    getPurchaseCost: (symbol: string, shares: number, position: PositionType): number => {
      requireTix("getPurchaseCost");
      const tick = tickOf(stateOf(symbol));
      if (!Number.isFinite(shares) || shares <= N.zero) {
        return Number.POSITIVE_INFINITY;
      }
      const quantity = Math.min(Math.round(shares), tick.maxShares);
      const price = position === "L" ? tick.ask : tick.bid;
      return quantity * price + STOCK_CONSTANTS.StockMarketCommission;
    },
    getSaleGain: (symbol: string, shares: number, position: PositionType): number => {
      requireTix("getSaleGain");
      const state = stateOf(symbol);
      const tick = tickOf(state);
      if (!Number.isFinite(shares) || shares <= N.zero) {
        return N.zero;
      }
      const quantity = Math.min(Math.round(shares), tick.maxShares);
      if (position === "L") {
        return quantity * tick.bid - STOCK_CONSTANTS.StockMarketCommission;
      }
      const originalCost = quantity * state.shortAvgPrice;
      const profit =
        (state.shortAvgPrice - tick.ask) * quantity - STOCK_CONSTANTS.StockMarketCommission;
      return originalCost + profit;
    },
    getPosition: (symbol: string): StockPositionTuple => {
      requireTix("getPosition");
      const state = stateOf(symbol);
      return [state.longShares, state.longAvgPrice, state.shortShares, state.shortAvgPrice];
    },

    getForecast: (symbol: string): number => {
      requireForecast();
      return tickOf(stateOf(symbol)).forecast;
    },
    getVolatility: (symbol: string): number => {
      requireForecast();
      return volatilityOf(tickOf(stateOf(symbol)));
    },

    buyStock: (symbol: string, shares: number): number => {
      requireTix("buyStock");
      return buyLong(stateOf(symbol), shares);
    },
    sellStock: (symbol: string, shares: number): number => {
      requireTix("sellStock");
      return sellLong(stateOf(symbol), shares);
    },
    buyShort: (symbol: string, shares: number): number => {
      requireTix("buyShort");
      requireShorts();
      return buyShortPosition(stateOf(symbol), shares);
    },
    sellShort: (symbol: string, shares: number): number => {
      requireTix("sellShort");
      requireShorts();
      return sellShortPosition(stateOf(symbol), shares);
    },

    placeOrder: (
      symbol: string,
      shares: number,
      price: number,
      type: OrderType,
      position: PositionType,
    ): boolean => {
      // The game parses the enums before any gate (`getEnumHelper().nsGetMember`),
      // so an internal member name such as `LimitBuy` throws rather than being
      // silently accepted. Model that, or the real game would refuse our orders.
      const orderType = validatedOrderType(type);
      const orderPosition = validatedPositionType(position);
      requireTix("placeOrder");
      requireOrderBook();
      const state = stateOf(symbol);
      if (!Number.isFinite(shares) || !Number.isFinite(price) || shares <= N.zero) {
        return false;
      }
      const orders = orderBook.get(symbol);
      if (orders === undefined) {
        return false;
      }
      const order: InternalOrder = {
        symbol,
        shares,
        price,
        type: orderType,
        position: orderPosition,
      };
      orders.push(order);
      // v3.0.1 processes a newly placed order immediately, so a marketable
      // limit fills in the same call.
      processOrders(state, type, position);
      return true;
    },
    cancelOrder: (
      symbol: string,
      shares: number,
      price: number,
      type: OrderType,
      position: PositionType,
    ): boolean => {
      const orderType = validatedOrderType(type);
      const orderPosition = validatedPositionType(position);
      requireTix("cancelOrder");
      requireOrderBook();
      const orders = orderBook.get(symbol);
      if (orders === undefined) {
        return false;
      }
      const index = orders.findIndex(
        (order) =>
          order.shares === shares &&
          order.price === price &&
          order.type === orderType &&
          order.position === orderPosition,
      );
      if (index < N.zero) {
        return false;
      }
      orders.splice(index, N.one);
      return true;
    },
    getOrders: (): StockOrderBook => {
      requireTix("getOrders");
      requireOrderBook();
      const reported: Record<string, StockOrderRow[]> = {};
      for (const [symbol, orders] of orderBook) {
        if (orders.length === N.zero) {
          continue;
        }
        reported[symbol] = orders.map((order) => ({
          shares: order.shares,
          price: order.price,
          type: order.type,
          position: order.position,
        }));
      }
      return reported;
    },

    advance: (updates: number = N.one): void => {
      const steps = Math.max(N.zero, Math.floor(updates));
      for (let step = N.zero; step < steps; step += N.one) {
        for (const state of symbols.values()) {
          // Fixtures are short documented series; after the last update the
          // market holds its final tick (deterministic, no synthetic drift).
          state.index = Math.min(state.index + N.one, state.ticks.length - N.one);
        }
        update += N.one;
        for (const state of symbols.values()) {
          processOrders(state);
        }
      }
    },

    inspect: (): StockMarketSnapshot => {
      const accessTier: AccessTier = fourS ? "4s" : tix ? "tix" : wse ? "wse" : "none";
      const quotes: StockQuote[] = [];
      const positions: StockPosition[] = [];
      for (const state of symbols.values()) {
        const tick = tickOf(state);
        quotes.push({
          symbol: state.symbol,
          price: tick.price,
          ask: tick.ask,
          bid: tick.bid,
          maxShares: tick.maxShares,
          forecast: fourS ? tick.forecast : null,
          volatility: fourS ? volatilityOf(tick) : null,
        });
        positions.push({
          symbol: state.symbol,
          longShares: state.longShares,
          longAvgPrice: state.longAvgPrice,
          shortShares: state.shortShares,
          shortAvgPrice: state.shortAvgPrice,
        });
      }
      const openOrders: Record<string, StockOrderRow[]> = {};
      for (const [symbol, orders] of orderBook) {
        if (orders.length === N.zero) {
          continue;
        }
        openOrders[symbol] = orders.map((order) => ({
          shares: order.shares,
          price: order.price,
          type: order.type,
          position: order.position,
        }));
      }
      return {
        name: fixture.name,
        access: accessTier,
        money: wallet.money(),
        has4SData,
        shortsAvailable: fixture.shortsAvailable,
        orderBookAvailable: fixture.orderBookAvailable,
        update,
        quotes,
        positions,
        openOrders,
        trades: trades.map((trade) => ({ ...trade })),
      };
    },
  };

  return market;
}
