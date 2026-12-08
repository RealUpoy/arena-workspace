'use strict';
/*
  راه‌اندازی خودکار «بار اول» برای هاست‌های ابری که ترمینال تعاملی ندارند.
  اگر OWNER_INITIAL_PASSWORD تنظیم شده باشد و حساب owner هنوز وجود نداشته باشد، همان کاری را می‌کند که «npm run setup» می‌کند:
  حساب owner (owner@example.local) + داده نمونه (مگر SEED_SAMPLE_DATA=false).
  اگر ZARINPAL_MERCHANT_ID تنظیم شده باشد و درگاه فعالی برای زرین‌پال نباشد، یک بار به صورت رمزنگاری‌شده ساخته و فعال می‌شود.
  - اگر owner یا درگاه از قبل وجود داشته باشد، هرگز بازنویسی نمی‌شود.
  - رمز و مرچنت هرگز چاپ یا لاگ نمی‌شوند؛ فقط هش bcrypt / مقدار رمزنگاری‌شده AES-GCM ذخیره می‌شود.
*/
const cfg = require('./config');
const db = require('./db');
const seed = require('./seed');
const { hashPassword } = require('./security');
const { checkOwnerPassword } = require('./prompt');
const { rid, nowIso } = require('./util');
const gateways = require('./services/gateways');

async function autoSetupGateway(log) {
  log = log || console;
  const merchantId = String(process.env.ZARINPAL_MERCHANT_ID || '').trim();
  if (!merchantId) return { created: false, reason: 'no-merchant-id' };
  const exists = db.peek('gateways').some((g) => !g.archived && g.provider === 'zarinpal');
  if (exists) {
    log.warn('⚠ ZARINPAL_MERCHANT_ID هنوز تنظیم است. درگاه زرین‌پال از قبل ساخته شده؛ پس از اطمینان می‌توانید آن را از .env/تنظیمات هاست پاک کنید.');
    return { created: false, reason: 'exists' };
  }
  if (!cfg.GATEWAY_ENCRYPTION_KEY || cfg.GATEWAY_ENCRYPTION_KEY.length < 32) {
    log.warn('⚠ ساخت خودکار درگاه زرین‌پال انجام نشد: GATEWAY_ENCRYPTION_KEY تنظیم نیست یا کوتاه است (حداقل ۳۲ کاراکتر).');
    return { created: false, reason: 'no-encryption-key' };
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId)) {
    log.warn('⚠ ساخت خودکار درگاه زرین‌پال انجام نشد: قالب ZARINPAL_MERCHANT_ID (UUID) نامعتبر است.');
    return { created: false, reason: 'invalid-merchant-id' };
  }
  const mode = process.env.ZARINPAL_MODE === 'sandbox' ? 'sandbox' : 'production';
  const rawName = String(process.env.ZARINPAL_DISPLAY_NAME || 'زرین‌پال').trim().slice(0, 60);
  const displayName = rawName.length >= 2 ? rawName : 'زرین‌پال';
  const feeRaw = Number(process.env.ZARINPAL_FEE_PERCENT);
  const feePercent = Number.isFinite(feeRaw) && feeRaw >= 0 && feeRaw <= cfg.GATEWAY_MAX_FEE_PERCENT
    ? Math.round(feeRaw * 100) / 100
    : 0;
  try {
    const gw = await gateways.create({
      provider: 'zarinpal',
      displayName,
      description: '',
      mode,
      sortOrder: 10,
      feeEnabled: feePercent > 0,
      feePercent,
      credentials: { merchantId },
    }, null);
    await gateways.setActive(gw.id, true, null);
    log.log(`✔ درگاه پرداخت زرین‌پال (${gw.mode === 'sandbox' ? 'sandbox' : 'production'}) ساخته و فعال شد.`);
    log.warn('⚠ پس از اطمینان می‌توانید ZARINPAL_MERCHANT_ID را از .env پاک کنید؛ مدیریت بعدی از پنل ادمین انجام می‌شود.');
    return { created: true, id: gw.id };
  } catch (e) {
    log.warn('⚠ ساخت خودکار درگاه زرین‌پال ناموفق بود: ' + (e && e.message ? e.message : 'خطای نامشخص'));
    return { created: false, reason: 'error' };
  }
}

async function autoSetup(log) {
  log = log || console;
  const pw = process.env.OWNER_INITIAL_PASSWORD;
  const exists = db.peek('users').some((u) => u.email === cfg.OWNER_EMAIL);
  if (exists) {
    if (pw) log.warn('⚠ OWNER_INITIAL_PASSWORD هنوز تنظیم است. حساب owner ساخته شده؛ این مقدار را از .env/تنظیمات هاست پاک کنید.');
    await autoSetupGateway(log);
    return { created: false, reason: 'exists' };
  }
  if (!pw) {
    await autoSetupGateway(log);
    log.warn('⚠ هنوز حساب owner ساخته نشده است. OWNER_INITIAL_PASSWORD را تنظیم کنید و سرور را دوباره اجرا کنید، یا «npm run setup» را بزنید.');
    return { created: false, reason: 'no-password' };
  }
  const bad = checkOwnerPassword(pw);
  if (bad) {
    await autoSetupGateway(log);
    log.error('خطا در OWNER_INITIAL_PASSWORD: ' + bad);
    return { created: false, reason: 'invalid-password' };
  }
  const passwordHash = await hashPassword(pw);
  await db.transaction(['users'], (d) => {
    if (d.users.some((u) => u.email === cfg.OWNER_EMAIL)) return;
    const t = nowIso();
    d.users.push({ id: rid('u'), name: cfg.OWNER_NAME, email: cfg.OWNER_EMAIL, phone: '', city: '', address: '', postalCode: '', passwordHash, role: 'owner', active: true, createdAt: t, updatedAt: t, lastLoginAt: null });
  });
  let seeded = 0;
  if (process.env.SEED_SAMPLE_DATA !== 'false') seeded = await seed.seedCatalog();
  await autoSetupGateway(log);
  log.log(`✔ حساب owner ساخته شد (${cfg.OWNER_EMAIL})` + (seeded ? ` و ${seeded} محصول نمونه اضافه شد.` : '.'));
  log.warn('⚠ حالا OWNER_INITIAL_PASSWORD را از .env/تنظیمات هاست پاک کنید و سرویس را ری‌استارت کنید.');
  return { created: true, seeded };
}

module.exports = { autoSetup, autoSetupGateway };
