# UPGRADE_PLAN

## Architecture decisions
- **D1 — Keep the JSON store, extend it** (rule 6: no second database architecture). Add new collections (`otp_challenges`, `tickets`, `notifications`, `coupons`, `wallets`, `wallet_ledger`, `withdrawals`, `payments`, `refunds`, `audit_log`, `pages`) with validators. All money moves happen inside a single `db.transaction([...])` touching every collection involved, so they are all-or-nothing in memory and serialized against concurrent requests.
  - Residual risk: crash between sequential file writes. Mitigation: a startup `reconcile` check (wallet balance == sum of ledger; payments vs orders) and a pre-change backup before migrations. **Recommendation to owner: move to SQLite/PostgreSQL before real money volume.** A migration to SQLite is out of scope unless you confirm the host runs Node >= 22.5.
- **D2 — Dependencies** (cannot install offline): add `nodemailer` and `sharp` to `package.json`, loaded lazily with clear errors/fallbacks. Zarinpal is called through a small adapter over the documented REST v4 API using built-in `fetch`; endpoints and response shapes are written from documentation knowledge and are **unverified against the live docs/SDK** until network access exists. Adapter is isolated so swapping to `zarinpal-node-sdk` is one file.
- **D3 — Money**: integer Toman everywhere; Rial = Toman × 10 only inside the Zarinpal adapter.
- **D4 — Fee basis**: per-product `serviceFeePercent` applied to that line's price after the product discount and after its pro-rata share of any coupon; `round()` per line. Shipping unchanged. (No packaging logic exists in the codebase, so none is touched.)
- **D5 — Coupon vs product discount**: stack; coupon applies to the already-discounted goods subtotal.
- **D6 — Sessions**: 48 h sliding (configurable), idle limit removed/aligned, session id rotated on login.

## Stages (one ZIP each, built only after the stage's tests actually run)
1. Auth & OTP (schema migration, OTP service, Melipayamak + SMTP adapters, 48 h sessions, recovery, audit log) — ZIP 01
2. Tickets & notifications — ZIP 02
3. Wallet, ledger, withdrawals, refund primitive — ZIP 03
4. Zarinpal, coupons, fees, order lifecycle (`unavailable` status + full wallet refund) — ZIP 04
5. Security hardening, image optimization, SEO, editable terms — ZIP 05
6. Integration, regression, docs (Persian setup guide), final complete ZIP — ZIP 06


## Status after Stage 4
| Stage | State |
|---|---|
| 1 Auth & OTP | done, tested (Melipayamak/SMTP unverified with real services) |
| 2 Tickets & notifications | done, tested |
| 3 Wallet & ledger | done, tested |
| 4 Payments (dynamic gateways, per-gateway fee, Zarinpal adapter, top-up, mixed payment, coupons, product commission, journaled DB commit) | done, tested with mocked provider + real Chromium; real sandbox NOT run |
| 5 Security hardening, image optimization (sharp), SEO (sitemap/robots/meta/schema), owner-editable sanitized terms page | **not started** |
| 6 Integration, regression, final complete ZIP `Zenithx-Final-Complete-Project.zip` | not started |


## Status after Stage 5
Stage 5 done: security review + fixes/tests, owner-editable sanitized Terms page, SEO (robots/sitemap/canonical/OG/JSON-LD/noindex/404), image optimization with sharp (+backfill), login performance measurement and fix. Stage 6 (final regression, remaining docs, `Zenithx-Final-Complete-Project.zip`) not started.


## Status after Stage 6
All six stages delivered (Stage 6 = integration, E2E browser tests, accessibility checks, consolidated docs, final complete ZIP). Remaining work is owner-side verification with real credentials and the SQL migration decision (DEPLOYMENT.md).
