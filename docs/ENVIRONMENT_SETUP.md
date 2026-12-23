# Environment variables

Secrets live ONLY in the hosting environment (never in the repo/ZIP). `npm run check-env` lists missing names without printing values.

| Variable | Required | Purpose |
|---|---|---|
| NODE_ENV, HOST, PORT, TRUST_PROXY, COOKIE_SECURE, DATA_DIR | per host | existing app settings |
| PUBLIC_URL | **yes (https)** | public site URL; payment callback = `{PUBLIC_URL}/api/payments/callback/<ref>` |
| OWNER_INITIAL_PASSWORD | first start | initial owner password (legacy password login for owner/admin) |
| SESSION_TTL_HOURS / SESSION_IDLE_MINUTES / SESSION_ABSOLUTE_MAX_DAYS | no | defaults 48 / 2880 / 30 (remove old 12 h values from your host settings) |
| OTP_HMAC_SECRET | **yes (prod)** | >=16 random chars; HMAC key for OTP storage |
| OTP_TTL_SECONDS, OTP_LENGTH, OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SECONDS, OTP_MAX_PER_TARGET_PER_HOUR, OTP_MAX_PER_IP_PER_HOUR | no | OTP tuning |
| MELIPAYAMAK_OTP_URL, MELIPAYAMAK_API_TOKEN | for SMS | Melipayamak OTP adapter (not verified against the real service) |
| SMTP_HOST=smtp.example.com, SMTP_PORT=587, SMTP_SECURE=false, SMTP_REQUIRE_TLS=true, SMTP_USER=info@example.com, SMTP_PASSWORD, SMTP_FROM_EMAIL, SMTP_FROM_NAME | for email | STARTTLS SMTP |
| **GATEWAY_ENCRYPTION_KEY** | **yes** | >=32 random chars; encrypts gateway credentials at rest (AES-256-GCM). Back it up safely. |
| ZARINPAL_MERCHANT_ID | no | Optional 36-char ZarinPal merchant ID; auto-syncs & activates production ZarinPal (`zarinpal-node-sdk`) on startup |
| PAYMENT_EXPIRY_MINUTES | no (30) | age after which a pending payment is verified/expired by the sweeper |
| GATEWAY_MAX_FEE_PERCENT | no (50) | upper bound accepted for a gateway fee |
| WALLET_MIN_WITHDRAWAL, WALLET_MAX_PENDING_WITHDRAWALS | no | wallet withdrawal limits |

Gateway credentials (merchant IDs etc.) are NOT environment variables: the owner enters them in the admin panel (see `GATEWAY_CONFIGURATION_FA.md`).
| GOOGLE_SITE_VERIFICATION | no | Search Console meta-tag token (content value only) |
| GOOGLE_VERIFICATION_FILE | no | Search Console HTML-file name (e.g. `google1234abcd5678efgh.html`) |
| SENSITIVE_ROUTE_LIMIT | no (60/min) | per-user/IP limit for checkout quote and payment routes |
| MELIPAYAMAK_MODE | no (`otp`) | `pattern` = app generates the code and sends via an approved Melipayamak pattern (recommended when the OTP service says "requires admin configuration/approval"); `otp` = Melipayamak OTP service |
| MELIPAYAMAK_PATTERN_ID | pattern mode | numeric bodyId of the approved pattern (one variable = the code) |
| MELIPAYAMAK_PATTERN_URL / MELIPAYAMAK_PATTERN_BODY | no | override endpoint (default `https://console.melipayamak.com/api/send/shared/{token}`) / JSON body template with `{bodyId}` `{to}` `{code}` |
