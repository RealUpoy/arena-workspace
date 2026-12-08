'use strict';
// npm run reset-owner-password — تغییر امن رمز owner (سرور باید خاموش باشد)
const cfg = require('../src/config');
const db = require('../src/db');
const { hashPassword } = require('../src/security');
const { askHidden, checkOwnerPassword } = require('../src/prompt');
const { nowIso } = require('../src/util');

(async () => {
  const running = db.serverRunning();
  if (running) { console.error(`ابتدا سرور (pid ${running}) را متوقف کنید.`); process.exit(1); }
  if (!process.stdin.isTTY) { console.error('این دستور باید در ترمینال تعاملی اجرا شود.'); process.exit(1); }
  await db.init();
  if (!db.peek('users').some((u) => u.email === cfg.OWNER_EMAIL)) { console.error('حساب owner وجود ندارد. ابتدا npm run setup را اجرا کنید.'); process.exit(1); }
  const pw = await askHidden('رمز جدید owner: ');
  const bad = checkOwnerPassword(pw);
  if (bad) { console.error('خطا: ' + bad); process.exit(1); }
  if (pw !== (await askHidden('تکرار رمز: '))) { console.error('رمزها یکسان نیستند.'); process.exit(1); }
  const hash = await hashPassword(pw);
  await db.transaction(['users', 'sessions'], (d) => {
    const u = d.users.find((x) => x.email === cfg.OWNER_EMAIL);
    u.passwordHash = hash; u.updatedAt = nowIso(); u.active = true;
    d.sessions = d.sessions.filter((s) => s.userId !== u.id); // همه نشست‌های قبلی owner بسته شود
  }, { backup: ['users'], label: 'before-owner-reset' });
  console.log('✔ رمز owner تغییر کرد و نشست‌های قبلی بسته شدند.');
})().catch((e) => { console.error('خطا:', e.message); process.exit(1); });
