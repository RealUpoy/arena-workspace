# UPGRADE_AUDIT — Zenithx.ir (source: shopnemone.zip)

Original archive: `/mnt/user-data/uploads/shopnemone.zip` (1.3 MB, untouched). Working copy: `/home/claude/work/shopnemone`.
Baseline data backup: `/tmp/db-backup-orig` (database/ is byte-identical to the archive; verified with `diff -rq`).

## Actual stack
- Node.js app, Express 4, helmet 7, express-rate-limit 7, multer 2, bcryptjs. No frontend framework: static HTML pages + vanilla JS in `assets/js`, CSS in `assets/css`. RTL Persian UI.
- **Database: local JSON files** (`database/*.json`) loaded in memory; writes go through one serialized queue (`db.transaction`), validated by `src/schemas.js`, written via temp file + atomic rename. Single-process only (pid lock file). Built-in daily backups. The project's own docs call this "development / small prototype only".
- Sessions: server-side `sessions.json`, SHA-256 hashed token in HttpOnly cookie (`__Host-sid` when Secure), per-session CSRF token, rotation on login. Defaults: absolute TTL 12 h, idle 120 min (requirement is 48 h sliding).
- Auth: **email/phone + password (bcrypt)**. No OTP, no Google OAuth present (nothing to remove). Login lockout is in memory.
- Orders: `pending → processing → shipped → delivered`, `cancelled`. Pricing is server-side (`src/pricing.js`): per-product `discountPercent`, shipping methods + free-shipping threshold from `settings.json`. There is **no packaging cost** and **no fee/coupon** logic.
- Payments: `src/payments.js` is a stub. Only `dev_simulated` works (order stays `unpaid`). No gateway, no callback route.
- Missing entirely: OTP, SMTP/SMS, tickets, notifications, coupons, wallet/ledger, withdrawals, refunds, service fees, editable terms (only a one-line `termsText` setting), image optimization, sitemap/robots/SEO metadata, audit log.
- Admin: `admin.html` + `admin-*.js` (products, orders, users, categories, settings, stats).
- Tests: `scripts/selftest.js`. Baseline result: **40 passed / 0 failed** when run without the real `.env` (2 config-default tests fail if the real `.env` is loaded, because it sets `NODE_ENV`/`COOKIE_SECURE`; environmental, not a code bug).
- `index.js` is a leftover hello-world server (not used by `npm start`, which runs `server.js`). Should be removed from the final package.

## Environment limits found
- Node v22.23 locally; package `engines` says >=18. Hosting Node version is unknown.
- **No network from the sandbox** (`npm view` times out). `nodemailer`, `sharp`, `zarinpal-node-sdk` cannot be installed or verified here. Anything depending on them can be written but not executed here.
- `node:sqlite` exists locally (experimental, Node >= 22.5) but is not guaranteed on the host.

## Findings requiring action
1. The uploaded ZIP contains a real `.env` and `node_modules`. Neither will be included in any deliverable. Values were never printed or copied. If `.env` held a real owner password, rotate it.
2. Session policy (12 h / 120 min idle) conflicts with the 48 h requirement.
3. `users` schema requires a non-empty email and password hash; OTP-first accounts (phone-only or email-only) need a schema change + migration.
4. Login lockout counters live in memory (reset on restart, not shared).
5. The JSON store has no true multi-file atomicity: a crash between two file renames could leave e.g. `orders` and a future `wallet_ledger` out of sync. See D1 below.
6. Scripts (`start`) delete the lock file on every start; acceptable only for single-instance hosting.


## Addendum - Stage 4 database decision
Host Node version still unknown (never supplied), no network to verify `node:sqlite` availability on the host. Decision: keep the JSON store, **fix the multi-file atomicity weakness** found in Stage 3 with a write-ahead journal + roll-forward recovery (tested with simulated crashes at three points). Concrete migration plan to SQLite/PostgreSQL: docs/DEPLOYMENT.md "Database roadmap". Do not claim the JSON store is suitable for high volume or multi-instance hosting.
