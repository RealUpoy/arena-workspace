'use strict';
// npm run setup — ساخت پوشه‌ها و فایل‌های دیتابیس، داده نمونه، حساب owner و درگاه پرداخت (فقط اگر وجود نداشته باشد)
const fs = require('fs');
const cfg = require('../src/config');
const db = require('../src/db');
const seed = require('../src/seed');
const { hashPassword } = require('../src/security');
const { askHidden, checkOwnerPassword } = require('../src/prompt');
const { rid, nowIso } = require('../src/util');
const { autoSetupGateway } = require('../src/bootstrap');

(async () => {
  console.log('پوشه پروژه:', cfg.ROOT);
  if (process.platform === 'win32' && !cfg.ROOT.toUpperCase().startsWith('E:\\CLAUDE WEB')) console.warn('هشدار: پروژه در E:\\CLAUDE WEB نیست.');
  try { fs.accessSync(cfg.ROOT, fs.constants.W_OK); } catch { console.error('خطا: روی این پوشه دسترسی نوشتن ندارید. دسترسی/درایو را بررسی کنید.'); process.exit(1); }
  const running = db.serverRunning();
  if (running) { console.error(`خطا: سرور (pid ${running}) در حال اجراست. ابتدا آن را متوقف کنید و دوباره setup را اجرا کنید.`); process.exit(1); }

  await db.init();
  if (process.env.SEED_SAMPLE_DATA !== 'false') {
    const added = await seed.seedCatalog();
    console.log(added ? `✔ داده نمونه ساخته شد (${added} محصول).` : '✔ دسته‌ها/محصولات از قبل وجود دارند؛ تغییری داده نشد.');
  } else {
    seed.ensureAssets();
    console.log('· ساخت داده نمونه غیرفعال است (SEED_SAMPLE_DATA=false).');
  }

  const existing = db.peek('users').find((u) => u.email === cfg.OWNER_EMAIL);
  if (existing) {
    console.log(`✔ حساب owner (${cfg.OWNER_EMAIL}) از قبل وجود دارد؛ رمز و نقش آن تغییری نکرد.`);
  } else {
    let pw = process.env.OWNER_INITIAL_PASSWORD;
    if (!pw) {
      if (!process.stdin.isTTY) { console.error('خطا: OWNER_INITIAL_PASSWORD در .env تنظیم نشده و ترمینال تعاملی نیست.'); process.exit(1); }
      pw = await askHidden('رمز اولیه owner را وارد کنید (حداقل ۱۰ کاراکتر، حرف و عدد): ');
      const again = await askHidden('تکرار رمز: ');
      if (pw !== again) { console.error('رمزها یکسان نیستند.'); process.exit(1); }
    }
    const bad = checkOwnerPassword(pw);
    if (bad) { console.error('خطا: ' + bad); process.exit(1); }
    const passwordHash = await hashPassword(pw);
    await db.transaction(['users'], (d) => {
      const t = nowIso();
      d.users.push({ id: rid('u'), name: cfg.OWNER_NAME, email: cfg.OWNER_EMAIL, phone: '', city: '', address: '', postalCode: '', passwordHash, role: 'owner', active: true, createdAt: t, updatedAt: t, lastLoginAt: null });
    });
    console.log(`✔ حساب owner ساخته شد: ${cfg.OWNER_EMAIL}`);
    if (process.env.OWNER_INITIAL_PASSWORD) console.log('⚠ خط OWNER_INITIAL_PASSWORD را از فایل .env پاک کنید.');
  }
  await autoSetupGateway(console);
  console.log('\nگام بعد: npm start  →  http://localhost:' + cfg.PORT);
})().catch((e) => { console.error('خطا:', e.message); process.exit(1); });
