'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// بارگذاری ساده فایل .env (بدون وابستگی اضافی)
(function loadEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
})();

const env = process.env;
const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const DB_DIR = env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(ROOT, 'database');
const IS_PROD = env.NODE_ENV === 'production';
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
// کوکی Secure فقط روی HTTPS ذخیره می‌شود. پیش‌فرض: در production روشن. اگر سایت را (موقتاً) با http://IP:پورت اجرا می‌کنید COOKIE_SECURE=false بگذارید.
const SECURE_COOKIES = bool(env.COOKIE_SECURE, IS_PROD);
// آدرس عمومی سایت (اختیاری): برای بررسی Origin وقتی پروکسی هاست هدر Host را عوض می‌کند
let PUBLIC_ORIGIN = '';
try { if (env.PUBLIC_URL) PUBLIC_ORIGIN = new URL(env.PUBLIC_URL).origin; } catch (e) { /* نامعتبر: نادیده گرفته می‌شود */ }
const ALLOWED_ORIGINS = (env.ALLOWED_ORIGINS || '').split(',').map((x) => x.trim()).filter(Boolean).concat(PUBLIC_ORIGIN ? [PUBLIC_ORIGIN] : []);

module.exports = {
  ROOT,
  DB_DIR,
  BACKUP_DIR: path.join(DB_DIR, 'backups'),
  // PRODUCT IMAGE UPLOAD: تصاویر آپلودشده از پنل ادمین اینجا ذخیره می‌شوند
  UPLOAD_DIR: env.DATA_DIR ? path.join(DB_DIR, 'uploads-products') : path.join(ROOT, 'uploads', 'products'),
  ASSETS_DIR: path.join(ROOT, 'assets'),
  PORT: num(env.PORT, 3000),
  // پیش‌فرض فقط همین دستگاه. روی هاست ابری/سرور باید HOST=0.0.0.0 باشد.
  HOST: env.HOST || '127.0.0.1',
  IS_PROD,
  SECURE_COOKIES,
  PUBLIC_URL: env.PUBLIC_URL || '',
  TRUST_PROXY: env.TRUST_PROXY || '',
  // نشست لغزان: ۴۸ ساعت پس از آخرین فعالیت معتبر (قابل تنظیم). سقف مطلق نیز دارد تا نشست هرگز بی‌انتها نشود.
  SESSION_TTL_HOURS: num(env.SESSION_TTL_HOURS, 48),
  SESSION_IDLE_MINUTES: num(env.SESSION_IDLE_MINUTES, num(env.SESSION_TTL_HOURS, 48) * 60),
  SESSION_ABSOLUTE_MAX_DAYS: num(env.SESSION_ABSOLUTE_MAX_DAYS, 30),
  // OTP
  OTP_TTL_SECONDS: num(env.OTP_TTL_SECONDS, 300),
  OTP_LENGTH: Math.min(8, Math.max(4, num(env.OTP_LENGTH, 6))),
  OTP_MAX_ATTEMPTS: num(env.OTP_MAX_ATTEMPTS, 5),
  OTP_RESEND_COOLDOWN_SECONDS: num(env.OTP_RESEND_COOLDOWN_SECONDS, 60),
  OTP_MAX_PER_TARGET_PER_HOUR: num(env.OTP_MAX_PER_TARGET_PER_HOUR, 5),
  OTP_MAX_PER_IP_PER_HOUR: num(env.OTP_MAX_PER_IP_PER_HOUR, 30),
  GATEWAY_ENCRYPTION_KEY: env.GATEWAY_ENCRYPTION_KEY || '', // کلید اصلی رمزنگاری اعتبارنامه درگاه‌ها (حداقل ۳۲ کاراکتر تصادفی)
  PAYMENT_EXPIRY_MINUTES: num(env.PAYMENT_EXPIRY_MINUTES, 30),
  GATEWAY_MAX_FEE_PERCENT: num(env.GATEWAY_MAX_FEE_PERCENT, 50),
  WALLET_MIN_WITHDRAWAL: num(env.WALLET_MIN_WITHDRAWAL, 10000), // تومان
  WALLET_MAX_PENDING_WITHDRAWALS: num(env.WALLET_MAX_PENDING_WITHDRAWALS, 3),
  OTP_HMAC_SECRET: env.OTP_HMAC_SECRET || '',
  // SMS (Melipayamak) و ایمیل (SMTP) — فقط از متغیرهای محیطی
  MELIPAYAMAK_OTP_URL: env.MELIPAYAMAK_OTP_URL || '',
  // حالت پیامک: 'otp' = سرویس OTP ملی‌پیامک (کد را خودش می‌سازد؛ نیازمند تنظیم/تأیید مدیر) | 'pattern' = ارسال با پترن تأییدشده (کد را برنامه می‌سازد)
  MELIPAYAMAK_MODE: ['otp', 'pattern'].includes((env.MELIPAYAMAK_MODE || '').toLowerCase()) ? env.MELIPAYAMAK_MODE.toLowerCase() : 'otp',
  MELIPAYAMAK_PATTERN_ID: env.MELIPAYAMAK_PATTERN_ID || '',
  MELIPAYAMAK_PATTERN_URL: env.MELIPAYAMAK_PATTERN_URL || 'https://console.melipayamak.com/api/send/shared/{token}',
  MELIPAYAMAK_PATTERN_BODY: env.MELIPAYAMAK_PATTERN_BODY || '',
  MELIPAYAMAK_API_TOKEN: env.MELIPAYAMAK_API_TOKEN || '',
  SMTP: {
    host: env.SMTP_HOST || 'smtp.example.com',
    port: num(env.SMTP_PORT, 587),
    secure: bool(env.SMTP_SECURE, num(env.SMTP_PORT, 587) === 465),
    requireTLS: bool(env.SMTP_REQUIRE_TLS, true),
    rejectUnauthorized: bool(env.SMTP_TLS_REJECT_UNAUTHORIZED, true),
    user: env.SMTP_USER || '',
    password: env.SMTP_PASSWORD || '',
    fromEmail: env.SMTP_FROM_EMAIL || env.SMTP_USER || 'noreply@example.com',
    fromName: env.SMTP_FROM_NAME || 'فروشگاه نمونه',
  },
  MAX_UPLOAD_BYTES: num(env.MAX_UPLOAD_MB, 3) * 1024 * 1024,
  // پرداخت آزمایشی: در development پیش‌فرض روشن، در production پیش‌فرض خاموش. با DEV_SIMULATED_PAYMENT=true می‌توان در یک سرور «دمو» عمداً روشنش کرد (هیچ پولی دریافت نمی‌شود).
  DEV_SIMULATED_PAYMENT: bool(env.DEV_SIMULATED_PAYMENT, !IS_PROD),
  OWNER_EMAIL: 'owner@example.local',
  OWNER_NAME: 'Store Owner',
  ALLOWED_ORIGINS,
};
