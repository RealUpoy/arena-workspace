# Deployment

## First deployment / upgrade
1. Back up the whole `database/` folder (see BACKUP_AND_RESTORE.md). Stop the server.
2. Upload the project (never overwrite `database/` or `.env` on the server).
3. `npm install` (adds nodemailer and the optional `sharp`; package-lock.json was not regenerated offline - run `npm install` to refresh it and commit the lock file). If the host cannot install sharp the site works without image optimization.
4. Set environment variables (ENVIRONMENT_SETUP.md). Remove old `SESSION_TTL_HOURS=12`.
5. `npm run migrate` (Stage 1 user fields; idempotent). Stage 2-4 collections/fields are created automatically; no other migration is needed.
6. `npm run check-env`, `npm run mail:test you@example.com`.
7. `npm run test:all` (uses a temporary database).
8. `npm start`. Open the admin panel (or set `ZARINPAL_MERCHANT_ID` in env): configure the production gateway (`GATEWAY_CONFIGURATION_FA.md`), test, activate.
9. Run a small **production** test purchase (e.g. 1,000 Toman) and verify the callback & `npm run reconcile`.
10. `npm run reconcile` after the first real payments.
11. `npm run images:backfill` (server stopped) to build AVIF/WebP variants for existing product images (originals untouched).
12. Set `PUBLIC_URL`, register `sitemap.xml` in Search Console (docs/SEO_AND_SEARCH_CONSOLE.md).

## Rollback
Stop the server, restore `database/` from the pre-deploy backup, redeploy the previous code. New collections are ignored by old code. Note: orders created with the new code contain extra fields; old code ignores them.

## Single instance only
The JSON store uses a lock file and in-process transactions: run exactly one instance.

## Database roadmap (recommended before real volume)
* Target: SQLite (single host, Node >= 22.5 `node:sqlite` or `better-sqlite3`) or PostgreSQL (multiple instances).
* Steps: (1) freeze writes, backup; (2) create tables mirroring the collections with unique constraints (ledger `ref` and `idempotencyKey`, payments `ref` and `authority`, coupons `code`, gateways) and foreign keys; (3) import JSON with a script that re-validates with `src/schemas.js` and runs `reconcile`; (4) replace `db.transaction` internals by a real SQL transaction keeping the same `transaction(names, fn)` signature so services are unchanged; (5) run all suites; (6) keep JSON as read-only backup for 30 days.
