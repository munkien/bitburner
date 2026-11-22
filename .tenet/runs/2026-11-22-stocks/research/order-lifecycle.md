# Order lifecycle — v3.0.1 (research addendum)

Researched 2026-11-22 from `/tmp/opencode/bitburner-src-3.0.1`
(`src/StockMarket/StockMarket.ts`, `src/StockMarket/OrderProcessing.tsx`).
Confidence: `[scanned-not-verified]` — source-verified, not yet exercised live.

## Placement

- `placeOrder(symbol, shares, price, type, position)` appends the order to the
  per-symbol order book and **immediately processes it**. A marketable limit order
  therefore fills in the same call.
- `cancelOrder` matches an order by exact `(shares, price, type, position)` when
  not passed an `Order` object.
- `getOrders()` returns `{shares, price, type, position}` per symbol. **There is no
  timestamp or order id** (`StockOrder` in the v3.0.1 definitions has exactly
  those four fields).

## Fill rules (`processOrders`)

| Type | Long fills when | Short fills when |
|---|---|---|
| `LimitBuy` | `stock.price <= order.price` | `stock.price >= order.price` |
| `LimitSell` | `stock.price >= order.price` | `stock.price <= order.price` |
| `StopBuy` | `stock.price >= order.price` | `stock.price <= order.price` |
| `StopSell` | `stock.price <= order.price` | `stock.price >= order.price` |

- A fill calls the normal `buyStock`/`sellStock`/`shortStock`/`sellShort`, so it
  executes at the **current market price**, not at the limit price, and pays the
  normal commission ($100k).
- Orders persist until filled or cancelled; there is no automatic expiry.
- Because `getOrders` has no timestamp, an order's age must be tracked by the
  caller. Our ledger therefore stores the orders we submitted with
  `submittedAt` and reconciles that list against `getOrders` each cycle.

## Implications for A9

- **Entry limits:** a long limit at `bid × (1 − limitOffsetFraction)` (and a short
  limit at `ask × (1 + limitOffsetFraction)`) will not fill immediately when the
  offset is non-zero; it waits for the price to cross. This is a maker-style
  entry and must be cancelled if stale.
- **Exits never use limit orders:** closing must not wait for a fill.
- **Stale cancellation** is our policy (2 stock updates), implemented from the
  ledger's `submittedAt`, not from `getOrders`.
- **Commission is charged per fill**, so a limit entry that fills after several
  cycles costs the same as a market order; the edge filter must still clear it.
