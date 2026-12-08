'use strict';
// مهاجرت ۰۰۱ (احراز هویت): افزودن فیلدهای تأیید/رمز موقت به کاربران موجود. غیرمخرب، idempotent، با پشتیبان قبل از تغییر.
// اجرا: node scripts/migrate-001-auth.js   (سرور باید خاموش باشد)
// بازگشت: فایل پشتیبان database/backups/users.<stamp>_pre-migrate-001.json را جایگزین database/users.json کنید.
const db = require('../src/db');
(async () => {
  if (db.serverRunning()) { console.error('ابتدا سرور را خاموش کنید.'); process.exit(1); }
  await db.init();
  const need = db.peek('users').filter((u) => u.emailVerified === undefined || u.phoneVerified === undefined || u.mustChangePassword === undefined);
  if (!need.length) { console.log('✔ چیزی برای مهاجرت نیست (قبلاً انجام شده).'); return; }
  const stamp = await db.backup(['users'], 'pre-migrate-001');
  let n = 0;
  await db.transaction(['users'], (d) => {
    for (const u of d.users) {
      if (u.emailVerified === undefined) u.emailVerified = false; // ایمیل‌های قدیمی هرگز تأییدشده فرض نمی‌شوند
      if (u.phoneVerified === undefined) u.phoneVerified = false; // شماره قدیمی تا تأیید با OTP شرط خرید را برآورده نمی‌کند
      if (u.mustChangePassword === undefined) u.mustChangePassword = false;
      n++;
    }
  });
  console.log(`✔ ${n} کاربر به‌روزرسانی شد. پشتیبان: users.${stamp}.json`);
  console.log('ℹ مشتریان قدیمی باید شماره موبایل خود را یک‌بار با کد تأیید کنند تا بتوانند خرید کنند.');
})().catch((e) => { console.error('خطا:', e.message); process.exit(1); });
