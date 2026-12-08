# PROGRESS (final checkpoint: end of Stage 6)

All six stages are implemented. See `docs/FINAL_REPORT.md` for the report and `docs/TESTING.md` for how to run tests.

## Stage 6 additions (evidence)
* Admin: payments + refunds tab, audit-log viewer, notifications management, wallet/balance in user details (owner only). `scripts/test-stage6.js` 7/7.
* Security-event in-site notifications (password changed, logout-all, contact verified, admin revoke/recover/temporary password).
* **Bug found by the E2E browser run and fixed:** the search normalizer `fa()` was applied to stored text, lowercasing bank tracking codes and stripping ZWNJ from holder names/notes/notifications; new `ftext()` keeps case and ZWNJ (regression test added).
* `index.js` (a hosting "hello world" leftover that could be the host's default entry) now starts the real server; unused `auth-pages.js` removed; README/TESTING rewritten; Persian end-to-end setup guide `docs/SETUP_GUIDE_FA.md`.
* Real-Chromium end-to-end (`scripts/browser-stage6.py`, 29 checks): OTP registration (3 steps) and login, cookie flags/48 h, checkout blocked without verified mobile then verification, tickets user<->admin with notifications and badge, wallet withdrawal (validation, owner completion), wallet payment, "product unavailable" refund banner and balance, owner revoke-sessions, audit/payments tabs, automated accessibility (20 pages: lang/dir/viewport/main/h1/alt/labels/names/unique ids), 375 px overflow, text contrast sample, keyboard focus.

## Post-release hotfix (SMS)
First real deployment: Melipayamak's OTP web service rejected requests with "requires configuration and admin approval" (an approved pattern is needed). Added `MELIPAYAMAK_MODE=pattern` (app-generated code sent through an approved pattern; endpoint/body overridable by env) and provider failure reason in logs (sanitized). `scripts/test-sms.js` 11/11 with a mocked fetch. Still unverified against the real Melipayamak pattern endpoint.

## SMS follow-up
After the owner activated and configured the Melipayamak OTP service (length 6, text, dedicated line), the console's own API reference confirmed the existing `otp` mode request/response shape (`POST /api/send/otp/{token}` body `{to}` -> `{code,status}`). Recommended mode is `otp` again; OTP code length accepted widened to 4-10 digits (the console's sample shows a 10-digit code). Still not verified against the live service.

## Final test totals
Node: selftest 40, stage1 31, stage2 23, stage3 29, stage4 53 (mocked Zarinpal), db-crash 6, stage5 38, stage6 7 = **227 / 0 failures**. Browser (real Chromium): stage4 25, stage5 24, stage6 29 = **78 / 0 failures**, no console/CSP errors.

## Not verified (unchanged, see FINAL_REPORT.md section 3 and 7)
Real Zarinpal sandbox/production, Melipayamak, SMTP delivery, Google tools, host install of sharp, Firefox/Safari, screen readers, load, penetration test, `npm audit`.

## Next actions (owner)
Follow `docs/SETUP_GUIDE_FA.md`; run the real sandbox procedure; then decide on SQL migration before real volume.
