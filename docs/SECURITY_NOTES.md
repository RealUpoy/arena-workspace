# SECURITY_NOTES
## Baseline (existing, preserved)
CSP without inline scripts, Origin check + CSRF token, hashed session tokens, server-side pricing, ownership check on orders (404 for others), rate limit on API, bcrypt with dummy compare.
## Gaps to close during upgrade
In-memory login lockout; no audit log; no OTP/anti-enumeration; no per-IP/per-account persistent limits; no payment callback validation; no sanitizer for owner-editable HTML; uploads validated by multer only (no re-encode); no sitemap/robots/noindex rules for private pages.
## Rules
Never log OTPs/tokens/passwords; secrets only in environment; real `.env` never packaged.


# Stage 4 review (payments)
Implemented / tested (see tests in scripts/test-stage4.js, browser test):
* **Credential exposure**: AES-256-GCM at rest, AAD-bound; never returned by any API (admin view = last 4 chars only); not in audit log, notifications, logs, error messages (tests grep data files and responses for the raw merchant id). Public checkout list has no secrets. Missing key => 503, nothing stored.
* **RBAC**: gateways, coupons, payments, wallet admin = owner only; customers/admins get 403 (tested). Callback is the only public payment route.
* **Callback forgery / replay**: ref + authority must match; `Status` ignored; outcome decided by server-side verify with the stored amount; terminal states and ledger keys are idempotent; 6 concurrent callbacks => one finalization.
* **Amount manipulation**: all amounts server-side from one function; client fee/total/percent ignored; explicit wallet amount above allowance rejected.
* **Race conditions**: order creation, coupon use, wallet hold, ledger, finalization are single serialized transactions (coupon cap test: 5 concurrent -> 1 success; wallet holds never exceed balance).
* **Crash consistency**: journaled multi-file commit with roll-forward recovery (test-stage4-db.js). Residual: power loss on filesystems without durable directory fsync.
* **CSRF/session/CSP**: unchanged and verified by the real-browser run (CSP `script-src 'self'` blocked eval-based test code, confirming it is active).
* **Open items**: no rate limit specific to the callback route beyond the global API limiter; no webhook signature (Zarinpal redirect flow has none); no automated dependency audit (no network); XSS review of owner-editable terms page is Stage 5; image upload hardening is Stage 5.


# Stage 5 security review (results)
Tests: `scripts/test-stage5.js` (38, integration), `scripts/browser-stage5.py` (24, real Chromium). Findings and status:
| Area | Finding / check | Status |
|---|---|---|
| Stored XSS (owner-editable terms) | HTML is never stored/rendered; markup -> allowlisted block tree; links allowlist (http/https/mailto/tel/relative); rendered with `createElement/textContent` | Implemented + unit + browser tested |
| DOM XSS | Static scan: no `innerHTML/outerHTML/insertAdjacentHTML/document.write/eval/new Function/setTimeout(string)` in `assets/js`; found 1 (`icons.js`, constant sprite) -> replaced by `DOMParser` | Fixed + test guards it |
| Inline script/handlers | No inline `<script>`/`on*=`/`javascript:` in any `.html` (CSP `script-src 'self'`) | Tested |
| XSS in SEO output | Meta escaped; JSON-LD escapes `< > & U+2028/9`; product name `</script><img onerror>` tested | Tested |
| Reflected/stored XSS in UI | product name, ticket subject/body, terms with payloads: no injected elements/executions/dialogs in shop and admin | Browser tested |
| RBAC | Every `/api/admin/**` route enumerated from source (>=45): anonymous 401, customer 403; admin (non-owner) 403 on owner-only money/config routes | Tested |
| CSRF | Every mutating admin route + key user routes rejected without/with wrong token; cross-origin POST rejected | Tested |
| IDOR | Order/ticket/notification/withdrawal/payment of another user -> 404; found+fixed: ticket reply validated body before ownership (400 vs 404 leak) | Fixed + tested |
| CORS | No `Access-Control-Allow-Origin` for foreign origins (GET and preflight) | Tested |
| Headers | CSP (no unsafe-inline/eval for scripts, frame-ancestors none, object-src none), nosniff, no X-Powered-By, Referrer-Policy, **Permissions-Policy added**, `/uploads` served with CSP `sandbox` | Tested |
| Rate limits | Added per-user/IP limits: checkout quote (coupon guessing), payments/callback, top-up (tested: 429) | Tested |
| Uploads | magic-byte sniffing, mime/extension mismatch, SVG/HTML/PHP/GIF rejected, decompression-bomb guard, random names, size cap, re-encode strips EXIF/payload | Tested (real sharp) |
| Prototype pollution / odd bodies | `__proto__`/`constructor` payloads on 7 endpoints: no 5xx, prototype clean; wrong content-types handled | Tested |
| Error leakage | Malformed JSON -> 400, oversized -> 4xx, forced internal error -> generic `INTERNAL` without stack/path/secrets | Tested |
| SQL injection | Not applicable (no SQL; JSON store with allowlisted fields) | By design |
| Session fixation/theft, OTP brute force, enumeration | Stage 1 tests (rotation on login, HttpOnly/SameSite, persistent limits, uniform responses) | Tested earlier |
| Payment/wallet manipulation | Stage 3-4 tests (server-side amounts, idempotency, concurrency, forged callbacks) | Tested earlier |
**Not covered / open:** no dependency vulnerability audit (`npm audit` needs network); no penetration test or fuzzing beyond the above; audit-log viewer UI absent (API only: `GET /api/admin/audit`); routine logins are not audit-logged (performance decision, see PERFORMANCE.md); `Strict-Transport-Security` only when `COOKIE_SECURE`/production behind HTTPS; the callback route has only the generic sensitive-route limiter; no WAF/DoS protection beyond express-rate-limit (in-memory, per instance).


# Stage 6 additions
* In-site notifications for account-security events (password change, logout-all, contact verification, admin session revoke/recovery/temporary password); notification text is generic (no codes/passwords/amounts).
* Fixed data-integrity bug: stored text (tracking refs, names, notes) was passed through a search-oriented normalizer (lowercased, ZWNJ removed). Now `ftext()` preserves case/ZWNJ; regression test in `test-stage6.js`.
* Owner-only tabs added: payments/refunds, audit viewer (read-only), notifications; admin (non-owner) gets 403 on all of them (tested).
* Browser E2E found no console/CSP violations across the tested flows.
