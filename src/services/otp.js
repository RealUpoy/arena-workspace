'use strict';
const crypto = require('crypto');
const cfg = require('../config');
const db = require('../db');
const sms = require('./sms');
const mail = require('./mail');
const { HttpError } = require('../errors');
const { rid } = require('../util');
const { normPhone, EMAIL } = require('../input');

let ephemeral = null;
function secret() {
  if (cfg.OTP_HMAC_SECRET && cfg.OTP_HMAC_SECRET.length >= 16) return cfg.OTP_HMAC_SECRET;
  if (cfg.IS_PROD) throw new HttpError(503, 'OTP_UNAVAILABLE', 'سرویس ورود با کد موقتاً در دسترس نیست.');
  return (ephemeral = ephemeral || crypto.randomBytes(32).toString('hex'));
}
const hmac = (...parts) => crypto.createHmac('sha256', secret()).update(parts.join('|')).digest('hex');
const eq = (a, b) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function parseIdentifier(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 254) throw new HttpError(400, 'VALIDATION', 'ایمیل یا شماره موبایل را وارد کنید.', { identifier: 'نامعتبر است' });
  const s = raw.trim();
  if (s.includes('@')) {
    const e = s.toLowerCase();
    if (!EMAIL.test(e)) throw new HttpError(400, 'VALIDATION', 'ایمیل نامعتبر است.', { identifier: 'ایمیل نامعتبر است' });
    return { channel: 'email', target: e };
  }
  const p = normPhone(s);
  if (!p) throw new HttpError(400, 'VALIDATION', 'شماره موبایل نامعتبر است (مثال: 09123456789).', { identifier: 'شماره موبایل نامعتبر است' });
  return { channel: 'phone', target: p };
}

const genCode = () => String(crypto.randomInt(0, 10 ** cfg.OTP_LENGTH)).padStart(cfg.OTP_LENGTH, '0');
const TOO_MANY = (retryAfter) => new HttpError(429, 'OTP_RATE_LIMIT', 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.', retryAfter ? { retryAfter } : undefined);

async function request({ identifier, purpose = 'auth', ip = '', userId = null, sendable = true }) {
  const { channel, target } = parseIdentifier(identifier);
  if (channel === 'email' && !mail.isConfigured()) {
    const msg = 'ارسال کد به ایمیل در حال حاضر فعال نیست؛ لطفاً با پیامک ادامه دهید.';
    throw new HttpError(503, 'EMAIL_OTP_UNAVAILABLE', msg, { identifier: msg });
  }
  const ipHash = hmac('ip', ip || 'unknown');
  const now = Date.now();
  const id = rid('otp');
  const cool = cfg.OTP_RESEND_COOLDOWN_SECONDS * 1000;

  await db.transaction(['otp_challenges'], (d) => {
    d.otp_challenges = d.otp_challenges.filter((c) => c.createdAt > now - 3600e3);
    const hour = d.otp_challenges;
    const byTarget = hour.filter((c) => c.target === target);
    const last = byTarget.filter((c) => c.purpose === purpose && !c.failed).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (last && last.createdAt + cool > now) throw TOO_MANY(Math.ceil((last.createdAt + cool - now) / 1000));
    if (byTarget.length >= cfg.OTP_MAX_PER_TARGET_PER_HOUR) throw TOO_MANY(0);
    if (hour.filter((c) => c.ipHash === ipHash).length >= cfg.OTP_MAX_PER_IP_PER_HOUR) throw TOO_MANY(0);
    for (const c of byTarget) if (c.purpose === purpose) c.consumed = true;
    d.otp_challenges.push({
      id, channel, target, purpose, userId, codeHmac: 'pending', createdAt: now, expiresAt: now + cfg.OTP_TTL_SECONDS * 1000,
      attempts: 0, consumed: !sendable, ipHash,
    });
  });
  if (!sendable) return { sent: true, resendAfter: cfg.OTP_RESEND_COOLDOWN_SECONDS };

  const markFailed = () => db.transaction(['otp_challenges'], (d) => { const c = d.otp_challenges.find((x) => x.id === id); if (c) { c.failed = true; c.consumed = true; } });
  let code;
  try {
    if (channel === 'phone') { if (sms.usesLocalCode()) { code = genCode(); await sms.sendPattern(target, code); } else ({ code } = await sms.sendOtp(target)); }
    else { code = genCode(); await mail.sendOtpEmail(target, code, Math.round(cfg.OTP_TTL_SECONDS / 60)); }
  } catch (e) {
    await markFailed();
    console.error(`[otp] ارسال ناموفق (${channel}): ${e.code || 'ERR'}${e.detail ? ' — پاسخ سرویس: «' + e.detail + '»' : ''}`);
    if (channel === 'phone') {
      const msg = purpose === 'auth'
        ? 'ارسال کد پیامکی به این شماره ناموفق بود (ممکن است پیامک‌های خدماتی یا تبلیغاتی روی خط شما مسدود باشد). لطفاً برای ورود یا ساخت حساب کاربری از ایمیل استفاده کنید.'
        : 'ارسال کد پیامکی به این شماره ناموفق بود (ممکن است پیامک‌های خدماتی یا تبلیغاتی روی خط شما مسدود باشد). در صورت نیاز می‌توانید ایمیل خود را تأیید کنید.';
      throw new HttpError(502, 'OTP_SEND_FAILED', msg, { identifier: msg });
    }
    const emailMsg = 'ارسال ایمیل تأیید ناموفق بود. چند لحظه بعد دوباره تلاش کنید.';
    throw new HttpError(502, 'OTP_SEND_FAILED', emailMsg, { identifier: emailMsg });
  }
  await db.transaction(['otp_challenges'], (d) => { const c = d.otp_challenges.find((x) => x.id === id); if (c) c.codeHmac = hmac(id, target, purpose, code); });
  return { sent: true, resendAfter: cfg.OTP_RESEND_COOLDOWN_SECONDS };
}

async function verify({ identifier, purpose = 'auth', code }) {
  const { channel, target } = parseIdentifier(identifier);
  if (typeof code !== 'string' || !/^\d{4,10}$/.test(code.replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0)))) throw new HttpError(400, 'INVALID_CODE', 'کد وارد‌شده نادرست یا منقضی است.');
  const clean = code.replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
  const now = Date.now();
  const res = await db.transaction(['otp_challenges'], (d) => {
    const c = d.otp_challenges.filter((x) => x.target === target && x.purpose === purpose && !x.consumed && x.codeHmac !== 'pending' && x.expiresAt > now)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!c) return { ok: false };
    c.attempts += 1;
    if (c.attempts > cfg.OTP_MAX_ATTEMPTS) { c.consumed = true; return { ok: false }; }
    if (eq(hmac(c.id, target, purpose, clean), c.codeHmac)) { c.consumed = true; return { ok: true, channel, target, userId: c.userId || null }; }
    if (c.attempts >= cfg.OTP_MAX_ATTEMPTS) c.consumed = true;
    return { ok: false };
  });
  if (!res.ok) throw new HttpError(400, 'INVALID_CODE', 'کد وارد‌شده نادرست یا منقضی است.');
  return res;
}

module.exports = { request, verify, parseIdentifier };
