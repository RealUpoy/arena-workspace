'use strict';
/*
  سرور فروشگاه — Express + دیتابیس JSON محلی (فقط توسعه/نمونه اولیه).
  اجرا: npm start     آدرس: http://localhost:3000
*/
const cfg = require('./src/config');
const db = require('./src/db');

async function main() {
  const major = parseInt(process.versions.node, 10);
  if (major < 16) { console.error(`خطا: نسخه Node.js شما ${process.version} است؛ حداقل نسخه ۱۶ (ترجیحاً ۱۸ یا بالاتر) لازم است.`); process.exit(1); }
  db.acquireLock();
  await db.init();
  await require('./src/bootstrap').autoSetup(console); // اگر OWNER_INITIAL_PASSWORD تنظیم باشد و owner نباشد، می‌سازد

  await require('./src/services/images').loadManifests();
  // مغایرت‌گیری کیف پول هنگام راه‌اندازی: ناهماهنگی فقط هشدار می‌دهد (چیزی خودکار تغییر نمی‌کند)
  try {
    const rec = require('./src/services/wallet').reconcile(db.peek('wallets'), db.peek('wallet_ledger'));
    if (!rec.ok) console.error('⚠ مغایرت کیف پول با دفتر کل! موارد:', rec.problems.length, '— scripts/reconcile-wallets.js را اجرا کنید.');
  } catch (e) { console.error('reconcile wallet failed:', e.message); }
  const app = require('./src/app').buildApp();

  // جاروکننده پرداخت‌های معلق (هر دقیقه): پرداخت‌های منقضی را تأیید/لغو می‌کند، رزرو کیف پول و انبار را آزاد می‌کند
  const sweeper = setInterval(() => { require('./src/services/payments').sweep().catch((e) => console.error('[payments] sweep:', e.message)); }, 60e3);
  sweeper.unref();
  const server = app.listen(cfg.PORT, cfg.HOST, () => {
    console.log(`\n✔ سرور آماده است — گوش‌دادن روی ${cfg.HOST}:${cfg.PORT} (Node ${process.version}, ${cfg.IS_PROD ? 'production' : 'development'})`);
    if (cfg.PUBLIC_URL) console.log(`  آدرس عمومی: ${cfg.PUBLIC_URL}`);
    else if (cfg.HOST === '127.0.0.1') console.log(`  آدرس محلی: http://localhost:${cfg.PORT}`);
    if (cfg.HOST === '127.0.0.1') console.warn('⚠ HOST=127.0.0.1 یعنی سرور فقط از همین دستگاه در دسترس است. روی هاست ابری/سرور HOST=0.0.0.0 بگذارید.');
    else if (cfg.HOST === '0.0.0.0') console.warn('ℹ سرور روی همه رابط‌های شبکه گوش می‌دهد. HTTPS ندارد؛ برای انتشار عمومی پشت HTTPS قرار دهید.');
    if (cfg.IS_PROD && !cfg.SECURE_COOKIES) console.warn('⚠ کوکی Secure خاموش است (COOKIE_SECURE=false)؛ فقط برای اجرای موقت روی HTTP. با HTTPS آن را حذف کنید.');
    if (cfg.IS_PROD && cfg.DEV_SIMULATED_PAYMENT) console.warn('⚠ پرداخت آزمایشی در production روشن است: سفارش‌ها ثبت می‌شوند ولی هیچ پولی دریافت نمی‌شود (فقط دمو).');
  });
  server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `خطا: پورت ${cfg.PORT} در حال استفاده است (PORT را در .env عوض کنید).` : e.message); db.releaseLock(); process.exit(1); });

  const stop = async () => {
    server.close();
    try { await db.idle(); } finally { db.releaseLock(); process.exit(0); }
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  process.on('exit', () => db.releaseLock());
}

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e && e.message));
main().catch((e) => { console.error('خطا در راه‌اندازی:', e.message); db.releaseLock(); process.exit(1); });
