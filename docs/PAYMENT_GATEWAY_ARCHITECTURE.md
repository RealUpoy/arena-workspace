# Payment gateway architecture (Stage 4)

## Components
| Layer | File | Role |
|---|---|---|
| Provider adapters | `src/gateways/zarinpal.js` (+ future files) | ALL provider-specific HTTP/format code. Only place that knows a provider's URLs, field names, response codes. |
| Registry | `src/gateways/registry.js` | Lists providers, their credential schema, `adapter` (null = unsupported). |
| Currency / fee math | `src/gateways/currency.js` | The ONLY Toman<->Rial conversion (`tomanToRial`, x10) and the ONLY fee rounding (`feeAmount`, half-up on integer basis points). |
| Credential vault | `src/gateways/crypto.js` | AES-256-GCM, key = `GATEWAY_ENCRYPTION_KEY`, AAD = `gatewayId:field`. |
| Gateway store | `src/services/gateways.js` | CRUD, validation, status (`active/inactive/needs_configuration/unsupported/archived`), masked admin view, public checkout list, `runtime()` (decrypts for the adapter only). |
| Quote | `src/services/checkout.js` | Single source of truth for every amount (used by `/api/checkout/quote` AND order creation). |
| Payment lifecycle | `src/services/payments.js` | Create record, redirect, verify, finalize success/failure, sweeper. Provider-independent. |
| Wallet / ledger | `src/services/wallet.js` | Stage 3 ledger + new `checkoutHold/Settle/Release`. |
| Routes | `routes/admin-gateways.js` (owner), `routes/payments.js` (callback), `routes/checkout.js`, `routes/wallet.js` (top-up), `routes/orders.js` | |

## Amount rules (all integer Toman)
```
goodsNet        = subtotal - productDiscount                 (existing product discounts untouched)
couponDiscount  = round(goodsNet * couponPercent)             (coupon applies AFTER product discount)
commission      = sum over lines round((lineNet - lineCouponShare) * productCommissionPercent)
shipping        = existing logic (free-shipping threshold evaluated on goodsNet before coupon)
orderTotal      = goodsNet - couponDiscount + commission + shipping
walletPortion   = min(requested-or-all, walletBalance, orderTotal)
externalBase    = orderTotal - walletPortion
gatewayFee      = round(externalBase * gatewayFeePercent)     <-- ONLY on the external amount
externalTotal   = externalBase + gatewayFee
payable         = orderTotal + gatewayFee
```
* Wallet-only (or wallet covering everything): `externalBase = 0` -> no gateway, **fee 0**.
* Rounding: half-up per computation, integer math on basis points (1% = 100 bps; two decimals allowed). Max fee % = `GATEWAY_MAX_FEE_PERCENT` (default 50).
* Order fields: `total` (= orderTotal, excludes gateway fee), `gatewayFee`, `payableTotal`, `couponDiscount`, `coupon{}`, `serviceFee`, `items[].commission*`, and immutable `paymentSnapshot` (gateway id/provider/name at purchase time, feeBps, feeAmount, walletPortion, externalBase, externalTotal, orderTotal, payable, mode). Later fee/name/commission/coupon edits never alter old orders (tested).
* The client may only send: items, shipping id, coupon code, payment method, gateway id, `useWallet` or an explicit `walletAmount`. Any client-sent fee/total/percent is ignored; an explicit `walletAmount` above what the server allows is rejected.

## Currency
Internal everything = Toman. `tomanToRial(x) = x * 10` is called only inside adapters (e.g. 3,600,000 Toman -> 36,000,000 Rial; tested). Verification sends the stored `externalTotal` (not client data).

## Payment lifecycle
`created -> redirected -> verified | failed | cancelled | expired | uncertain`
1. Order creation (one DB transaction): reserve stock, reserve coupon use, create order (`paymentStatus: pending`), create `payments` record, **hold** the wallet portion (`checkout_hold`).
2. After commit: adapter `createPayment` -> `authority` stored, customer redirected. Adapter failure => payment failed, order cancelled, stock/coupon/wallet hold restored, HTTP 502.
3. Callback `GET /api/payments/callback/:ref?Authority=..&Status=..`: `Status` is ignored as proof. `ref` + `Authority` must match the stored record, then the server calls the adapter `verifyPayment`.
4. `finalizeSuccess` (one transaction, idempotent): wallet hold settled (`checkout_settle`), order `paid` with payment entries (wallet + gateway incl. fee), notification. Top-up: wallet credited with the base amount (idempotency key `topup:<paymentId>`).
5. `finalizeFailure` (one transaction, idempotent): wallet hold released, order `cancelled` + restock + coupon released, no fee recorded.
6. Transient errors (network/5xx) never decide the outcome: payment stays pending; the sweeper (every 60 s) verifies payments older than `PAYMENT_EXPIRY_MINUTES`; >24 h unresolved -> `uncertain` (manual `recheck` by owner).
Replay/duplicate/concurrent callbacks: finalization checks terminal state inside the transaction; ledger keys (`co-settle:`, `co-release:`, `topup:`) are unique; tested with 6 simultaneous callbacks.

## Fees on cancellation / refund / failure (documented policy)
* Failed / cancelled / expired payment: nothing was charged -> no fee is recorded; wallet hold fully released.
* Order cancelled or marked unavailable after payment: **the full paid amount, including the gateway fee, is refunded to the wallet exactly once** (Stage 3 rule "refund the entire eligible amount"). Rationale: the fee is a charge for a payment service tied to an order that is not fulfilled. If you prefer to retain the fee, change `refundOrder` (one place). The original payment records are never modified.
* No money is returned to the bank card automatically: Zarinpal refunds are not implemented (`supportsRefund: false`).
* Orders with a pending payment cannot be cancelled by the user or admin until the payment is resolved (409 `PAYMENT_PENDING`).
* Wallet top-up fee: customer chooses credit X, pays X + fee, wallet receives X.

## Data model additions
`gateways`, `payments`, `coupons`, `coupon_usages` (+ Stage 3 `wallets`, `wallet_ledger`, `withdrawals`). Soft deletion: gateways/coupons are archived, never removed.

## Known limits
* Only Zarinpal has an adapter. Saman Payment, Saman Bank, Torob Pay, Snapp Pay exist only as catalogue entries (status "unsupported", cannot be activated). BNPL providers typically need order/cart/eligibility APIs that this redirect-style interface does not model yet.
* Zarinpal code is written from knowledge of its v4 REST docs and has NOT been run against the real sandbox (no network in the build environment). Mocked API tests and a mocked-provider browser test exist; they are not sandbox tests.
