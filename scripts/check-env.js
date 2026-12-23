'use strict';
// npm run check-env — فقط «نام» متغیرهای تنظیم‌نشده را گزارش می‌کند؛ هیچ مقداری چاپ نمی‌شود.
const cfg = require('../src/config');
const sms = require('../src/services/sms');
const mail = require('../src/services/mail');

const E = process.env;
const smsReady = sms.isConfigured();
const mailReady = mail.isConfigured();

const groups = [
  ['پایه', [['NODE_ENV', 1], ['PUBLIC_URL', cfg.IS_PROD], ['TRUST_PROXY', 0], ['OWNER_INITIAL_PASSWORD', 0]]],
  ['OTP', [['OTP_HMAC_SECRET', cfg.IS_PROD]]],
  ['پیامک Melipayamak (حالت: ' + cfg.MELIPAYAMAK_MODE + ')', cfg.MELIPAYAMAK_MODE === 'pattern' ? [['MELIPAYAMAK_API_TOKEN', 1], ['MELIPAYAMAK_PATTERN_ID', 1]] : [['MELIPAYAMAK_OTP_URL', 1], ['MELIPAYAMAK_API_TOKEN', 1]]],
  ['ایمیل SMTP (اختیاری در صورت فعال بودن پیامک)', [['SMTP_HOST', 0], ['SMTP_USER', 0], ['SMTP_PASSWORD', smsReady ? 0 : 1], ['SMTP_FROM_EMAIL', 0]]],
  ['درگاه‌های پرداخت (یا از پنل مدیریت یا یک‌بار هنگام راه‌اندازی با ZARINPAL_MERCHANT_ID)', [['GATEWAY_ENCRYPTION_KEY', 1], ['PUBLIC_URL', 1], ['ZARINPAL_MERCHANT_ID', 0]]],
];
let bad = 0;
for (const [g, vars] of groups) {
  console.log(g);
  for (const [k, req] of vars) {
    const has = !!E[k];
    if (req && !has) bad++;
    let note = '';
    if (!has) {
      if (k === 'SMTP_PASSWORD' && !req) note = ' — اختیاری (ورود با ایمیل غیرفعال؛ پیامک فعال است)';
      else note = req ? ' — تنظیم نشده' : ' — اختیاری';
    }
    console.log(`  ${has ? '✔' : req ? '✘' : '·'} ${k}${note}`);
  }
}
if (!smsReady && !mailReady) { bad++; console.log('  ✘ هیچ کانال OTP (پیامک یا ایمیل) کامل نیست.'); }
if (cfg.OTP_HMAC_SECRET && cfg.OTP_HMAC_SECRET.length < 16) { bad++; console.log('  ✘ OTP_HMAC_SECRET کوتاه است (حداقل ۱۶ کاراکتر)'); }
if (cfg.IS_PROD && !cfg.SECURE_COOKIES) console.log('  ⚠ COOKIE_SECURE=false در production (فقط برای اجرای موقت روی HTTP)');
if (cfg.GATEWAY_ENCRYPTION_KEY && cfg.GATEWAY_ENCRYPTION_KEY.length < 32) { bad++; console.log('  ✘ GATEWAY_ENCRYPTION_KEY کوتاه است (حداقل ۳۲ کاراکتر؛ openssl rand -base64 48)'); }
if (cfg.PUBLIC_URL && !/^https:\/\//.test(cfg.PUBLIC_URL) && cfg.IS_PROD) console.log('  ⚠ PUBLIC_URL باید https باشد (آدرس بازگشت درگاه)');
console.log(`SESSION_TTL_HOURS = ${cfg.SESSION_TTL_HOURS} (پیش‌فرض ۴۸)`);
process.exit(bad ? 1 : 0);
