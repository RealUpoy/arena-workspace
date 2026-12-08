'use strict';
/*
  نشست سمت سرور:
  - توکن تصادفی ۲۵۶ بیتی فقط در کوکی HttpOnly است؛ در database/sessions.json فقط «هش SHA-256» آن ذخیره می‌شود.
  - با هر ورود توکن جدید ساخته می‌شود (ضد session fixation) و نشست قبلی حذف می‌شود.
  - نشست لغزان: تا SESSION_TTL_HOURS (پیش‌فرض ۴۸) پس از آخرین فعالیت معتبر؛ سقف مطلق SESSION_ABSOLUTE_MAX_DAYS (پیش‌فرض ۳۰ روز).
  - هر نشست یک csrf token مخصوص خود دارد.
*/
const crypto = require('crypto');
const db = require('./db');
const cfg = require('./config');

const COOKIE = cfg.SECURE_COOKIES ? '__Host-sid' : 'sid'; // پیشوند __Host- فقط با Secure معتبر است
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rand = () => crypto.randomBytes(32).toString('base64url');
function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readCookie(req) {
  const h = req.headers.cookie;
  if (!h) return null;
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

async function create(userId) {
  const token = rand(); const csrf = rand(); const now = Date.now();
  const ttl = cfg.SESSION_TTL_HOURS * 3600e3;
  const rec = { idHash: sha(token), userId, csrf, createdAt: now, lastSeen: now, expiresAt: now + ttl };
  await db.transaction(['sessions'], (d) => {
    d.sessions = d.sessions.filter((s) => s.expiresAt > now);
    const mine = d.sessions.filter((s) => s.userId === userId).sort((a, b) => a.createdAt - b.createdAt);
    if (mine.length >= 5) { const drop = new Set(mine.slice(0, mine.length - 4).map((s) => s.idHash)); d.sessions = d.sessions.filter((s) => !drop.has(s.idHash)); }
    d.sessions.push(rec);
  });
  return { token, csrf, maxAgeMs: ttl };
}

function lookup(token) {
  if (!token || token.length > 100) return null;
  const h = sha(token); const now = Date.now();
  const s = db.peek('sessions').find((x) => x.idHash === h);
  if (!s || s.expiresAt < now || now - s.lastSeen > cfg.SESSION_IDLE_MINUTES * 60e3) return null;
  if (now - s.createdAt > cfg.SESSION_ABSOLUTE_MAX_DAYS * 86400e3) return null;
  return s;
}

// تمدید لغزان: کوکی همین لحظه (همگام) تازه می‌شود و ذخیره‌سازی نشست در پس‌زمینه انجام می‌شود (حداکثر هر ۵ دقیقه)
function touch(s, res, token) {
  const now = Date.now();
  if (now - s.lastSeen < 5 * 60e3) return Promise.resolve();
  const exp = Math.min(now + cfg.SESSION_TTL_HOURS * 3600e3, s.createdAt + cfg.SESSION_ABSOLUTE_MAX_DAYS * 86400e3);
  if (res && token && exp > now) setCookie(res, token, exp - now);
  return db.transaction(['sessions'], (d) => { const r = d.sessions.find((x) => x.idHash === s.idHash); if (r) { r.lastSeen = now; r.expiresAt = exp; } });
}

async function destroy(token) {
  if (!token) return;
  const h = sha(token);
  await db.transaction(['sessions'], (d) => { d.sessions = d.sessions.filter((s) => s.idHash !== h); });
}

async function destroyForUser(userId) {
  await db.transaction(['sessions'], (d) => { d.sessions = d.sessions.filter((s) => s.userId !== userId); });
}

const cookieOpts = () => ({ httpOnly: true, sameSite: 'lax', secure: cfg.SECURE_COOKIES, path: '/' });
const setCookie = (res, token, maxAgeMs) => res.cookie(COOKIE, token, { ...cookieOpts(), maxAge: maxAgeMs });
const clearCookie = (res) => res.clearCookie(COOKIE, cookieOpts());

module.exports = { COOKIE, readCookie, create, lookup, touch, destroy, destroyForUser, setCookie, clearCookie, safeEqual };
