'use strict';
const db = require('./db');
const cfg = require('./config');
const sessions = require('./sessions');
const { HttpError } = require('./errors');
const { fail } = require('./http');
const { publicUser } = require('./util');

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
// این دو مسیر قبل از ورود هستند؛ همیشه مثل درخواست «بی‌نشست» بررسی می‌شوند
const ANON_PATHS = new Set(['/api/auth/login', '/api/auth/register', '/api/auth/otp/request', '/api/auth/otp/verify']);

// نشست را از کوکی می‌خواند و req.user (نسخه امن بدون هش رمز) را می‌سازد
function sessionLoader(req, res, next) {
  req.user = null; req.session = null;
  const token = sessions.readCookie(req);
  const s = sessions.lookup(token);
  if (s) {
    const u = db.peek('users').find((x) => x.id === s.userId);
    if (u && u.active) { req.session = s; req.user = publicUser(u); sessions.touch(s, res, token).catch(() => {}); }
  }
  next();
}

// ۱) Origin باید با Host یکی باشد  ۲) CSRF: هدر X-CSRF-Token باید با توکن نشست یکی باشد
// برای ورود/ثبت‌نام (بدون نشست): هدر سفارشی X-Requested-With=fetch (مرورگر آن را cross-site بدون preflight نمی‌فرستد و CORS نداریم)
function csrfGuard(req, res, next) {
  if (SAFE.has(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let good = false;
    try {
      const hosts = [req.headers.host];
      // پشت reverse proxy (TRUST_PROXY) هدر X-Forwarded-Host هم معتبر است
      if (cfg.TRUST_PROXY && req.headers['x-forwarded-host']) String(req.headers['x-forwarded-host']).split(',').forEach((x) => hosts.push(x.trim()));
      good = hosts.includes(new URL(origin).host) || cfg.ALLOWED_ORIGINS.includes(origin);
    } catch { /* نامعتبر */ }
    if (!good) return fail(res, 403, 'ORIGIN_DENIED', 'درخواست از مبدأ نامعتبر.');
  }
  const anon = !req.session || ANON_PATHS.has(req.originalUrl.split('?')[0]);
  if (anon) {
    if (req.headers['x-requested-with'] !== 'fetch') return fail(res, 403, 'CSRF', 'درخواست نامعتبر (هدر امنیتی ناقص).');
  } else {
    const t = req.headers['x-csrf-token'];
    if (!t || !sessions.safeEqual(t, req.session.csrf)) return fail(res, 403, 'CSRF', 'توکن امنیتی نامعتبر است. صفحه را دوباره بارگذاری کنید.');
  }
  next();
}

// حساب با رمز موقت: تا تغییر رمز فقط مسیرهای زیر مجازند
const PW_GATE_OK = new Set(['/api/auth/me', '/api/auth/logout', '/api/auth/logout-all', '/api/profile/password']);
function passwordGate(req, res, next) {
  if (req.user && req.user.mustChangePassword && !PW_GATE_OK.has(req.originalUrl.split('?')[0])) return fail(res, 403, 'PASSWORD_CHANGE_REQUIRED', 'ابتدا رمز عبور موقت را تغییر دهید.');
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return fail(res, 401, 'UNAUTHENTICATED', 'ابتدا وارد حساب کاربری شوید.');
  next();
}
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return fail(res, 401, 'UNAUTHENTICATED', 'ابتدا وارد حساب کاربری شوید.');
  if (!roles.includes(req.user.role)) return fail(res, 403, 'FORBIDDEN', 'اجازه دسترسی به این بخش را ندارید.');
  next();
};

function notFoundApi(req, res) { fail(res, 404, 'NOT_FOUND', 'مسیر درخواستی وجود ندارد.'); }

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) return fail(res, err.status, err.code, err.message, err.details);
  if (err && err.type === 'entity.too.large') return fail(res, 413, 'TOO_LARGE', 'حجم درخواست بیش از حد مجاز است.');
  if (err && err.type === 'entity.parse.failed') return fail(res, 400, 'BAD_JSON', 'بدنه درخواست JSON معتبر نیست.');
  if (err && err.name === 'MulterError') {
    const big = err.code === 'LIMIT_FILE_SIZE';
    return fail(res, big ? 413 : 400, big ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR', big ? `حجم تصویر نباید بیشتر از ${Math.round(cfg.MAX_UPLOAD_BYTES / 1048576)} مگابایت باشد.` : 'آپلود نامعتبر است.');
  }
  // فقط پیام کوتاه لاگ می‌شود؛ بدنه درخواست و اطلاعات شخصی هرگز لاگ نمی‌شوند
  console.error(`[error] ${req.method} ${req.originalUrl.split('?')[0]}:`, cfg.IS_PROD ? err.message : err.stack);
  fail(res, 500, 'INTERNAL', 'خطای داخلی سرور. لطفاً بعداً دوباره تلاش کنید.');
}

module.exports = { sessionLoader, csrfGuard, passwordGate, requireAuth, requireRole, notFoundApi, errorHandler };
