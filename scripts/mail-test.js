'use strict';
// npm run mail:test [ایمیل مقصد] — اتصال SMTP را بررسی می‌کند (و در صورت دادن مقصد یک ایمیل آزمایشی می‌فرستد). رمز هرگز چاپ نمی‌شود.
const mail = require('../src/services/mail');
(async () => {
  try {
    await mail.verifyConnection(); console.log('✔ اتصال و احراز هویت SMTP موفق بود.');
    const to = process.argv[2];
    if (to) { await mail.sendMail({ to, subject: 'آزمایش ایمیل Zenithx', title: 'آزمایش ایمیل', lines: ['اگر این پیام را می‌بینید، تنظیمات SMTP درست است.'] }); console.log('✔ ایمیل آزمایشی ارسال شد.'); }
  } catch (e) { console.error('✘ ' + (e.code || 'ERROR') + ': ' + e.message); process.exit(1); }
})();
