'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const db = require('../db');
const sessions = require('../sessions');
const { requireAuth } = require('../middleware');
const { hashPassword, verifyPassword } = require('../security');
const { parseProfile, parsePasswordChange } = require('../input');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { nowIso, publicUser } = require('../util');
const otp = require('../services/otp');
const audit = require('../services/audit');

router.use(requireAuth);
const pwLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMIT', message: 'تعداد تلاش‌ها زیاد است. بعداً دوباره تلاش کنید.' } } });

router.get('/', (req, res) => ok(res, { user: req.user }));

// هر کاربر فقط پروفایل خودش را می‌بیند/ویرایش می‌کند (id از نشست می‌آید، نه از ورودی کاربر). ایمیل و نقش از اینجا قابل تغییر نیست.
router.patch('/', ah(async (req, res) => {
  const patch = parseProfile(req.body);
  const user = await db.transaction(['users'], (d) => {
    const u = d.users.find((x) => x.id === req.user.id);
    // شماره موبایل فقط با تأیید OTP تغییر می‌کند (/contact/request و /contact/verify)؛ شماره تأییدنشده هرگز شرط خرید را برآورده نمی‌کند
    if (patch.phone !== undefined && patch.phone !== u.phone) throw new HttpError(400, 'PHONE_VERIFY_REQUIRED', 'برای ثبت یا تغییر شماره موبایل، آن را با کد تأیید کنید.', { phone: 'نیازمند تأیید با کد' });
    delete patch.phone;
    Object.assign(u, patch, { updatedAt: nowIso() });
    return u;
  });
  ok(res, { user: publicUser(user) });
}));

router.post('/password', pwLimiter, ah(async (req, res) => {
  const { currentPassword, newPassword } = parsePasswordChange(req.body);
  const rec = db.peek('users').find((u) => u.id === req.user.id);
  if (!(await verifyPassword(currentPassword, rec.passwordHash))) throw new HttpError(400, 'BAD_PASSWORD', 'رمز فعلی نادرست است.', { currentPassword: 'رمز فعلی نادرست است' });
  if (currentPassword === newPassword) throw new HttpError(400, 'VALIDATION', 'رمز جدید باید با رمز فعلی متفاوت باشد.', { newPassword: 'باید متفاوت باشد' });
  const hash = await hashPassword(newPassword);
  await db.transaction(['users', 'audit_log'], (d) => { const u = d.users.find((x) => x.id === req.user.id); u.passwordHash = hash; u.mustChangePassword = false; u.updatedAt = nowIso(); audit.add(d, u.id, 'auth.password_changed', u.id, {}); });
  // همه نشست‌های قبلی باطل و یک نشست تازه برای همین دستگاه ساخته می‌شود
  await sessions.destroyForUser(req.user.id);
  const s = await sessions.create(req.user.id);
  sessions.setCookie(res, s.token, s.maxAgeMs);
  require('../services/notify').push(req.user.id, { ...require('../services/notify').SECURITY, title: 'رمز عبور شما تغییر کرد', body: 'اگر این کار را شما انجام نداده‌اید فوراً با پشتیبانی تماس بگیرید.' });
  ok(res, { changed: true, csrfToken: s.csrf });
}));

// افزودن/تغییر شماره موبایل یا ایمیل با تأیید OTP (کاربر واردشده)
const contactLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { success: false, error: { code: 'RATE_LIMIT', message: 'تعداد تلاش‌ها زیاد است.' } } });
router.post('/contact/request', contactLimiter, ah(async (req, res) => {
  const { channel, target } = otp.parseIdentifier(req.body && req.body.identifier);
  const taken = db.peek('users').find((u) => u.id !== req.user.id && (channel === 'email' ? u.email === target : u.phone === target));
  // ضد شناسایی: اگر مقصد برای دیگری است، پاسخ ظاهراً موفق است ولی چیزی ارسال نمی‌شود
  ok(res, await otp.request({ identifier: req.body.identifier, purpose: 'verify_contact', ip: req.ip, userId: req.user.id, sendable: !taken }));
}));
router.post('/contact/verify', contactLimiter, ah(async (req, res) => {
  const b = req.body || {};
  const v = await otp.verify({ identifier: b.identifier, purpose: 'verify_contact', code: typeof b.code === 'string' ? b.code : String(b.code || '') });
  if (v.userId !== req.user.id) throw new HttpError(400, 'INVALID_CODE', 'کد وارد‌شده نادرست یا منقضی است.');
  const user = await db.transaction(['users', 'audit_log'], (d) => {
    const u = d.users.find((x) => x.id === req.user.id);
    if (d.users.some((x) => x.id !== u.id && (v.channel === 'email' ? x.email === v.target : x.phone === v.target))) throw new HttpError(409, 'DUPLICATE', 'این مقدار قبلاً برای حساب دیگری ثبت شده است.');
    if (v.channel === 'email') { u.email = v.target; u.emailVerified = true; } else { u.phone = v.target; u.phoneVerified = true; u.contactPhone = ''; }
    u.updatedAt = nowIso();
    audit.add(d, u.id, 'profile.contact_verified', u.id, { channel: v.channel });
    return u;
  });
  require('../services/notify').push(req.user.id, { ...require('../services/notify').SECURITY, title: v.channel === 'email' ? 'ایمیل شما تأیید شد' : 'شماره موبایل شما تأیید شد', body: 'اگر این کار را شما انجام نداده‌اید فوراً با پشتیبانی تماس بگیرید.' });
  ok(res, { user: publicUser(user) });
}));

module.exports = router;
