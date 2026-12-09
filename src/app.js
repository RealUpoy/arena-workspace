'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cfg = require('./config');
const { sessionLoader, csrfGuard, passwordGate, notFoundApi, errorHandler } = require('./middleware');

// فقط همین صفحات HTML عمومی سرو می‌شوند؛ پوشه database و سورس هرگز به‌صورت استاتیک سرو نمی‌شوند.
const PAGES = ['index', 'products', 'product-details', 'cart', 'checkout', 'login', 'register', 'profile', 'orders', 'tickets', 'notifications', 'wallet', 'terms', 'admin', '404'];

function logger(req, res, next) {
  const t = process.hrtime.bigint();
  res.on('finish', () => {
    const url = req.originalUrl.split('?')[0]; // کوئری‌استرینگ و بدنه لاگ نمی‌شوند
    if (url.startsWith('/assets') || url.startsWith('/uploads')) return;
    console.log(`${new Date().toISOString()} ${req.method} ${url} ${res.statusCode} ${(Number(process.hrtime.bigint() - t) / 1e6).toFixed(0)}ms`);
  });
  next();
}

function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || true);

  app.use(helmet({
    hsts: cfg.SECURE_COOKIES,
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],                       // اسکریپت inline مجاز نیست؛ همه JS در فایل‌های assets/js
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
        'upgrade-insecure-requests': null,              // برای http://localhost
      },
    },
  }));

  // سرآیندهای تکمیلی (helmet: CSP/HSTS/nosniff/frame-ancestors/COOP/CORP/Referrer پیش‌فرض‌ها را دارد)
  app.use((req, res, next) => { res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'); next(); });
  app.use(logger);
  app.use(express.json({ limit: '100kb', strict: true }));

  // بررسی سلامت (برای پایش هاست): بدون هیچ اطلاعاتی
  app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

  // ---- API ----
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 1500, standardHeaders: true, legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMIT', message: 'درخواست‌های زیاد. کمی بعد دوباره تلاش کنید.' } },
  });
  app.use('/api', apiLimiter, (req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Robots-Tag', 'noindex, nofollow'); next(); }, sessionLoader, csrfGuard, passwordGate);
  // محدودکننده اختصاصی مسیرهای حساس: پیش‌نمایش سبد/کد تخفیف (جلوگیری از حدس کد)، پرداخت/callback، شارژ
  const keyed = (max, windowMs, msg) => rateLimit({ windowMs, limit: max, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => (req.user ? 'u:' + req.user.id : 'ip:' + req.ip),
    message: { success: false, error: { code: 'RATE_LIMIT', message: msg || 'درخواست‌های زیاد. کمی بعد دوباره تلاش کنید.' } } });
  const sens = Number(process.env.SENSITIVE_ROUTE_LIMIT) || 60;
  app.use('/api/checkout/quote', keyed(sens, 60e3));
  app.use('/api/payments', keyed(sens, 5 * 60e3));
  app.use('/api/wallet/topup', keyed(20, 5 * 60e3));
  app.post('/api/orders', keyed(Number(process.env.ORDER_RATE_LIMIT) || 25, 5 * 60e3, 'تعداد تلاش‌های ثبت سفارش زیاد است. چند دقیقه بعد دوباره تلاش کنید.'));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/profile', require('./routes/profile'));
  app.use('/api/orders', require('./routes/orders'));
  app.use('/api/pages', require('./routes/pages').publicRouter);
  app.use('/api/admin/pages', require('./routes/pages').admin);
  app.use('/api/checkout', require('./routes/checkout'));
  app.use('/api/payments', require('./routes/payments'));
  app.use('/api/admin/coupons', require('./routes/admin-coupons'));
  app.use('/api/admin/notifications', require('./routes/admin-notifications'));
  app.use('/api/admin/payments', require('./routes/admin-payments'));
  app.use('/api/admin/gateways', require('./routes/admin-gateways'));
  app.use('/api/wallet', require('./routes/wallet'));
  app.use('/api/admin/wallet', require('./routes/admin-wallet'));
  app.use('/api/tickets', require('./routes/tickets').tickets);
  app.use('/api/notifications', require('./routes/tickets').notifications);
  app.use('/api/admin/tickets', require('./routes/admin-tickets'));
  app.use('/api/admin', require('./routes/admin'));
  app.use('/api/admin', require('./routes/admin-manage'));
  app.use('/api', require('./routes/catalog'));
  app.use('/api', notFoundApi);

  // ---- فایل‌های استاتیک (فقط assets و uploads/products) ----
  const staticOpts = { dotfiles: 'ignore', index: false, maxAge: cfg.IS_PROD ? '1d' : 0 };
  app.use('/assets', express.static(cfg.ASSETS_DIR, staticOpts));
  // آپلودها: نام‌ها تصادفی‌اند ⇒ کش بلندمدت؛ حتی اگر فایل مخربی ماند، CSP sandbox اجرای هر محتوایی را می‌بندد
  app.use('/uploads/products', express.static(cfg.UPLOAD_DIR, { ...staticOpts, maxAge: cfg.IS_PROD ? '30d' : 0, immutable: cfg.IS_PROD, setHeaders: (res) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Security-Policy', "default-src 'none'; sandbox"); } }));

  // ---- صفحات ----
  const seo = require('./seo');
  const sendPage = (name) => (req, res) => {
    const f = path.join(cfg.ROOT, name + '.html');
    if (!fs.existsSync(f)) return res.status(404).type('text/plain; charset=utf-8').send('صفحه هنوز ساخته نشده است.');
    const meta = seo.metaFor(name, req);
    if (meta.status === 404) { res.set('X-Robots-Tag', 'noindex, nofollow'); return res.status(404).sendFile(path.join(cfg.ROOT, '404.html')); } // محصول ناموجود: ۴۰۴ واقعی
    if (meta.robots) res.set('X-Robots-Tag', meta.robots);
    res.set('Cache-Control', 'public, max-age=0, must-revalidate');
    res.type('html').send(seo.inject(seo.readHtml(cfg.ROOT, name), meta, name, req));
  };
  app.get('/robots.txt', (req, res) => res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(seo.robotsTxt(req)));
  app.get('/sitemap.xml', (req, res) => res.type('application/xml; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(seo.sitemapXml(req)));
  // فایل تأیید مالکیت Search Console (اختیاری): GOOGLE_VERIFICATION_FILE=googleXXXXXXXX.html
  if (process.env.GOOGLE_VERIFICATION_FILE && /^google[a-z0-9]{8,40}\.html$/i.test(process.env.GOOGLE_VERIFICATION_FILE)) {
    app.get('/' + process.env.GOOGLE_VERIFICATION_FILE, (req, res) => res.type('text/html').send('google-site-verification: ' + process.env.GOOGLE_VERIFICATION_FILE));
  }
  app.get('/', sendPage('index'));
  for (const p of PAGES) {
    if (p === 'admin') {
      // صفحه ادمین فقط برای کارمندان وارد‌شده سرو می‌شود (علاوه بر محافظت API)
      app.get('/admin.html', sessionLoader, (req, res, next) => {
        if (!req.user) return res.redirect('/login.html?next=/admin.html');
        if (!['owner', 'admin'].includes(req.user.role)) return res.redirect('/'); // وارد‌شده ولی کارمند نیست: به صفحه اصلی (نه حلقه ورود)
        sendPage('admin')(req, res, next);
      });
    } else if (p !== '404') {
      app.get(`/${p}.html`, sendPage(p));
    }
  }
  app.use((req, res) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    const f = path.join(cfg.ROOT, '404.html');
    if (fs.existsSync(f)) return res.status(404).sendFile(f);
    res.status(404).type('text/plain; charset=utf-8').send('صفحه پیدا نشد.');
  });
  app.use(errorHandler);
  return app;
}

module.exports = { buildApp };
