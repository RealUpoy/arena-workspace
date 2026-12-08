'use strict';
/*
  اعلان‌ها: درون‌سایتی (داخل همان تراکنش داده‌ها) + ایمیل (best-effort، بعد از commit).
  محتوای حساس (متن تیکت، مبلغ، جزئیات پرداخت) هرگز در عنوان/متن اعلان یا ایمیل نمی‌آید؛ فقط خبر + لینک (که خودش نیازمند ورود است).
  dedupeKey: تکرار callback/job اعلان تکراری نمی‌سازد.
*/
const db = require('../db');
const mail = require('./mail');
const { rid, nowIso } = require('../util');

const MAX_PER_USER = 200;

function add(draft, { userId, type, title, body = '', link = '', dedupeKey = '' }) {
  if (!userId) return null;
  if (dedupeKey && draft.notifications.some((n) => n.userId === userId && n.dedupeKey === dedupeKey)) return null;
  const n = { id: rid('n'), userId, type, title: String(title).slice(0, 120), body: String(body).slice(0, 200), link: link.startsWith('/') ? link : '', read: false, createdAt: nowIso(), ...(dedupeKey ? { dedupeKey } : {}) };
  draft.notifications.push(n);
  const mine = draft.notifications.filter((x) => x.userId === userId);
  if (mine.length > MAX_PER_USER) {
    const drop = new Set(mine.filter((x) => x.read).slice(0, mine.length - MAX_PER_USER).map((x) => x.id));
    draft.notifications = draft.notifications.filter((x) => !drop.has(x.id));
  }
  return n;
}

const staffIds = (draft, exceptId) => draft.users.filter((u) => u.active && (u.role === 'owner' || u.role === 'admin') && u.id !== exceptId).map((u) => u.id);
function addForStaff(draft, payload, exceptId) { for (const id of staffIds(draft, exceptId)) add(draft, { ...payload, userId: id, dedupeKey: payload.dedupeKey ? payload.dedupeKey + ':' + id : '' }); }

// اعلان تکی با تراکنش مستقل (برای رویدادهای امنیتی نادر که داخل تراکنش دیگری نیستند). خطا هرگز عملیات اصلی را خراب نمی‌کند.
async function push(userId, payload) {
  try { await db.transaction(['notifications'], (d) => { add(d, { ...payload, userId, dedupeKey: (payload.type || 'n') + ':' + Date.now() }); }, {}); } catch (e) { console.error('[notify] push failed:', e.code || e.message); }
}
const SECURITY = { link: '/profile.html', type: 'security' };

// ایمیل فقط به ایمیل «تأییدشده»؛ خطا هرگز عملیات اصلی را خراب نمی‌کند
async function emailUser(userId, subject, lines) {
  const u = db.peek('users').find((x) => x.id === userId);
  if (!u || !u.email || !u.emailVerified || !u.active) return false;
  try { await mail.sendMail({ to: u.email, subject, title: subject, lines }); return true; } catch (e) { console.error('[notify] email failed:', e.code || 'ERR'); return false; }
}
async function emailStaff(subject, lines, exceptId) {
  const targets = db.peek('users').filter((u) => u.active && (u.role === 'owner' || u.role === 'admin') && u.id !== exceptId && u.email && u.emailVerified);
  let n = 0; for (const u of targets.slice(0, 10)) { try { await mail.sendMail({ to: u.email, subject, title: subject, lines }); n++; } catch { /* */ } }
  return n;
}

module.exports = { push, SECURITY, add, addForStaff, emailUser, emailStaff };
