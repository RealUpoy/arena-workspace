'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const db = require('../db');
const sessions = require('../sessions');
const otp = require('../services/otp');
const sms = require('../services/sms');
const mail = require('../services/mail');
const audit = require('../services/audit');
const { verifyPassword, DUMMY_HASH } = require('../security');
const { parseLogin } = require('../input');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { rid, nowIso, publicUser } = require('../util');

const lim = (limit, windowMs = 15 * 60 * 1000) => rateLimit({
  windowMs, limit, standardHeaders: true, legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMIT', message: 'تعداد تلاش‌ها زیاد است. چند دقیقه بعد دوباره تلاش کنید.' } },
});
const authLimiter = lim(30);
const ROUTE_LIMIT = Number(process.env.OTP_ROUTE_LIMIT) || 20;
const otpRequestLimiter = lim(ROUTE_LIMIT);
const otpVerifyLimiter = lim(Math.round(ROUTE_LIMIT * 1.5));

const fails = new Map();
const MAX_FAILS = 6; const LOCK_MS = 15 * 60e3;
const locked = (k) => { const f = fails.get(k); return f && f.count >= MAX_FAILS && f.until > Date.now(); };
function noteFail(k) { const f = fails.get(k); fails.set(k, { count: f && f.until > Date.now() ? f.count + 1 : 1, until: Date.now() + LOCK_MS }); }
setInterval(() => { const n = Date.now(); for (const [k, f] of fails) if (f.until < n) fails.delete(k); }, 60e3).unref();

async function startSession(req, res, user) {
  const old = sessions.readCookie(req);
  if (old) await sessions.destroy(old);
  const s = await sessions.create(user.id);
  sessions.setCookie(res, s.token, s.maxAgeMs);
  return s;
}
const findByTarget = (users, channel, target) => users.find((u) => (channel === 'email' ? u.email === target : u.phone === target));

router.get('/me', (req, res) => ok(res, {
  user: req.user,
  csrfToken: req.session ? req.session.csrf : null,
  otpChannels: { sms: sms.isConfigured(), email: mail.isConfigured() },
}));

router.post('/otp/request', otpRequestLimiter, ah(async (req, res) => {
  const identifier = req.body && req.body.identifier;
  const { channel, target } = otp.parseIdentifier(identifier);
  const u = findByTarget(db.peek('users'), channel, target);
  const r = await otp.request({ identifier, purpose: 'auth', ip: req.ip, sendable: !(u && !u.active) });
  ok(res, r);
}));

router.post('/otp/verify', otpVerifyLimiter, ah(async (req, res) => {
  const b = req.body || {};
  const v = await otp.verify({ identifier: b.identifier, purpose: 'auth', code: typeof b.code === 'string' ? b.code : String(b.code || '') });
  let isNew = false;
  const cur = findByTarget(db.peek('users'), v.channel, v.target);
  const fresh = cur && cur.active && (v.channel === 'email' ? cur.emailVerified : cur.phoneVerified);
  const user = fresh ? cur : await db.transaction(['users', 'audit_log'], (d) => {
    let u = findByTarget(d.users, v.channel, v.target);
    if (u && !u.active) throw new HttpError(400, 'INVALID_CODE', 'کد وارد‌شده نادرست یا منقضی است.');
    const t = nowIso();
    if (!u) {
      isNew = true;
      u = { id: rid('u'), name: '', email: v.channel === 'email' ? v.target : '', phone: v.channel === 'phone' ? v.target : '', city: '', address: '', postalCode: '', passwordHash: '', role: 'customer', active: true, emailVerified: false, phoneVerified: false, mustChangePassword: false, createdAt: t, updatedAt: t, lastLoginAt: t };
      d.users.push(u);
      audit.add(d, u.id, 'auth.register', u.id, { channel: v.channel });
    }
    if (v.channel === 'email') u.emailVerified = true; else u.phoneVerified = true;
    u.updatedAt = t;
    return u;
  });
  const s = await startSession(req, res, user);
  ok(res, { user: publicUser(user), csrfToken: s.csrf, isNew }, isNew ? 201 : 200);
}));

router.post('/register', (req, res) => { throw new HttpError(410, 'REGISTER_GONE', 'ثبت‌نام اکنون با کد تأیید (پیامک/ایمیل) انجام می‌شود.'); });

router.post('/login', authLimiter, ah(async (req, res) => {
  const { identifier, password } = parseLogin(req.body);
  if (locked(identifier)) throw new HttpError(429, 'LOCKED', 'تلاش‌های ناموفق زیاد بود. ۱۵ دقیقه بعد دوباره تلاش کنید.');
  const user = db.peek('users').find((u) => u.email === identifier || (u.phone && u.phone === identifier));
  const hash = user && user.passwordHash ? user.passwordHash : DUMMY_HASH;
  const good = await verifyPassword(password, hash);
  if (!user || !user.passwordHash || !good || !user.active) {
    noteFail(identifier);
    throw new HttpError(401, 'BAD_CREDENTIALS', 'اطلاعات ورود نادرست است.');
  }
  fails.delete(identifier);
  const s = await startSession(req, res, user);
  ok(res, { user: publicUser(user), csrfToken: s.csrf });
}));

router.post('/logout', ah(async (req, res) => {
  await sessions.destroy(sessions.readCookie(req));
  sessions.clearCookie(res);
  ok(res, { loggedOut: true });
}));

router.post('/logout-all', ah(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'UNAUTHENTICATED', 'ابتدا وارد حساب کاربری شوید.');
  await sessions.destroyForUser(req.user.id);
  await audit.log(req.user.id, 'auth.logout_all', req.user.id, {});
  require('../services/notify').push(req.user.id, { ...require('../services/notify').SECURITY, title: 'از همه دستگاه‌ها خارج شدید', body: 'همهٔ نشست‌های حساب شما بسته شد.' });
  sessions.clearCookie(res);
  ok(res, { loggedOut: true });
}));

module.exports = router;
