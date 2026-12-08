# Adding a new payment provider

1. Read the provider's official API documentation. Do not guess field names/codes.
2. Create `src/gateways/<provider>.js` exporting:
```js
module.exports = {
  // returns { authority, redirectUrl }  (authority = provider's unique id for this payment)
  async createPayment({ credentials, mode, amountToman, callbackUrl, description, user }) {},
  // returns { status: 'verified'|'already_verified'|'failed'|'transient_error', refId?, cardPan?, code? }
  //   transient_error = network/5xx/timeouts: the outcome is UNKNOWN, never treat it as failure or success.
  async verifyPayment({ credentials, mode, authority, amountToman }) {},
  async inquirePayment({ credentials, mode, authority }) {},   // optional
  async testConfig({ credentials, mode }) {},                  // returns { ok, message } (never include secrets)
  supportsRefund: false,                                       // true ONLY if the provider officially supports refunds
};
```
Rules: convert currency only with `tomanToRial` from `./currency`; use HTTPS with a timeout; validate every response field before trusting it; never log credentials or full provider responses; accept an injectable `fetch` (see `setFetch` in `zarinpal.js`) so tests can mock it.
3. Register it in `src/gateways/registry.js`: set `adapter`, `modes`, `minAmountToman`, and `fields` (key, label, `secret`, `required`, `pattern`, `help`). The admin form is generated from `fields`.
4. Nothing else changes: checkout, quote, wallet, order and ledger code are provider-independent.
5. Tests: copy the mock pattern from `scripts/test-stage4.js` (request ok/fail/5xx, verify ok/100 vs 101, forged callback, amount mismatch, network error). Mark them "mocked" in output. A real sandbox test must be run and reported separately.
6. A provider whose flow is not "redirect + verify" (e.g. BNPL with eligibility/limit APIs, or webhooks) needs the interface extended first; do this deliberately and document it here.
