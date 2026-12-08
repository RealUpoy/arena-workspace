'use strict';
// npm run backup — پشتیبان دستی از فایل‌های دیتابیس در database/backups
const db = require('../src/db');
(async () => {
  await db.init();
  const s = await db.backup(undefined, 'manual');
  console.log('✔ پشتیبان ساخته شد در database/backups با برچسب:', s);
})().catch((e) => { console.error('خطا:', e.message); process.exit(1); });
