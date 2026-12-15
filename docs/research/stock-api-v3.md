# Stock market API — v3.0.1 (research)

Researched 2026-11-22 for the A9 interview. Source: `/tmp/opencode/bitburner-src-3.0.1`
(pinned v3.0.1). Every claim below was read from the source, not from memory.
Confidence: `[scanned-not-verified]` — source-verified, not yet exercised at runtime
against a live game.

## Timing

- `StockMarketConstants.msPerStockUpdate = 6000` (minimum `4000`).
- `TicksPerCycle = 75`.
- Act at most once per stock update; the orchestrator's 1 s tick is not the market cadence.

## Access ladder and costs (`StockMarket/data/Constants.ts`)

| Step | API | Cost | Notes |
|---|---|---|---|
| 1 | `purchaseWseAccount()` | $200m | `hasWseAccount()` |
| 2 | `purchaseTixApi()` | $5b | requires WSE; `hasTixApiAccess()` |
| 3 | `purchase4SMarketDataTixApi()` | $25b | requires TIX; `has4SDataTixApi()` |
| — | `purchase4SMarketData()` | $1b | UI 4S data; **not** required for the API |
| — | commission | $100k | `StockMarketCommission` |

Total for forecasting ≈ **$30.2b**. A net-worth multiple of 5 means buying the
4S API at ~$151b liquid, so stocks are a late-game layer in practice.

## What each call requires (source-verified)

`checkTixApiAccess` gates almost everything (`Player.hasTixApiAccess`):

| Call | Requirements |
|---|---|
| `hasWseAccount`, `hasTixApiAccess`, `has4SData`, `has4SDataTixApi` | none |
| `getSymbols`, `getPrice`, `getAskPrice`, `getBidPrice`, `getMaxShares`, `getPurchaseCost`, `getSaleGain`, `getPosition`, `getPosition`, `buyStock`, `sellStock` | TIX |
| `getForecast`, `getVolatility` | **4S TIX API** (`has4SDataTixApi`) |
| `buyShort`, `sellShort` | TIX **and** (BitNode 8 or Source-File 8 L2) |
| `placeOrder`, `cancelOrder`, `getOrders` | TIX **and** (BitNode 8 or Source-File 8 L3) |

Consequences for A9: on BN1 the forecast API is reachable (after $30.2b of
access) but **shorts and the order book are not**. Both need the same durable
one-probe fallback: first attempt fails with an SF8 refusal → set
`stocks.shortsDisabled` / `stocks.orderBookDisabled` in the ledger, log once,
continue long-only with market orders, never retry in a loop.

## Semantics that matter for the module

- `getForecast(sym)` returns `0..1` (0.5 is neutral); `getVolatility(sym)` returns
  a 0..1 magnitude. Both throw without 4S TIX API.
- `getMaxShares(sym)` is the market's share cap (long side); shorting uses the
  same stock object, so clip both sides to it.
- `getPosition(sym)` returns `[longShares, longAvgPrice, shortShares, shortAvgPrice]`.
- Order enums: `OrderType = LimitBuy | LimitSell | StopBuy | StopSell`,
  `PositionType = Long | Short`.
- Commission is charged per trade; a zero-edge order is not worth 100k.
- `getConstants()` returns the constants object (used for costs where exposed).

## Open items carried to spec

- Exact fill/partial-fill behaviour of limit orders and whether cancel-on-reset
  happens automatically (not modelled yet; the fake should model the documented
  order lifecycle, not settle immediately).
- Whether commissions apply to `placeOrder` fills as well as market orders.
- Whether shorts use `getMaxShares` or a separate cap (source uses the same
  `maxShares` field on the stock).
