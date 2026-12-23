'use strict';
// فیکسچر تست مرورگر: سرور واقعی با دیتابیس موقت + «Zarinpal جعلی» (mock). هیچ ارتباطی با درگاه واقعی ندارد.
// استفاده: node scripts/browser-fixture.js <port> <out.json>   — بعد از آماده‌شدن، out.json نوشته می‌شود و سرور روشن می‌ماند.
const fs = require('fs'); const os = require('os'); const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-browser-'));
process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.COOKIE_SECURE = 'false'; process.env.SESSION_TTL_HOURS = ''; process.env.SEED_SAMPLE_DATA = 'false'; process.env.OTP_RESEND_COOLDOWN_SECONDS = '0'; process.env.OTP_ROUTE_LIMIT = '100000'; process.env.OTP_MAX_PER_TARGET_PER_HOUR = '1000';
const port = Number(process.argv[2] || 3555); process.env.PUBLIC_URL = 'http://127.0.0.1:' + port; process.env.GATEWAY_ENCRYPTION_KEY = 'browser-test-key-0123456789-abcdefghijklmnop';
const db = require('../src/db'); const sessions = require('../src/sessions'); const zarinpal = require('../src/gateways/zarinpal'); const mail = require('../src/services/mail'); const W = require('../src/services/wallet');
const codes = {}; // «پیامک/ایمیل» جعلی: کدها در حافظه نگه داشته می‌شود و فقط از پورت جانبی تست خوانده می‌شود (هرگز در سرور اصلی نیست)
require('../src/services/sms').setProvider(async (phone) => { const code = String(100000 + Math.floor(Math.random() * 899999)); codes[phone] = code; return { code }; });
mail.setTransport({ sendMail: async (m) => { const c = />(\d{6})</.exec(m.html || ''); if (c) codes[String(m.to).toLowerCase()] = c[1]; return { rejected: [] }; } });
let seq = 0; const amounts = {}; const verified = {};
zarinpal.setFetch(async (url, opts) => {
  const body = JSON.parse(opts.body); const resp = (json) => ({ status: 200, json: async () => json });
  if (url.endsWith('/request.json')) { const a = 'A' + String(++seq).padStart(35, '0'); amounts[a] = body.amount; return resp({ data: { code: 100, authority: a }, errors: [] }); }
  if (url.endsWith('/verify.json')) { const a = body.authority; if (amounts[a] !== body.amount) return resp({ data: [], errors: { code: -50 } }); verified[a] = verified[a] || 8000000 + seq; return resp({ data: { code: 100, ref_id: verified[a], card_pan: '603799******1111' }, errors: [] }); }
  return { status: 404, json: async () => ({}) };
});
(async () => {
  await db.init(); await require('../src/seed').seedCatalog();
  const cat = db.peek('categories')[0].id; const tpl = db.peek('products')[0];
  await db.transaction(['users', 'products', 'settings', 'wallets', 'wallet_ledger'], (d) => {
    const u = (id, role, phone) => ({ id, name: id === 'u_cust' ? 'مشتری تست' : 'مالک تست', email: id + '@example.com', phone, city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890', passwordHash: '', role, active: true, emailVerified: true, phoneVerified: !!phone, createdAt: new Date().toISOString() });
    d.users.push(u('u_cust', 'customer', '09121112233'), u('u_owner', 'owner', ''));
    d.products.push({ ...JSON.parse(JSON.stringify(tpl)), id: 'p_browser', slug: 'p-browser', name: 'محصول آزمایشی مرورگر', categoryId: cat, price: 1000000, discountPercent: 0, stock: 50, active: true, commissionBps: 0 });
    const m = JSON.parse(JSON.stringify(d.settings.shippingMethods[0])); m.id = 'std'; m.cost = 0; m.enabled = true; d.settings.shippingMethods = [m]; d.settings.freeShippingThreshold = 0;
    W.credit(d, { userId: 'u_cust', type: 'topup', amount: 300000, idempotencyKey: 'browser-fund' });
  });
  // ---- داده‌های مرحله ۵: محصول با نام XSS، محصول با تصویر واقعی (sharp)، تیکت با موضوع XSS ----
  const images = require('../src/services/images'); const cfg = require('../src/config');
  const XSS = '<img src=x onerror=window.__xss=1>"><script>window.__xss=2</script>';
  await db.transaction(['products', 'tickets'], (d) => {
    d.products.push({ ...JSON.parse(JSON.stringify(d.products[0])), id: 'p_xss', slug: 'p-xss', name: 'نام خطرناک ' + XSS, description: 'توضیح ' + XSS, price: 100000, stock: 9, active: true, image: d.products[0].image });
    const t0 = new Date().toISOString();
    d.tickets.push({ id: 't_xss', userId: 'u_cust', subject: 'موضوع ' + XSS, category: 'general', priority: 'normal', status: 'open', createdAt: t0, updatedAt: t0, unreadForUser: false, unreadForStaff: true, messages: [{ id: 'm_xss', from: 'user', body: 'پیام ' + XSS, at: t0 }] });
  });
  let picPath = null;
  try {
    const sharp = require('sharp'); const raw = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: { r: 30, g: 120, b: 200 } } }).jpeg().toBuffer();
    const out = await images.sanitizeOriginal(raw, 'jpg'); const name = 'f'.repeat(32) + '.jpg'; require('fs').mkdirSync(cfg.UPLOAD_DIR, { recursive: true }); require('fs').writeFileSync(require('path').join(cfg.UPLOAD_DIR, name), out.buffer);
    await images.scheduleVariants(out.buffer, name); picPath = 'uploads/products/' + name;
    await db.transaction(['products'], (d) => { d.products.push({ ...JSON.parse(JSON.stringify(d.products[0])), id: 'p_pic', slug: 'p-pic', name: 'محصول با تصویر بهینه', price: 150000, stock: 9, active: true, image: picPath, gallery: [] }); });
  } catch (e) { console.warn('sharp unavailable in fixture:', e.message); }
  // دو درگاه: زرین‌پال (۹٪) و یک درگاه دوم (۲٫۵٪)
  const gw = require('../src/services/gateways');
  const a = await gw.create({ provider: 'zarinpal', displayName: 'پرداخت با زرین‌پال', mode: 'production', feeEnabled: true, feePercent: 9, credentials: { merchantId: '11111111-2222-3333-4444-555555555555' }, sortOrder: 1 }, 'u_owner'); await gw.setActive(a.id, true, 'u_owner');
  const b = await gw.create({ provider: 'zarinpal', displayName: 'زرین‌پال (حساب دوم)', mode: 'production', feeEnabled: true, feePercent: 2.5, credentials: { merchantId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }, sortOrder: 2 }, 'u_owner'); await gw.setActive(b.id, true, 'u_owner');
  await require('../src/services/coupons').create({ code: 'BROWSER10', percent: 10, active: true }, 'u_owner');
  const cust = await sessions.create('u_cust'); const owner = await sessions.create('u_owner');
  await db.transaction(['products'], (d) => { d.products.push({ ...JSON.parse(JSON.stringify(d.products[0])), id: 'p_cheap', slug: 'p-cheap', name: 'محصول ارزان تست', price: 50000, discountPercent: 0, stock: 40, active: true, commissionBps: 0 }); });
  require('http').createServer((req, res) => { const t = new URL(req.url, 'http://x').searchParams.get('target'); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ code: codes[String(t).toLowerCase()] || null })); }).listen(port + 1, '127.0.0.1');
  const app = require('../src/app').buildApp();
  app.listen(port, '127.0.0.1', () => { fs.writeFileSync(process.argv[3], JSON.stringify({ pic: picPath, port, cookieName: sessions.COOKIE, cust: cust.token, owner: owner.token, gwA: a.id, gwB: b.id })); console.log('fixture ready'); });
})().catch((e) => { console.error(e); process.exit(1); });
