'use strict';
/*
  تست‌های مرحله ۵: امنیت، Terms قابل‌ویرایش، SEO، آپلود/تصویر.
  نوع: integration درون‌پروسه + unit. «sharp» در این محیط نصب نیست ⇒ پردازش تصویر فقط با sharp «جعلی» (نه کیفیت واقعی) تست می‌شود.
  تست مرورگر جداگانه: scripts/browser-stage5.py
*/
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-s5-'));
process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.COOKIE_SECURE = 'false'; process.env.PUBLIC_URL = 'https://shop.example.test';
process.env.GATEWAY_ENCRYPTION_KEY = 'test-only-key-0123456789-abcdefghijklmnop'; process.env.SESSION_TTL_HOURS = ''; process.env.SENSITIVE_ROUTE_LIMIT = '25';
process.env.GOOGLE_SITE_VERIFICATION = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const db = require('../src/db'); const sessions = require('../src/sessions'); const mail = require('../src/services/mail'); const images = require('../src/services/images'); const rt = require('../src/services/richtext'); const cfg = require('../src/config');
mail.setTransport({ sendMail: async () => ({ rejected: [] }) });
let pass = 0; let fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message, (e.stack || '').split('\n').find((l) => l.includes('test-stage5.js')) || ''); } }
let base;
function call(method, url, body, who, opts = {}) {
  return new Promise((resolve, reject) => {
    const isRaw = Buffer.isBuffer(body) || typeof body === 'string';
    const data = body === undefined ? null : (isRaw ? body : JSON.stringify(body));
    const headers = { Accept: opts.accept || 'application/json', ...(opts.noXrw ? {} : { 'X-Requested-With': 'fetch' }), ...(opts.headers || {}) };
    if (data !== null) { headers['Content-Type'] = opts.contentType || 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    if (who) { headers.Cookie = sessions.COOKIE + '=' + who.token; if (!opts.noCsrf) headers['X-CSRF-Token'] = who.csrf; }
    const u = new URL(base + url);
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => { const raw = Buffer.concat(ch).toString('utf8'); let json = null; try { json = JSON.parse(raw); } catch { /* */ } resolve({ status: res.statusCode, json, raw, headers: res.headers }); });
    });
    r.on('error', reject); if (data !== null) r.write(data); r.end();
  });
}
const mkUser = (id, role, phone = '') => ({ id, name: id, email: id + '@example.com', phone, city: '', address: '', postalCode: '', passwordHash: '', role, active: true, emailVerified: true, phoneVerified: !!phone, createdAt: new Date().toISOString() });
// ساخت فایل‌های تصویر کمینه (برای تست sniff/ابعاد)
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const pngSized = (w, h) => { const b = Buffer.from(PNG1); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const jpg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
const webp = (w, h) => { const b = Buffer.alloc(30); b.write('RIFF', 0); b.writeUInt32LE(22, 4); b.write('WEBPVP8X', 8); b.writeUInt32LE(10, 16); b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); return b; };
function multipart(filename, mime, buf, field = 'image') {
  const bd = '----zx' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([Buffer.from(`--${bd}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`), buf, Buffer.from(`\r\n--${bd}--\r\n`)]);
  return { body, contentType: 'multipart/form-data; boundary=' + bd };
}

(async () => {
  await db.init(); await require('../src/seed').seedCatalog();
  const cat = db.peek('categories')[0]; const tpl = db.peek('products')[0];
  await db.transaction(['users', 'products', 'settings'], (d) => {
    d.users.push(mkUser('u_a', 'customer', '09121110001'), mkUser('u_b', 'customer', '09121110002'), mkUser('u_owner', 'owner'), mkUser('u_admin', 'admin'));
    d.products.push({ ...JSON.parse(JSON.stringify(tpl)), id: 'p_seo', slug: 'seo-product', name: 'محصول </script><img src=x onerror=alert(1)> "q"', description: 'توضیح & <b>تگ</b> محصول', categoryId: cat.id, price: 250000, discountPercent: 20, stock: 5, active: true, image: 'uploads/products/' + 'a'.repeat(32) + '.jpg' });
    d.products.push({ ...JSON.parse(JSON.stringify(tpl)), id: 'p_off', slug: 'inactive-product', name: 'غیرفعال', categoryId: cat.id, active: false });
    d.settings.termsText = 'متن قبلی تأیید قوانین که باید حفظ شود.';
  });
  const app = require('../src/app').buildApp(); const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.on('listening', r)); base = 'http://127.0.0.1:' + server.address().port;
  const A = await sessions.create('u_a'); const B = await sessions.create('u_b'); const O = await sessions.create('u_owner'); const AD = await sessions.create('u_admin');

  console.log('— Unit: ویرایشگر متن کنترل‌شده —');
  await t('نشانه‌گذاری → درخت مجاز (h2/h3/p/ul/ol + bold/italic/link)', () => {
    const p = rt.parse('# عنوان\n## زیر\n\nمتن **ضخیم** و *کج* و [لینک](https://example.com/x)\n\n- یک\n- دو\n\n1. اول\n۲. دوم');
    assert.deepStrictEqual(p.blocks.map((b) => b.type), ['h2', 'h3', 'p', 'ul', 'ol']); const inl = p.blocks[2].inline; assert(inl.some((n) => n.t === 'b') && inl.some((n) => n.t === 'i') && inl.some((n) => n.t === 'a' && n.href === 'https://example.com/x')); assert.strictEqual(p.blocks[3].items.length, 2);
  });
  await t('HTML/اسکریپت خام فقط «متن» می‌شود (هرگز تگ نمی‌شود)', () => {
    const b = rt.parse('<script>alert(1)</script> <img src=x onerror=alert(1)> <iframe src=//evil></iframe>').blocks[0].inline; assert(b.every((n) => n.t === 'text')); assert(JSON.stringify(rt.parse('x').blocks).indexOf('<') === -1);
  });
  await t('لینک‌های خطرناک رد می‌شود: javascript:، data:، vbscript:، //host، با فاصله/کوتیشن؛ مجاز: https، mailto، tel، /مسیر', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.com', 'file:///etc/passwd', 'https://a.com/"onmouseover="x']) assert.throws(() => rt.parse(`[x](${bad})`), /VALIDATION|لینک|HttpError|مجاز/, bad);
    /* فاصله/تب داخل آدرس ⇒ اصلاً «لینک» نمی‌شود، فقط متن */ assert(rt.parse('[x](java\tscript:alert(1))').blocks[0].inline.every((n) => n.t === 'text')); assert(rt.parse('[x](javascript: alert(1))').blocks[0].inline.every((n) => n.t === 'text'));
    for (const good of ['https://a.com/p?q=1', 'http://a.com', 'mailto:a@b.co', 'tel:+989121234567', '/products.html']) assert.doesNotThrow(() => rt.parse(`[x](${good})`), good);
  });
  await t('کنترل‌های جهت‌دهی (Trojan Source) و کاراکترهای کنترلی حذف؛ خالی/خیلی بزرگ رد می‌شود', () => {
    assert(!/[\u202a-\u202e\u2066-\u2069]/.test(rt.parse('abc\u202edef\u0000g').source)); assert.throws(() => rt.parse('   \n  ')); assert.throws(() => rt.parse('x'.repeat(60001))); assert.throws(() => rt.parse(123));
  });

  console.log('— Integration: صفحه قوانین قابل‌ویرایش —');
  await t('عمومی: محتوای قبلی (termsText) حفظ می‌شود؛ بدون لاگین قابل‌خواندن است', async () => {
    const r = await call('GET', '/api/pages/terms'); assert.strictEqual(r.status, 200); assert(JSON.stringify(r.json.data.blocks).includes('متن قبلی تأیید قوانین')); assert.strictEqual((await call('GET', '/api/pages/nope')).status, 404);
  });
  await t('RBAC: فقط owner می‌نویسد؛ مشتری/ادمین/ناشناس رد می‌شوند', async () => {
    const body = { source: '# تست\n\nمتن' };
    assert.strictEqual((await call('PUT', '/api/admin/pages/terms', body)).status, 401); assert.strictEqual((await call('PUT', '/api/admin/pages/terms', body, A)).status, 403); assert.strictEqual((await call('PUT', '/api/admin/pages/terms', body, AD)).status, 403);
    assert.strictEqual((await call('GET', '/api/admin/pages/terms', undefined, AD)).status, 403); assert.strictEqual((await call('PUT', '/api/admin/pages/terms', body, { token: O.token, csrf: 'bad' })).status, 403);
  });
  await t('ذخیره: انتشار فوری در صفحه عمومی؛ نسخه قبلی در history؛ audit ثبت؛ پیش‌نمایش چیزی ذخیره نمی‌کند', async () => {
    const pv = await call('POST', '/api/admin/pages/terms/preview', { source: '# فقط پیش‌نمایش' }, O); assert.strictEqual(pv.status, 200);
    assert(!JSON.stringify((await call('GET', '/api/pages/terms')).json).includes('فقط پیش‌نمایش'));
    const r = await call('PUT', '/api/admin/pages/terms', { source: '# قوانین جدید\n\n- بند **یک**\n- بند دو\n\n[تماس](mailto:info@example.com)' }, O); assert.strictEqual(r.status, 200, r.raw);
    const pub = (await call('GET', '/api/pages/terms')).json.data; assert.strictEqual(pub.blocks[0].inline[0].v, 'قوانین جدید'); assert(db.peek('pages')[0].history.length === 1 && db.peek('pages')[0].history[0].source.includes('متن قبلی')); assert(db.peek('audit_log').some((e) => e.action === 'page.update' && e.actorId === 'u_owner'));
  });
  await t('XSS ذخیره‌شده: payload ها به‌صورت «متن» ذخیره و تحویل می‌شوند؛ لینک javascript: رد (۴۰۰)؛ HTML ساختار تگ نمی‌گیرد', async () => {
    const x = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const r = await call('PUT', '/api/admin/pages/terms', { source: `# ${x}\n\n${x} [کلیک](javascript:alert(3))` }, O); assert.strictEqual(r.status, 400);
    const ok2 = await call('PUT', '/api/admin/pages/terms', { source: `# ${x}\n\n${x}` }, O); assert.strictEqual(ok2.status, 200);
    const blocks = (await call('GET', '/api/pages/terms')).json.data.blocks; for (const b of blocks) for (const n of b.inline) assert(['text', 'b', 'i', 'a'].includes(n.t)); assert(blocks[0].inline[0].v.includes('<img'));
    await call('PUT', '/api/admin/pages/terms', { source: '# قوانین و مقررات\n\n## ۱. کلیات\n\nاستفاده از فروشگاه به معنی پذیرش این قوانین است.' }, O);
  });

  console.log('— Integration: SEO —');
  await t('robots.txt: صفحه‌های خصوصی/API مسدود، Sitemap با PUBLIC_URL (نه هدر Host)', async () => {
    const r = await call('GET', '/robots.txt', undefined, undefined, { accept: 'text/plain', headers: { Host: 'evil.example' } });
    assert.strictEqual(r.status, 200); for (const d of ['/admin.html', '/api/', '/checkout.html', '/cart.html', '/wallet.html', '/profile.html']) assert(r.raw.includes('Disallow: ' + d), d); assert(r.raw.includes('Sitemap: https://shop.example.test/sitemap.xml')); assert(!r.raw.includes('evil.example'));
  });
  await t('sitemap.xml: XML معتبر؛ شامل خانه/محصولات/دسته/قوانین؛ بدون محصول غیرفعال و بدون صفحه‌های خصوصی', async () => {
    const r = await call('GET', '/sitemap.xml'); assert(/^<\?xml/.test(r.raw) && r.headers['content-type'].includes('xml')); assert(r.raw.includes('<loc>https://shop.example.test/</loc>') && r.raw.includes('product-details.html?slug=seo-product') && r.raw.includes('/terms.html') && r.raw.includes('products.html?category='));
    assert(!r.raw.includes('inactive-product') && !r.raw.includes('admin.html') && !r.raw.includes('checkout')); assert(!r.raw.includes('</script>'));
  });
  const html = async (u, extra) => call('GET', u, undefined, undefined, { accept: 'text/html', ...(extra || {}) });
  await t('صفحه محصول: title/description/canonical/OG و JSON-LD Product (قیمت ریالی ×۱۰ فقط برای schema) + BreadcrumbList', async () => {
    const r = await html('/product-details.html?slug=seo-product&utm_source=x&page=2'); assert.strictEqual(r.status, 200);
    assert(r.raw.includes('<link rel="canonical" href="https://shop.example.test/product-details.html?slug=seo-product">')); assert(r.raw.includes('property="og:type" content="product"') && r.raw.includes('og:url') && r.raw.includes('og:image') && r.raw.includes('twitter:card'));
    const ld = [...r.raw.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])); const prod = ld.find((o) => o['@type'] === 'Product'); const bc = ld.find((o) => o['@type'] === 'BreadcrumbList');
    assert(prod && prod.offers.priceCurrency === 'IRR' && prod.offers.price === '2000000' && prod.offers.availability.endsWith('InStock')); assert(bc && bc.itemListElement.length === 3 && bc.itemListElement[2].position === 3);
    assert(!/<meta name="robots"/.test(r.raw));
  });
  await t('JSON-LD و meta امن‌اند: نام محصول با </script> و کوتیشن، بیرون‌ریزی/تزریق ایجاد نمی‌کند', async () => {
    const r = await html('/product-details.html?slug=seo-product'); const head = r.raw.slice(0, r.raw.indexOf('</head>'));
    assert(!head.includes('<img src=x onerror')); assert(!/<script[^>]*>[^<]*<\/script>[^<]*<img/.test(head)); const title = /<title>([\s\S]*?)<\/title>/.exec(head)[1]; assert(!title.includes('<') && title.includes('&lt;'));
    assert(!/content="[^"]*"[^>]*onerror/i.test(head)); assert((head.match(/<script type="application\/ld\+json">/g) || []).length === 2);
  });
  await t('محصول ناموجود/غیرفعال: ۴۰۴ واقعی + noindex؛ بدون slug هم ۴۰۴', async () => {
    for (const u of ['/product-details.html?slug=nope', '/product-details.html?slug=inactive-product', '/product-details.html']) { const r = await html(u); assert.strictEqual(r.status, 404, u); assert(/noindex/.test(r.headers['x-robots-tag'])); }
    const nf = await html('/some/unknown/page'); assert.strictEqual(nf.status, 404); assert(/noindex/.test(nf.headers['x-robots-tag']));
  });
  await t('صفحه‌های خصوصی: X-Robots-Tag و meta robots = noindex؛ صفحه‌های عمومی ندارند؛ API هم noindex', async () => {
    for (const n of ['cart', 'checkout', 'login', 'register', 'profile', 'orders', 'wallet', 'tickets', 'notifications']) { const r = await html(`/${n}.html`); assert(/noindex/.test(r.headers['x-robots-tag']), n); assert(r.raw.includes('<meta name="robots" content="noindex, nofollow">'), n); assert(!r.raw.includes('rel="canonical"'), n); }
    for (const n of ['', 'products.html', 'terms.html']) { const r = await html('/' + n); assert(!r.headers['x-robots-tag'], n); assert(r.raw.includes('rel="canonical"'), n); }
    assert(/noindex/.test((await call('GET', '/api/products')).headers['x-robots-tag']));
  });
  await t('خانه: JSON-LD WebSite+Organization؛ تأیید Search Console فقط با توکن معتبر؛ دسته‌ها: canonical بدون پارامترهای اضافه', async () => {
    const r = await html('/'); const ld = [...r.raw.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])['@type']); assert(ld.includes('WebSite') && ld.includes('Organization')); assert(r.raw.includes('name="google-site-verification" content="abcdefghijklmnopqrstuvwxyz0123456789ABCD"'));
    const c = await html(`/products.html?category=${cat.slug}&sort=price&page=3&q=x`); assert(c.raw.includes(`<link rel="canonical" href="https://shop.example.test/products.html?category=${cat.slug}">`)); const c2 = await html('/products.html?category=%3Cscript%3E&sort=x'); assert(c2.raw.includes('href="https://shop.example.test/products.html"'));
  });
  await t('صفحه قوانین: title/description از محتوای ویرایش‌شده', async () => {
    const r = await html('/terms.html'); assert(/<title>قوانین و مقررات — /.test(r.raw)); assert(r.raw.includes('استفاده از فروشگاه به معنی پذیرش'));
  });

  console.log('— Integration: سرآیندها، CORS، خطاها —');
  await t('سرآیندهای امنیتی: CSP بدون unsafe-inline/eval برای اسکریپت، nosniff، frame-ancestors، بدون X-Powered-By، Permissions-Policy', async () => {
    const r = await html('/'); const csp = r.headers['content-security-policy']; assert(csp && /script-src 'self'/.test(csp) && !/script-src[^;]*unsafe-(inline|eval)/.test(csp) && /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp) && /base-uri 'self'/.test(csp));
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff'); assert(!r.headers['x-powered-by']); assert(/camera=\(\)/.test(r.headers['permissions-policy'])); assert(r.headers['referrer-policy']);
  });
  await t('CORS: هیچ Access-Control-Allow-Origin ای برای مبدأ بیگانه (GET و preflight)؛ POST با Origin بیگانه رد می‌شود', async () => {
    const g = await call('GET', '/api/products', undefined, undefined, { headers: { Origin: 'https://evil.example' } }); assert(!g.headers['access-control-allow-origin']);
    const o = await call('OPTIONS', '/api/orders', undefined, undefined, { headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } }); assert(!o.headers['access-control-allow-origin']);
    assert.strictEqual((await call('POST', '/api/tickets', { subject: 'تست cors', message: 'سلام' }, A, { headers: { Origin: 'https://evil.example' } })).status, 403);
  });
  await t('پاسخ آپلود ثابت: فایل‌های /uploads با CSP sandbox و nosniff', async () => {
    fs.mkdirSync(cfg.UPLOAD_DIR, { recursive: true }); fs.writeFileSync(path.join(cfg.UPLOAD_DIR, 'probe.png'), PNG1); const r = await call('GET', '/uploads/products/probe.png', undefined, undefined, { accept: 'image/png' });
    assert.strictEqual(r.status, 200); assert(/sandbox/.test(r.headers['content-security-policy'])); assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
  });
  await t('خطاها: JSON خراب → ۴۰۰ عمومی؛ بدنه بزرگ → ۴۱۳؛ خطای داخلی بدون stack/مسیر/رمز', async () => {
    const bad = await call('POST', '/api/tickets', '{"subject": ', A, { contentType: 'application/json' }); assert.strictEqual(bad.status, 400); assert(!/at .*\.js|node_modules|\/home\//.test(bad.raw));
    const big = await call('POST', '/api/tickets', JSON.stringify({ subject: 'x'.repeat(200000), message: 'y' }), A); assert([400, 413].includes(big.status));
    const gw = require('../src/services/gateways'); const orig = gw.publicList; gw.publicList = () => { throw new Error('secret-internal /home/claude/x.js password=hunter2'); };
    const origErr = console.error; console.error = () => {}; const r = await call('GET', '/api/checkout/gateways'); console.error = origErr; gw.publicList = orig;
    assert.strictEqual(r.status, 500); assert.strictEqual(r.json.error.code, 'INTERNAL'); assert(!/hunter2|home\/claude|at |stack/i.test(r.raw));
  });
  await t('Prototype pollution و ورودی‌های غیرعادی: هیچ 500 و هیچ آلودگی Object.prototype', async () => {
    const evil = '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"subject":"موضوع تست","message":"پیام","name":"x","percent":10,"code":"PPX1","active":true,"displayName":"نام درگاه","provider":"zarinpal","mode":"production"}';
    const reqs = [['PATCH', '/api/profile', A], ['POST', '/api/tickets', A], ['POST', '/api/admin/coupons', O], ['POST', '/api/admin/gateways', O], ['PATCH', '/api/admin/products/p_seo', O], ['POST', '/api/checkout/quote', A], ['PUT', '/api/admin/pages/terms', O]];
    for (const [m, u, who] of reqs) { const r = await call(m, u, evil, who, { contentType: 'application/json' }); assert(r.status < 500, `${m} ${u} -> ${r.status}`); }
    assert.strictEqual({}.polluted, undefined); assert.strictEqual({}.polluted2, undefined); assert.strictEqual(Object.prototype.polluted, undefined);
    for (const ct of ['text/plain', 'application/x-www-form-urlencoded']) assert((await call('POST', '/api/tickets', 'subject=x&message=y', A, { contentType: ct })).status < 500);
  });

  console.log('— Integration: ماتریس RBAC / CSRF / IDOR —');
  const routeFiles = { 'admin.js': '/api/admin', 'admin-manage.js': '/api/admin', 'admin-tickets.js': '/api/admin/tickets', 'admin-wallet.js': '/api/admin/wallet', 'admin-gateways.js': '/api/admin/gateways', 'admin-coupons.js': '/api/admin/coupons', 'admin-payments.js': '/api/admin/payments' };
  const adminRoutes = [];
  for (const [f, prefix] of Object.entries(routeFiles)) { const src = fs.readFileSync(path.join(__dirname, '..', 'src/routes', f), 'utf8'); for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)) adminRoutes.push([m[1].toUpperCase(), prefix + (m[2] === '/' ? '' : m[2]).replace(/:[A-Za-z]+/g, 'x')]); }
  { const src = fs.readFileSync(path.join(__dirname, '..', 'src/routes/pages.js'), 'utf8'); for (const m of src.matchAll(/admin\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)) adminRoutes.push([m[1].toUpperCase(), '/api/admin/pages' + m[2].replace(/:[A-Za-z]+/g, 'terms')]); }
  await t(`RBAC: همه ${adminRoutes.length} مسیر مدیریتی — ناشناس ۴۰۱ و مشتری ۴۰۳ (هرگز 200/404/500)`, async () => {
    assert(adminRoutes.length >= 45, 'تعداد مسیرها: ' + adminRoutes.length); const bad = [];
    for (const [m, u] of adminRoutes) { const body = ['GET', 'DELETE'].includes(m) ? undefined : {}; const an = await call(m, u, body, undefined, {}); const cu = await call(m, u, body, A); if (an.status !== 401 && an.status !== 403) bad.push(`anon ${m} ${u} ${an.status}`); if (cu.status !== 403) bad.push(`cust ${m} ${u} ${cu.status}`); }
    assert.deepStrictEqual(bad, []);
  });
  await t('ادمین (غیرمالک): مسیرهای مالی/پیکربندی (کیف پول، درگاه، کد تخفیف، پرداخت‌ها، قوانین، audit، رمز موقت) ۴۰۳', async () => {
    const ownerOnly = adminRoutes.filter(([, u]) => /^\/api\/admin\/(wallet|gateways|coupons|payments|audit)/.test(u) || /pages|temp-password|\/recover$/.test(u)); assert(ownerOnly.length >= 20); const bad = [];
    for (const [m, u] of ownerOnly) { const r = await call(m, u, ['GET', 'DELETE'].includes(m) ? undefined : {}, AD); if (r.status !== 403) bad.push(`${m} ${u} ${r.status}`); }
    assert.deepStrictEqual(bad, []);
  });
  await t('CSRF: هر مسیر تغییردهنده با نشست معتبر ولی بدون/با توکن CSRF اشتباه ⇒ ۴۰۳', async () => {
    const mut = adminRoutes.filter(([m]) => m !== 'GET').slice(0, 40); const bad = [];
    for (const [m, u] of mut) { const r1 = await call(m, u, {}, O, { noCsrf: true }); const r2 = await call(m, u, {}, { token: O.token, csrf: 'wrong' }); if (r1.status !== 403 || r2.status !== 403) bad.push(`${m} ${u} ${r1.status}/${r2.status}`); }
    for (const u of ['/api/tickets', '/api/wallet/withdrawals', '/api/orders', '/api/wallet/topup', '/api/auth/logout-all', '/api/checkout/quote']) { const r = await call('POST', u, {}, A, { noCsrf: true }); if (r.status !== 403) bad.push(`user POST ${u} ${r.status}`); }
    assert.deepStrictEqual(bad, []);
  });
  await t('بدون هدر X-Requested-With (نشست ناشناس) ⇒ ۴۰۳ برای مسیرهای عمومی تغییردهنده', async () => {
    for (const u of ['/api/auth/otp/request', '/api/auth/login']) assert.strictEqual((await call('POST', u, { identifier: 'a@b.co', password: 'x' }, undefined, { noXrw: true })).status, 403);
  });
  await t('IDOR: B به سفارش/تیکت/اعلان/برداشت/پرداخت A دسترسی ندارد (۴۰۴)', async () => {
    const ord = await call('POST', '/api/orders', { items: [{ productId: 'p_seo', quantity: 1 }], shippingMethod: 'standard', paymentMethod: 'dev_simulated', acceptTerms: true, address: { fullName: 'تست تست', phone: '09121110001', city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890' }, requestId: 'idor-order-001' }, A); assert.strictEqual(ord.status, 201, ord.raw); const OID = ord.json.data.order.id;
    await db.transaction(['tickets', 'notifications', 'withdrawals', 'payments'], (d) => {
      const t0 = new Date().toISOString();
      d.tickets.push({ id: 't_idor', userId: 'u_a', subject: 's', category: 'general', priority: 'normal', status: 'open', createdAt: t0, updatedAt: t0, unreadForUser: false, unreadForStaff: true, messages: [{ id: 'm1', from: 'user', body: 'x', at: t0 }] });
      d.notifications.push({ id: 'n_idor', userId: 'u_a', type: 'x', title: 't', read: false, createdAt: t0 });
      d.withdrawals.push({ id: 'wd_idor', ref: 'WD-IDOR', userId: 'u_a', amount: 1, method: 'card', destination: '6037997000000019', holderName: 'x', status: 'pending', adminNote: '', trackingRef: '', createdAt: t0, updatedAt: t0, history: [] });
      d.payments.push({ id: 'py_idor', ref: 'PAY-IDOR', userId: 'u_a', purpose: 'topup', orderId: null, gatewayId: 'g', provider: 'zarinpal', mode: 'production', gatewaySnapshot: { id: 'g', provider: 'zarinpal', displayName: 'g', feeBps: 0 }, amounts: { orderTotal: 0, walletPortion: 0, externalBase: 1, feeBps: 0, feeAmount: 0, externalTotal: 1 }, status: 'created', errors: [], createdAt: t0, updatedAt: t0, expiresAt: t0 });
    });
    const checks = [['GET', '/api/orders/' + OID], ['POST', '/api/orders/' + OID + '/cancel'], ['GET', '/api/tickets/t_idor'], ['POST', '/api/tickets/t_idor/messages'], ['POST', '/api/tickets/t_idor/close'], ['POST', '/api/notifications/n_idor/read'], ['POST', '/api/wallet/withdrawals/wd_idor/cancel'], ['GET', '/api/payments/PAY-IDOR'], ['POST', '/api/payments/PAY-IDOR/recheck']]; const bad = [];
    for (const [m, u] of checks) { const r = await call(m, u, m === 'GET' ? undefined : { body: 'x' }, B); if (r.status !== 404) bad.push(`${m} ${u} ${r.status}`); }
    assert.deepStrictEqual(bad, [], JSON.stringify(bad)); assert.strictEqual((await call('GET', '/api/orders/' + OID, undefined, A)).status, 200);
  });
  await t('محدودیت نرخ: پیش‌نمایش سبد/کد تخفیف (حدس کد) پس از ۲۵ درخواست ⇒ ۴۲۹', async () => {
    let last; let n429 = 0; for (let i = 0; i < 40; i++) { last = await call('POST', '/api/checkout/quote', { items: [{ productId: 'p_seo', quantity: 1 }], shippingMethod: 'standard', couponCode: 'GUESS' + i }, B); if (last.status === 429) n429++; }
    assert(n429 >= 10, 'تعداد 429: ' + n429);
  });

  console.log('— Integration: آپلود و تصویر —');
  const up = (name, mime, buf, who = O, opts = {}) => { const m = multipart(name, mime, buf); return call('POST', '/api/admin/uploads/product-image', m.body, who, { contentType: m.contentType, ...opts }); };
  await t('دسترسی: ناشناس ۴۰۱، مشتری ۴۰۳، بدون CSRF ۴۰۳', async () => {
    assert.strictEqual((await up('a.png', 'image/png', PNG1, null)).status, 401); assert.strictEqual((await up('a.png', 'image/png', PNG1, A)).status, 403); assert.strictEqual((await up('a.png', 'image/png', PNG1, O, { noCsrf: true })).status, 403);
  });
  await t('فایل‌های جعلی/مخرب رد می‌شوند: HTML با پسوند jpg، SVG با اسکریپت، GIF، PHP، mime ناهمخوان، خالی', async () => {
    for (const [n, mime, b] of [['x.jpg', 'image/jpeg', Buffer.from('<html><script>alert(1)</script></html>' + ' '.repeat(40))], ['x.svg', 'image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' + ' '.repeat(40))], ['x.gif', 'image/gif', Buffer.from('GIF89a' + 'x'.repeat(60))], ['x.php.png', 'image/png', Buffer.from('<?php system($_GET[0]); ?>' + ' '.repeat(40))], ['x.png', 'image/jpeg', PNG1], ['e.png', 'image/png', Buffer.alloc(0)]]) { const r = await up(n, mime, b); assert([400, 415].includes(r.status), `${n}: ${r.status}`); }
    assert.strictEqual(fs.readdirSync(cfg.UPLOAD_DIR).filter((f) => f !== 'probe.png' && !f.startsWith('.')).length, 0);
  });
  await t('بمب رمزگشایی: PNG/JPEG/WebP با ابعاد ادعایی عظیم رد می‌شود (حتی بدون sharp)', async () => {
    for (const [n, mime, b] of [['b.png', 'image/png', pngSized(50000, 50000)], ['b.jpg', 'image/jpeg', jpg(30000, 30000)], ['b.webp', 'image/webp', webp(16000, 16000)], ['b2.png', 'image/png', pngSized(9000, 9000)]]) { const r = await up(n, mime, b); assert.strictEqual(r.status, 415, `${n} ${r.status}`); }
  });
  await t('بدون sharp (شبیه‌سازی غیاب): تصویر معتبر با نام تصادفی ذخیره می‌شود (نام کلاینت/مسیر‌پیمایی نادیده)، optimized=false', async () => {
    images.setSharp(false);
    const r = await up('../../etc/evil.png', 'image/png', PNG1); assert.strictEqual(r.status, 201, r.raw); assert(/^uploads\/products\/[a-f0-9]{32}\.png$/.test(r.json.data.path)); assert.strictEqual(r.json.data.optimized, false, JSON.stringify(r.json.data)); assert(fs.existsSync(path.join(cfg.UPLOAD_DIR, path.basename(r.json.data.path))));
    assert.strictEqual(images.available(), false, 'sharp available?'); assert(!fs.existsSync(path.join(tmp, '..', 'evil.png')));
    for (const [n, mime, b, ext] of [['p.jpg', 'image/jpeg', jpg(800, 600), 'jpg'], ['p.webp', 'image/webp', webp(800, 600), 'webp']]) { const q = await up(n, mime, b); assert.strictEqual(q.status, 201, n); assert(q.json.data.path.endsWith('.' + ext)); assert.deepStrictEqual([q.json.data.width, q.json.data.height], [800, 600]); }
    images.setSharp(null);
  });
  await t('با sharp «جعلی» (فقط منطق/نام‌گذاری/صف/manifest): اصلی دوباره‌کدگذاری (محتوای خام جایگزین)، نسخه‌های AVIF/WebP ۳۲۰/۶۴۰/۸۰۰ در پس‌زمینه، manifest، imageSet در API محصول', async () => {
    const calls = []; const mk = (buf) => { const o = { _ops: [], rotate() { this._ops.push('rotate'); return this; }, resize(a) { this._ops.push('resize:' + a.width); return this; }, jpeg() { return this; }, png() { return this; }, webp() { this._f = 'webp'; return this; }, avif() { this._f = 'avif'; return this; }, async toBuffer() { calls.push(this._ops.join(',')); return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), Buffer.from('SANITIZED')]); }, async toFile(f) { fs.writeFileSync(f, 'variant-' + this._f); return {}; }, async metadata() { return { width: 800, height: 600 }; } }; return o; };
    images.setSharp(Object.assign((buf, opts) => { assert(opts && opts.limitInputPixels === 40000000); return mk(buf); }, { concurrency() {} }));
    const r = await up('s.jpg', 'image/jpeg', jpg(800, 600)); assert.strictEqual(r.status, 201, r.raw); assert.strictEqual(r.json.data.optimized, true); const file = path.join(cfg.UPLOAD_DIR, path.basename(r.json.data.path)); assert(fs.readFileSync(file).includes('SANITIZED')); assert(!fs.readFileSync(file).includes('JFIF'));
    await images.idle(); const base = path.basename(r.json.data.path, '.jpg'); for (const w of [320, 640, 800]) for (const f of ['webp', 'avif']) assert(fs.existsSync(path.join(cfg.UPLOAD_DIR, `${base}-${w}.${f}`)), `${w}.${f}`);
    assert(fs.existsSync(path.join(cfg.UPLOAD_DIR, `.manifest-${base}.json`))); assert.strictEqual((await call('GET', `/uploads/products/.manifest-${base}.json`, undefined, undefined, {})).status, 404);
    await db.transaction(['products'], (d) => { d.products.find((p) => p.id === 'p_seo').image = r.json.data.path; });
    const pj = (await call('GET', '/api/products/seo-product')).json.data.product; const set = pj.imageSet; assert(set && set.widths.join() === '320,640,800' && set.formats.join() === 'avif,webp' && set.base === '/uploads/products/' + base && set.width === 800);
    assert(calls.some((c) => c.includes('rotate')), 'چرخش EXIF اعمال می‌شود');
    // حذف تصویر ⇒ نسخه‌ها و manifest هم حذف شوند
    await db.transaction(['products'], (d) => { d.products.find((p) => p.id === 'p_seo').image = 'uploads/products/' + 'a'.repeat(32) + '.jpg'; });
    assert.strictEqual((await call('DELETE', '/api/admin/uploads/product-image?path=' + encodeURIComponent(r.json.data.path), undefined, O)).status, 200); assert(!fs.existsSync(path.join(cfg.UPLOAD_DIR, `${base}-320.webp`)) && !fs.existsSync(path.join(cfg.UPLOAD_DIR, `.manifest-${base}.json`))); assert.strictEqual(images.imageSet(r.json.data.path), null);
  });
  const realSharp = (() => { try { return require('sharp'); } catch { return null; } })();
  await t(`با sharp «واقعی» (${realSharp ? realSharp.versions.sharp : 'غایب — رد شد'}): EXIF/GPS/کپی‌رایت و payload انتهای فایل پاک، چرخش EXIF اعمال، سقف ۲۴۰۰px، نسخه‌های واقعی AVIF/WebP با ابعاد درست`, async () => {
    if (!realSharp) throw new Error('sharp در این محیط در دسترس نیست؛ این تست اجرا نشد');
    images.setSharp(null); assert.strictEqual(images.available(), true);
    const src = await realSharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 200, g: 40, b: 40 } } }).jpeg({ quality: 90 }).withExif({ IFD0: { Copyright: 'SECRET-COPYRIGHT-TEXT', Artist: 'SECRET-ARTIST' } }).withMetadata({ orientation: 6 }).toBuffer();
    assert(src.includes('SECRET-COPYRIGHT-TEXT'), 'نمونه باید EXIF داشته باشد'); const evil = Buffer.concat([src, Buffer.from('<?php system($_GET["c"]); ?>')]);
    const t0 = Date.now(); const r = await up('photo.jpg', 'image/jpeg', evil); const syncMs = Date.now() - t0; assert.strictEqual(r.status, 201, r.raw); assert.strictEqual(r.json.data.optimized, true);
    const file = path.join(cfg.UPLOAD_DIR, path.basename(r.json.data.path)); const out = fs.readFileSync(file);
    assert(!out.includes('SECRET-COPYRIGHT-TEXT') && !out.includes('SECRET-ARTIST') && !out.includes('<?php'), 'EXIF/payload باید پاک شود');
    const m = await realSharp(out).metadata(); assert(!m.exif && !m.icc === !m.icc); assert.strictEqual(m.format, 'jpeg'); assert(m.width <= 2400 && m.height <= 2400); assert(m.width < m.height, `چرخش EXIF اعمال نشد: ${m.width}x${m.height}`); assert(!m.orientation || m.orientation === 1);
    const t1 = Date.now(); await images.idle(); const bgMs = Date.now() - t1; const base = path.basename(r.json.data.path, '.jpg'); const man = images.imageSet(r.json.data.path); assert(man && man.widths.join() === '320,640,1024', JSON.stringify(man));
    for (const w of man.widths) {
      const wp = path.join(cfg.UPLOAD_DIR, `${base}-${w}.webp`); const av = path.join(cfg.UPLOAD_DIR, `${base}-${w}.avif`); const mw = await realSharp(wp).metadata(); const ma = await realSharp(av).metadata();
      assert.strictEqual(mw.format, 'webp'); assert.strictEqual(mw.width, w); assert.strictEqual(ma.format, 'heif'); assert.strictEqual(ma.width, w); assert(!mw.exif && !ma.exif); assert(fs.statSync(wp).size < out.length, 'WebP کوچک‌تر از اصلی نیست');
    }
    console.log(`       ↳ اندازه‌گیری واقعی: بخش هم‌زمان آپلود ${syncMs}ms، ساخت ۶ نسخه در پس‌زمینه ${bgMs}ms (اصلی ${(src.length / 1024).toFixed(0)}KB → ${(out.length / 1024).toFixed(0)}KB، webp-640 ${(fs.statSync(path.join(cfg.UPLOAD_DIR, base + '-640.webp')).size / 1024).toFixed(0)}KB)`);
    await call('DELETE', '/api/admin/uploads/product-image?path=' + encodeURIComponent(r.json.data.path), undefined, O); assert(!fs.existsSync(path.join(cfg.UPLOAD_DIR, `${base}-320.avif`)));
  });
  await t('با sharp «واقعی»: PNG شفاف (alpha) حفظ، WebP ورودی پذیرفته؛ فایل خراب با هدر معتبر ⇒ ۴۱۵ (نه ۵۰۰) و چیزی باقی نمی‌ماند؛ ۳ آپلود پشت‌سرهم در صف تک‌رشته‌ای', async () => {
    if (!realSharp) throw new Error('sharp در دسترس نیست');
    const png = await realSharp({ create: { width: 400, height: 300, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0.5 } } }).png().toBuffer(); const r = await up('a.png', 'image/png', png); assert.strictEqual(r.status, 201, r.raw);
    const mm = await realSharp(fs.readFileSync(path.join(cfg.UPLOAD_DIR, path.basename(r.json.data.path)))).metadata(); assert.strictEqual(mm.format, 'png'); assert(mm.hasAlpha);
    const before = fs.readdirSync(cfg.UPLOAD_DIR).length; const bad = await up('bad.jpg', 'image/jpeg', jpg(800, 600)); assert.strictEqual(bad.status, 415, bad.raw); assert(!/premature|vips|corrupt|Input/i.test(bad.raw)); assert.strictEqual(fs.readdirSync(cfg.UPLOAD_DIR).length, before);
    const wp = await realSharp({ create: { width: 500, height: 500, channels: 3, background: '#0a0' } }).webp().toBuffer(); assert.strictEqual((await up('w.webp', 'image/webp', wp)).status, 201);
    const rs = await Promise.all([1, 2, 3].map((i) => realSharp({ create: { width: 900 + i, height: 700, channels: 3, background: { r: i * 40, g: 90, b: 10 } } }).jpeg().toBuffer().then((b) => up('q' + i + '.jpg', 'image/jpeg', b)))); assert(rs.every((x) => x.status === 201));
    await images.idle(); for (const x of rs) assert(images.imageSet(x.json.data.path), 'manifest'); assert.strictEqual(images.stats().pending, 0);
  });
  await t('sharp خراب/خطادار: آپلود ۴۱۵ با پیام فارسی (نه ۵۰۰) و فایلی باقی نمی‌ماند', async () => {
    images.setSharp(Object.assign(() => ({ rotate() { return this; }, resize() { return this; }, jpeg() { return this; }, async toBuffer() { throw new Error('Input buffer has corrupt header'); } }), {}));
    const before = fs.readdirSync(cfg.UPLOAD_DIR).length; const r = await up('c.jpg', 'image/jpeg', jpg(800, 600)); assert.strictEqual(r.status, 415); assert(!/corrupt/.test(r.raw)); assert.strictEqual(fs.readdirSync(cfg.UPLOAD_DIR).length, before); images.setSharp(null);
  });
  await t('اندازه فایل: بیش از سقف ⇒ ۴۱۳', async () => { const big = Buffer.concat([PNG1, Buffer.alloc(cfg.MAX_UPLOAD_BYTES + 10)]); const r = await up('big.png', 'image/png', big); assert.strictEqual(r.status, 413); });

  console.log('— تحلیل ایستا: sink های DOM و eval در فرانت‌اند —');
  await t('هیچ innerHTML/outerHTML/insertAdjacentHTML/document.write/eval/new Function/setTimeout(رشته) در assets/js نیست', () => {
    const dir = path.join(__dirname, '..', 'assets/js'); const hits = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) { const s = fs.readFileSync(path.join(dir, f), 'utf8').split('\n'); s.forEach((l, i) => { if (/\binnerHTML\b|\bouterHTML\b|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(|set(Timeout|Interval)\(\s*['"`]/.test(l) && !/^\s*(\/\/|\*)/.test(l)) hits.push(`${f}:${i + 1}`); }); }
    assert.deepStrictEqual(hits, [], JSON.stringify(hits));
  });
  await t('HTML صفحه‌ها: هیچ اسکریپت/handler درون‌خطی (onclick=…) یا javascript: در فایل‌های *.html', () => {
    const hits = []; for (const f of fs.readdirSync(path.join(__dirname, '..')).filter((x) => x.endsWith('.html'))) { const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); if (/\son[a-z]+\s*=\s*["']/i.test(s) || /javascript:/i.test(s) || /<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>/i.test(s)) hits.push(f); } assert.deepStrictEqual(hits, []);
  });

  server.close(); await db.idle();
  console.log(`\nنتیجه مرحله ۵: ${pass} موفق، ${fail} ناموفق`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
