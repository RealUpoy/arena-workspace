'use strict';
/*
  تست‌های مرحله ۴ — نوع تست‌ها (صادقانه):
   • Integration (درون‌پروسه، HTTP واقعی روی اپ) با دیتابیس موقت
   • «Mocked provider API»: آداپتور زرین‌پال (zarinpal-node-sdk در حالت production) با fetch جعلی. این‌ها «تست تراکنش واقعی زرین‌پال» نیستند.
   • Unit: currency/fee/crypto
*/
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-s4-'));
process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.COOKIE_SECURE = 'false'; process.env.PUBLIC_URL = 'http://localhost:3000';
process.env.GATEWAY_ENCRYPTION_KEY = 'test-only-key-0123456789-abcdefghijklmnop'; process.env.SESSION_TTL_HOURS = '';
const MERCHANT = '11111111-2222-3333-4444-555555555555'; const MERCHANT2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const db = require('../src/db'); const mail = require('../src/services/mail'); const sessions = require('../src/sessions'); const W = require('../src/services/wallet');
const zarinpal = require('../src/gateways/zarinpal'); const gcrypto = require('../src/gateways/crypto'); const { feeAmount, tomanToRial, percentToBps } = require('../src/gateways/currency');
const cfg = require('../src/config'); const paySvc = require('../src/services/payments');
mail.setTransport({ sendMail: async () => ({ rejected: [] }) });

let pass = 0; let fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); } }
let base;
function call(method, url, body, who) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = { 'X-Requested-With': 'fetch', Accept: 'application/json' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    if (who) { headers.Cookie = sessions.COOKIE + '=' + who.token; headers['X-CSRF-Token'] = who.csrf; }
    const u = new URL(base + url);
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* */ } resolve({ status: res.statusCode, json, location: res.headers.location, raw: b }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const mkUser = (id, role, phone = '') => ({ id, name: id, email: id + '@example.com', phone, city: '', address: '', postalCode: '', passwordHash: '', role, active: true, emailVerified: true, phoneVerified: !!phone, createdAt: new Date().toISOString() });
const wal = (id) => db.peek('wallets').find((w) => w.userId === id) || { balance: 0, held: 0 };
const credit = (uid, amount, key) => db.transaction(['wallets', 'wallet_ledger'], (d) => W.credit(d, { userId: uid, type: 'topup', amount, idempotencyKey: key }));
const addr = (phone) => ({ fullName: 'تست تست', phone, city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890' });
const order = (id) => db.peek('orders').find((o) => o.id === id);
const prod = (id) => db.peek('products').find((p) => p.id === id);
const reconcileOk = () => W.reconcile(db.peek('wallets'), db.peek('wallet_ledger')).ok;

// ---- Mock آداپتور زرین‌پال ----
const zp = { calls: [], request: 'ok', netFail: false, seq: 0, amounts: {}, verified: {}, failAuth: new Set(), netVerify: false };
const resp = (json, status = 200) => ({ status, json: async () => json });
zarinpal.setFetch(async (url, opts) => {
  const body = JSON.parse(opts.body); const p = new URL(url).pathname; zp.calls.push({ url, path: p, body });
  if (zp.netFail) throw new Error('network');
  if (p.endsWith('/request.json')) {
    if (zp.request === 'fail') return resp({ data: [], errors: { code: -9, message: 'merchant invalid' } });
    if (zp.request === '5xx') return resp({}, 502);
    const a = 'A' + String(++zp.seq).padStart(35, '0'); zp.amounts[a] = body.amount; return resp({ data: { code: 100, message: 'Success', authority: a, fee_type: 'Merchant', fee: 0 }, errors: [] });
  }
  if (p.endsWith('/verify.json')) {
    if (zp.netVerify) throw new Error('network');
    const a = body.authority;
    if (zp.failAuth.has(a) || zp.amounts[a] === undefined) return resp({ data: [], errors: { code: -53, message: 'not paid' } });
    if (zp.amounts[a] !== body.amount) return resp({ data: [], errors: { code: -50, message: 'amount mismatch' } });
    if (zp.verified[a]) return resp({ data: { code: 101, message: 'Verified', ref_id: zp.verified[a], card_pan: '603799******9999' }, errors: [] });
    zp.verified[a] = 7000000 + zp.seq; return resp({ data: { code: 100, message: 'Verified', ref_id: zp.verified[a], card_pan: '603799******9999' }, errors: [] });
  }
  if (p.endsWith('/inquiry.json')) {
    if (zp.inquiry) return resp({ data: { code: 100, ...zp.inquiry }, errors: [] });
    return resp({ data: [], errors: { code: -53 } });
  }
  return resp({}, 404);
});
const authOf = (ref) => db.peek('payments').find((p) => p.ref === ref).authority;

(async () => {
  await db.init(); await require('../src/seed').seedCatalog();
  const cat = db.peek('categories')[0].id; const tpl = db.peek('products')[0];
  const mkProd = (id, price, extra = {}) => ({ ...JSON.parse(JSON.stringify(tpl)), id, slug: id, name: 'محصول ' + id, categoryId: cat, price, discountPercent: 0, stock: 500, active: true, featured: false, soldCount: 0, ...extra });
  await db.transaction(['users', 'products', 'settings'], (d) => {
    d.users.push(mkUser('u_a', 'customer', '09121110001'), mkUser('u_b', 'customer', '09121110002'), mkUser('u_c', 'customer', '09121110003'), mkUser('u_owner', 'owner'), mkUser('u_admin', 'admin'));
    d.products.push(mkProd('p1m', 1000000), mkProd('p500k', 500000), mkProd('pdisc', 1000000, { discountPercent: 20 }), mkProd('pcomm', 1000000, { commissionBps: 500 }), mkProd('pcheap', 20000));
    const m = JSON.parse(JSON.stringify(d.settings.shippingMethods[0])); m.id = 'std'; m.cost = 0; m.enabled = true; d.settings.shippingMethods = [m]; d.settings.freeShippingThreshold = 0;
  });
  const app = require('../src/app').buildApp(); const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.on('listening', r)); base = 'http://127.0.0.1:' + server.address().port;
  const A = await sessions.create('u_a'); const B = await sessions.create('u_b'); const C = await sessions.create('u_c'); const O = await sessions.create('u_owner'); const AD = await sessions.create('u_admin');
  const qt = (who, body) => call('POST', '/api/checkout/quote', { shippingMethod: 'std', ...body }, who);
  const items = (id, quantity = 1) => [{ productId: id, quantity }];
  const mkGw = async (extra = {}) => (await call('POST', '/api/admin/gateways', { provider: 'zarinpal', displayName: 'زرین‌پال', mode: 'production', feeEnabled: true, feePercent: 0, credentials: { merchantId: MERCHANT }, ...extra }, O));
  const setFee = (id, pct, enabled = true) => call('PATCH', '/api/admin/gateways/' + id, { feePercent: pct, feeEnabled: enabled }, O);

  console.log('— Unit: ارز، کارمزد، رمزنگاری —');
  await t('تبدیل تومان→ریال: ۳٬۶۰۰٬۰۰۰ تومان = ۳۶٬۰۰۰٬۰۰۰ ریال؛ ورودی نامعتبر رد می‌شود', () => {
    assert.strictEqual(tomanToRial(3600000), 36000000);
    for (const bad of [0, -1, 1.5, '100', NaN, Number.MAX_SAFE_INTEGER]) assert.throws(() => tomanToRial(bad));
  });
  await t('گرد کردن کارمزد: نیم‌به‌بالا؛ ۰٪ صفر؛ اعشاری', () => {
    assert.strictEqual(feeAmount(1000000, 900), 90000); assert.strictEqual(feeAmount(1000000, 1400), 140000); assert.strictEqual(feeAmount(1000000, 250), 25000);
    assert.strictEqual(feeAmount(50, 100), 1); assert.strictEqual(feeAmount(49, 100), 0); assert.strictEqual(feeAmount(1005, 900), 90); assert.strictEqual(feeAmount(1006, 900), 91); assert.strictEqual(feeAmount(123456, 0), 0);
    assert.strictEqual(percentToBps('2.5'), 250); assert.strictEqual(percentToBps('۹'), 900); assert.strictEqual(percentToBps('2.555'), null); assert.strictEqual(percentToBps('-1'), null); assert.strictEqual(percentToBps('abc'), null);
  });
  await t('AES-GCM: رفت‌وبرگشت؛ AAD (شناسه/فیلد) و دستکاری رد می‌شود؛ متن رمز خام را نشان نمی‌دهد', () => {
    const e = gcrypto.encrypt(MERCHANT, 'gw_1', 'merchantId'); assert(!e.includes(MERCHANT)); assert.strictEqual(gcrypto.decrypt(e, 'gw_1', 'merchantId'), MERCHANT);
    assert.throws(() => gcrypto.decrypt(e, 'gw_2', 'merchantId')); assert.throws(() => gcrypto.decrypt(e, 'gw_1', 'other')); assert.throws(() => gcrypto.decrypt(e.slice(0, -2) + 'AA', 'gw_1', 'merchantId'));
    assert.notStrictEqual(gcrypto.encrypt(MERCHANT, 'gw_1', 'merchantId'), e);
  });

  console.log('— Integration: مدیریت درگاه —');
  let gwId;
  await t('RBAC: مشتری و ادمین (غیرمالک) به مدیریت درگاه دسترسی ندارند', async () => {
    assert.strictEqual((await call('GET', '/api/admin/gateways', undefined, A)).status, 403); assert.strictEqual((await call('GET', '/api/admin/gateways', undefined, AD)).status, 403); assert.strictEqual((await call('GET', '/api/admin/gateways')).status, 401);
    assert.strictEqual((await call('POST', '/api/admin/gateways', { provider: 'zarinpal' }, AD)).status, 403);
  });
  await t('ایجاد زرین‌پال: مرچنت رمزنگاری در دیسک، نمای مدیر ماسک‌شده، audit بدون مقدار', async () => {
    const r = await mkGw({ feePercent: 0 }); assert.strictEqual(r.status, 201, r.raw); gwId = r.json.data.gateway.id; const g = r.json.data.gateway;
    assert.strictEqual(g.status, 'inactive'); assert(!r.raw.includes(MERCHANT)); const f = g.fields.find((x) => x.key === 'merchantId'); assert(f.set && f.hint === '••••5555' && f.value === undefined);
    const disk = fs.readFileSync(path.join(tmp, 'gateways.json'), 'utf8'); assert(!disk.includes(MERCHANT)); assert(disk.includes('"v1.'));
    assert(!JSON.stringify(db.peek('audit_log')).includes(MERCHANT)); assert(db.peek('audit_log').some((e) => e.action === 'gateway.create'));
    assert(!(await call('GET', '/api/admin/gateways', undefined, O)).raw.includes(MERCHANT));
  });
  await t('اعتبارسنجی: مرچنت نامعتبر، کارمزد منفی/بیش از سقف/سه رقم اعشار، حالت نامعتبر یا sandbox', async () => {
    assert.strictEqual((await mkGw({ credentials: { merchantId: 'short' } })).status, 400);
    for (const fee of [-1, 51, 2.555, 'abc', 1000]) assert.strictEqual((await mkGw({ feePercent: fee })).status, 400, 'fee ' + fee);
    assert.strictEqual((await mkGw({ mode: 'live' })).status, 400); assert.strictEqual((await mkGw({ mode: 'sandbox' })).status, 400); assert.strictEqual((await mkGw({ displayName: 'x' })).status, 400); assert.strictEqual((await mkGw({ provider: 'nope' })).status, 400);
  });
  await t('بدون کلید رمزنگاری سرور، ذخیره اعتبارنامه رد می‌شود (۵۰۳) و چیزی ذخیره نمی‌شود', async () => {
    const k = cfg.GATEWAY_ENCRYPTION_KEY; const n = db.peek('gateways').length; cfg.GATEWAY_ENCRYPTION_KEY = ''; const r = await mkGw(); cfg.GATEWAY_ENCRYPTION_KEY = k; assert.strictEqual(r.status, 503); assert.strictEqual(db.peek('gateways').length, n);
  });
  let snapId; let incompleteId;
  await t('ارائه‌دهنده بدون آداپتور = «پشتیبانی‌نشده»؛ پیکربندی ناقص = «نیازمند پیکربندی»؛ هر دو غیرقابل فعال‌سازی', async () => {
    const s = await call('POST', '/api/admin/gateways', { provider: 'snapp_pay', displayName: 'اسنپ‌پی', mode: 'production', feeEnabled: true, feePercent: 9 }, O); snapId = s.json.data.gateway.id; assert.strictEqual(s.json.data.gateway.status, 'unsupported');
    assert.strictEqual((await call('POST', `/api/admin/gateways/${snapId}/activate`, {}, O)).status, 409);
    const i = await call('POST', '/api/admin/gateways', { provider: 'zarinpal', displayName: 'ناقص', mode: 'production', feeEnabled: false, feePercent: 0 }, O); incompleteId = i.json.data.gateway.id; assert.strictEqual(i.json.data.gateway.status, 'needs_configuration');
    assert.strictEqual((await call('POST', `/api/admin/gateways/${incompleteId}/activate`, {}, O)).status, 409);
    const pub = (await call('GET', '/api/checkout/gateways')).json.data.items; assert.strictEqual(pub.length, 0);
  });
  await t('فعال‌سازی: در فهرست عمومی (بدون هیچ راز) ظاهر می‌شود؛ غیرفعال‌سازی پنهان می‌کند', async () => {
    assert.strictEqual((await call('POST', `/api/admin/gateways/${gwId}/activate`, {}, O)).status, 200);
    const r = await call('GET', '/api/checkout/gateways'); assert.strictEqual(r.json.data.items.length, 1); assert(!r.raw.includes(MERCHANT) && !/secret|credential|merchant/i.test(r.raw)); assert.strictEqual(r.json.data.items[0].feePercent, 0);
    await call('POST', `/api/admin/gateways/${gwId}/deactivate`, {}, O); assert.strictEqual((await call('GET', '/api/checkout/gateways')).json.data.items.length, 0);
    await call('POST', `/api/admin/gateways/${gwId}/activate`, {}, O);
  });
  await t('ویرایش: کارمزد ۹٪ ذخیره و نمایش داده می‌شود؛ اعتبارنامه خالی = بدون تغییر؛ جایگزینی هینت را عوض می‌کند', async () => {
    const r = await call('PATCH', `/api/admin/gateways/${gwId}`, { feePercent: 9, feeEnabled: true, displayName: 'پرداخت با زرین‌پال', credentials: { merchantId: '' } }, O); assert.strictEqual(r.json.data.gateway.feePercent, 9);
    assert.strictEqual(r.json.data.gateway.fields[0].hint, '••••5555');
    const r2 = await call('PATCH', `/api/admin/gateways/${gwId}`, { credentials: { merchantId: MERCHANT2 } }, O); assert.strictEqual(r2.json.data.gateway.fields[0].hint, '••••eeee'); assert(!r2.raw.includes(MERCHANT2));
    assert.strictEqual(require('../src/services/gateways').runtime(gwId).credentials.merchantId, MERCHANT2);
    assert(!JSON.stringify(db.peek('audit_log')).includes(MERCHANT2)); const upd = db.peek('audit_log').filter((e) => e.action === 'gateway.update').pop(); assert(upd);
    await call('PATCH', `/api/admin/gateways/${gwId}`, { credentials: { merchantId: MERCHANT } }, O); await setFee(gwId, 0);
  });
  await t('تست اتصال (mock): موفق/ناموفق؛ پاسخ شامل اعتبارنامه نیست', async () => {
    let r = await call('POST', `/api/admin/gateways/${gwId}/test`, {}, O); assert.strictEqual(r.json.data.ok, true); assert.strictEqual(zp.calls.at(-1).body.amount, 100000);
    zp.request = 'fail'; r = await call('POST', `/api/admin/gateways/${gwId}/test`, {}, O); assert.strictEqual(r.json.data.ok, false); assert(!r.raw.includes(MERCHANT)); zp.request = 'ok';
  });

  console.log('— Integration: کارمزد درگاه و محاسبه سرور —');
  const setupGw = async (feePct) => { await setFee(gwId, feePct, true); };
  await t('کارمزد ۰٪: ۱٬۰۰۰٬۰۰۰ → کارمزد ۰ و پرداختی ۱٬۰۰۰٬۰۰۰', async () => {
    await setupGw(0); const q = (await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: gwId })).json.data;
    assert.strictEqual(q.orderTotal, 1000000); assert.strictEqual(q.payment.feeAmount, 0); assert.strictEqual(q.payment.externalTotal, 1000000); assert.strictEqual(q.payment.payable, 1000000);
  });
  await t('کارمزد ۹٪ (اسنپ‌پی نمونه): ۹۰٬۰۰۰ و جمع ۱٬۰۹۰٬۰۰۰؛ ۱۴٪ → ۱۴۰٬۰۰۰؛ اعشاری ۲٫۵٪ → ۲۵٬۰۰۰', async () => {
    for (const [pct, fee] of [[9, 90000], [14, 140000], [2.5, 25000]]) { await setupGw(pct); const q = (await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: gwId })).json.data; assert.strictEqual(q.payment.feeAmount, fee, pct + '%'); assert.strictEqual(q.payment.payable, 1000000 + fee); assert.strictEqual(q.payment.feePercent, pct); }
  });
  await t('تغییر درگاه: دو درگاه با کارمزد متفاوت؛ با تعویض، کارمزد و مبلغ نهایی دوباره محاسبه می‌شود', async () => {
    await setupGw(9); const g2 = (await mkGw({ displayName: 'درگاه دوم', feePercent: 2 })).json.data.gateway; await call('POST', `/api/admin/gateways/${g2.id}/activate`, {}, O);
    const a = (await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: gwId })).json.data.payment; const b = (await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: g2.id })).json.data.payment;
    assert.strictEqual(a.feeAmount, 90000); assert.strictEqual(b.feeAmount, 20000); assert.strictEqual(b.payable, 1020000);
    await call('DELETE', `/api/admin/gateways/${g2.id}`, undefined, O);
  });
  await t('غیرفعال‌کردن کارمزد (feeEnabled=false) ⇒ صفر، حتی با درصد ذخیره‌شده', async () => {
    await setFee(gwId, 9, false); assert.strictEqual((await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: gwId })).json.data.payment.feeAmount, 0); await setFee(gwId, 9, true);
  });
  await t('فقط کیف پول: کارمزد صفر؛ کیف پول کامل با انتخاب درگاه هم کارمزد ندارد', async () => {
    await credit('u_a', 2000000, 'qa-fund');
    const w = (await qt(A, { items: items('p1m'), paymentMethod: 'wallet' })).json.data; assert.strictEqual(w.payment.feeAmount, 0); assert.strictEqual(w.payment.walletUsed, 1000000);
    const g = (await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: gwId, useWallet: true })).json.data.payment; assert.strictEqual(g.method, 'wallet'); assert.strictEqual(g.feeAmount, 0); assert.strictEqual(g.externalTotal, 0); assert.strictEqual(g.payable, 1000000);
  });
  await t('پرداخت ترکیبی: سفارش ۵۰۰٬۰۰۰، کیف پول ۳۰۰٬۰۰۰، کارمزد ۹٪ فقط روی ۲۰۰٬۰۰۰ = ۱۸٬۰۰۰ ⇒ درگاه ۲۱۸٬۰۰۰', async () => {
    await credit('u_b', 300000, 'qb-fund'); const q = (await qt(B, { items: items('p500k'), paymentMethod: 'gateway', gatewayId: gwId, useWallet: true })).json.data;
    assert.strictEqual(q.orderTotal, 500000); assert.strictEqual(q.payment.walletUsed, 300000); assert.strictEqual(q.payment.externalBase, 200000); assert.strictEqual(q.payment.feeAmount, 18000); assert.strictEqual(q.payment.externalTotal, 218000); assert.strictEqual(q.payment.payable, 518000);
  });
  await t('تغییر سهم کیف پول ⇒ کارمزد دوباره محاسبه (۱۰۰٬۰۰۰ کیف پول → پایه ۴۰۰٬۰۰۰ → کارمزد ۳۶٬۰۰۰)', async () => {
    const p = (await qt(B, { items: items('p500k'), paymentMethod: 'gateway', gatewayId: gwId, walletAmount: 100000 })).json.data.payment; assert.strictEqual(p.externalBase, 400000); assert.strictEqual(p.feeAmount, 36000); assert.strictEqual(p.externalTotal, 436000);
  });
  await t('دستکاری کلاینت: کارمزد/درصد/جمع/مبلغ ارسالی نادیده گرفته می‌شود؛ سهم کیف پول بیش از موجودی یا غیرصحیح رد می‌شود', async () => {
    const q = (await qt(B, { items: items('p500k'), paymentMethod: 'gateway', gatewayId: gwId, useWallet: true, feePercent: 0, feeAmount: 0, total: 1, orderTotal: 1, payable: 1, externalTotal: 1 })).json.data; assert.strictEqual(q.payment.feeAmount, 18000); assert.strictEqual(q.orderTotal, 500000);
    for (const wa of [300001, -5, 100.5, '100']) { const r = (await qt(B, { items: items('p500k'), paymentMethod: 'gateway', gatewayId: gwId, walletAmount: wa })).json.data; assert.strictEqual(r.ok, false, String(wa)); }
    const r = await call('POST', '/api/orders', { items: items('p500k'), shippingMethod: 'std', paymentMethod: 'gateway', gatewayId: gwId, walletAmount: 999999999, acceptTerms: true, address: addr('09121110002'), requestId: 'tamper-0001' }, B); assert.strictEqual(r.status, 400);
    assert(!db.peek('orders').some((o) => o.requestId === 'tamper-0001'));
  });
  await t('پرداخت اینترنتی تحت درگاه نامعتبر/ناموجود/آرشیو → رد؛ مبلغ بسیار کم (زیر حداقل درگاه) → رد', async () => {
    assert.strictEqual((await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: 'gw_nope' })).json.data.ok, false);
    assert.strictEqual((await qt(A, { items: items('p1m'), paymentMethod: 'gateway', gatewayId: snapId })).json.data.ok, false);
    await db.transaction(['products'], (d) => { d.products.push(mkProd('ptiny', 500)); }); assert.strictEqual((await qt(A, { items: items('ptiny'), paymentMethod: 'gateway', gatewayId: gwId })).json.data.issues[0].code, 'amount_too_low');
  });

  console.log('— Integration: چرخه پرداخت با Zarinpal (mock) —');
  const checkoutBody = (who, phone, prodId, extra = {}) => ({ items: items(prodId), shippingMethod: 'std', paymentMethod: 'gateway', gatewayId: gwId, acceptTerms: true, address: addr(phone), ...extra });
  let okOrder; let okPay;
  await t('درخواست پرداخت: مبلغ به «ریال» ×۱۰ (۱٬۰۹۰٬۰۰۰ تومان → ۱۰٬۹۰۰٬۰۰۰ ریال)، redirect به StartPay واقعی (payment.zarinpal.com)، سفارش «در انتظار پرداخت»', async () => {
    const stock0 = prod('p1m').stock; const n0 = zp.calls.length;
    const r = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p1m', { requestId: 'gw-order-0001' }), A); assert.strictEqual(r.status, 201, r.raw);
    okOrder = r.json.data.order; okPay = db.peek('payments').find((p) => p.orderId === okOrder.id);
    const req = zp.calls.slice(n0).find((c) => c.path.endsWith('/request.json')); assert.strictEqual(req.body.amount, 10900000); assert.strictEqual(req.body.merchant_id, MERCHANT); assert(req.url.startsWith('https://payment.zarinpal.com/')); assert.strictEqual(req.body.callback_url, 'http://localhost:3000/api/payments/callback/' + okPay.ref);
    assert(r.json.data.payment.redirectUrl.startsWith('https://payment.zarinpal.com/pg/StartPay/A')); assert.strictEqual(okOrder.paymentStatus, 'pending'); assert.strictEqual(okOrder.gatewayFee, 90000); assert.strictEqual(okOrder.payableTotal, 1090000); assert.strictEqual(okOrder.total, 1000000);
    assert.strictEqual(okPay.status, 'redirected'); assert.strictEqual(prod('p1m').stock, stock0 - 1); assert(!order(okOrder.id).payments); assert.strictEqual(wal('u_a').balance, 2000000);
  });
  await t('snapshot سفارش: درگاه، نام، کارمزد، مبالغ — و تغییر بعدی کارمزد/نام فاکتور را عوض نمی‌کند', async () => {
    const s = order(okOrder.id).paymentSnapshot; assert.deepStrictEqual([s.method, s.gatewayId, s.provider, s.feeBps, s.feeAmount, s.walletPortion, s.externalBase, s.externalTotal, s.orderTotal, s.payable], ['gateway', gwId, 'zarinpal', 900, 90000, 0, 1000000, 1090000, 1000000, 1090000]);
    const before = JSON.stringify(order(okOrder.id).paymentSnapshot); await setFee(gwId, 14); await call('PATCH', `/api/admin/gateways/${gwId}`, { displayName: 'نام جدید' }, O);
    assert.strictEqual(JSON.stringify(order(okOrder.id).paymentSnapshot), before); assert.strictEqual(db.peek('payments').find((p) => p.id === okPay.id).gatewaySnapshot.feeBps, 900);
    await setFee(gwId, 9); await call('PATCH', `/api/admin/gateways/${gwId}`, { displayName: 'زرین‌پال' }, O);
  });
  await t('callback جعلی: ref ناموجود، authority نادرست، بدون authority ⇒ هیچ تغییری (سفارش pending)', async () => {
    let r = await call('GET', '/api/payments/callback/PAY-FAKE?Authority=A1&Status=OK'); assert.strictEqual(r.status, 302); assert(r.location.startsWith('/?pay=invalid'));
    r = await call('GET', `/api/payments/callback/${okPay.ref}?Authority=WRONGAUTH&Status=OK`); assert(r.location.includes('pay=invalid') || r.location.startsWith('/?pay=invalid'));
    r = await call('GET', `/api/payments/callback/${okPay.ref}?Status=OK`); assert(r.location.startsWith('/?pay=invalid'));
    assert.strictEqual(order(okOrder.id).paymentStatus, 'pending'); assert.strictEqual(db.peek('payments').find((p) => p.id === okPay.id).status, 'redirected');
  });
  await t('Status=OK در URL به‌تنهایی کافی نیست: وقتی درگاه تأیید نکند ⇒ ناموفق، سفارش لغو، انبار برگردانده، پولی ثبت نمی‌شود', async () => {
    const r0 = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p1m', { requestId: 'gw-fail-0001' }), A); const o = r0.json.data.order; const p = db.peek('payments').find((x) => x.orderId === o.id); const stockMid = prod('p1m').stock;
    zp.failAuth.add(p.authority); const r = await call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}&Status=OK`); assert(r.location.includes('pay=failed'));
    assert.strictEqual(order(o.id).paymentStatus, 'failed'); assert.strictEqual(order(o.id).status, 'cancelled'); assert.strictEqual(prod('p1m').stock, stockMid + 1); assert(!order(o.id).payments); assert.strictEqual(db.peek('payments').find((x) => x.id === p.id).status, 'failed');
    assert.strictEqual(wal('u_a').balance, 2000000); assert(db.peek('notifications').some((n) => n.userId === 'u_a' && n.type === 'payment_failed'));
  });
  await t('تأیید موفق: سفارش «پرداخت‌شده»، مبلغ‌ها = کیف+درگاه (با کارمزد)، شناسه مرجع بانک و ۴ رقم کارت ذخیره؛ مبلغ تأیید به ریال', async () => {
    const n0 = zp.calls.length; const r = await call('GET', `/api/payments/callback/${okPay.ref}?Authority=${okPay.authority}&Status=OK`); assert(r.location.includes(`/orders.html?id=${okOrder.id}`) && r.location.includes('pay=success'));
    const v = zp.calls.slice(n0).find((c) => c.path.endsWith('/verify.json')); assert.strictEqual(v.body.amount, 10900000); assert.strictEqual(v.body.authority, okPay.authority);
    const o = order(okOrder.id); assert.strictEqual(o.paymentStatus, 'paid'); assert.strictEqual(o.paidAmount, 1090000); assert.strictEqual(o.payments.length, 1); assert.strictEqual(o.payments[0].feeAmount, 90000); assert.strictEqual(o.payments[0].amount, 1090000); assert.strictEqual(o.status, 'pending');
    const p = db.peek('payments').find((x) => x.id === okPay.id); assert.strictEqual(p.status, 'verified'); assert(p.refId); assert.strictEqual(p.cardPan, '9999'); assert(!JSON.stringify(p).includes('603799'));
    assert(db.peek('notifications').some((n) => n.userId === 'u_a' && n.type === 'payment_success'));
  });
  await t('callback تکراری: بدون اثر مضاعف (نه پرداخت دوم، نه اعلان دوم، نه تماس دوباره با درگاه)', async () => {
    const o = order(okOrder.id); const nn = db.peek('notifications').length; const n0 = zp.calls.length; const r = await call('GET', `/api/payments/callback/${okPay.ref}?Authority=${okPay.authority}`); assert(r.location.includes('pay=success'));
    assert.strictEqual(order(okOrder.id).payments.length, o.payments.length); assert.strictEqual(db.peek('notifications').length, nn); assert.strictEqual(zp.calls.length, n0);
  });
  await t('هم‌زمانی: ۶ callback هم‌زمان برای یک پرداخت ⇒ دقیقاً یک نهایی‌سازی (کارمزد یک‌بار)', async () => {
    const r0 = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p500k', { requestId: 'gw-conc-0001' }), A); const o = r0.json.data.order; const p = db.peek('payments').find((x) => x.orderId === o.id);
    const rs = await Promise.all(Array.from({ length: 6 }, () => call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}`))); assert(rs.every((x) => x.location.includes('pay=success')));
    const f = order(o.id); assert.strictEqual(f.payments.length, 1); assert.strictEqual(f.paidAmount, 545000); assert.strictEqual(db.peek('notifications').filter((n) => n.dedupeKey === 'pay:' + p.id).length, 1);
  });
  await t('مبلغ نادرست در سمت درگاه (mock امضا نمی‌کند): تأیید رد می‌شود', async () => {
    const r0 = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p500k', { requestId: 'gw-amt-0001' }), A); const p = db.peek('payments').find((x) => x.orderId === r0.json.data.order.id);
    zp.amounts[p.authority] = 1; const r = await call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}`); assert(r.location.includes('pay=failed')); assert.strictEqual(order(p.orderId).paymentStatus, 'failed');
  });
  await t('خطای شبکه هنگام verify: pending می‌ماند (نه موفق، نه لغو)؛ بعداً با جاروکننده نهایی می‌شود', async () => {
    const r0 = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p500k', { requestId: 'gw-net-0001' }), A); const o = r0.json.data.order; const p = db.peek('payments').find((x) => x.orderId === o.id);
    zp.netVerify = true; const r = await call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}`); assert(r.location.includes('pay=pending')); assert.strictEqual(order(o.id).paymentStatus, 'pending'); assert(db.peek('payments').find((x) => x.id === p.id).errors.length >= 1);
    zp.netVerify = false; const s = await paySvc.sweep(Date.now() + 3600e3); assert(s.verified >= 1); assert.strictEqual(order(o.id).paymentStatus, 'paid');
  });
  await t('جاروکننده: پرداخت منقضی‌ناپرداخت ⇒ ناموفق؛ بدون authority ⇒ منقضی؛ سفارش لغو، انبار برگردانده', async () => {
    const r0 = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p500k', { requestId: 'gw-exp-0001' }), A); const o = r0.json.data.order; const p = db.peek('payments').find((x) => x.orderId === o.id); const stock = prod('p500k').stock;
    zp.failAuth.add(p.authority); await paySvc.sweep(Date.now() + 3600e3); assert.strictEqual(order(o.id).status, 'cancelled'); assert.strictEqual(prod('p500k').stock, stock + 1);
    await db.transaction(['payments'], (d) => { const x = d.payments.push({ ...JSON.parse(JSON.stringify(p)), id: 'py_noauth', ref: 'PAY-NOAUTH', orderId: o.id, status: 'created', authority: undefined, errors: [] }); void x; });
    await db.transaction(['payments'], (d) => { d.payments.find((x) => x.id === 'py_noauth').status = 'created'; }); const s = await paySvc.sweep(Date.now() + 3600e3); assert(s.expired >= 1); assert.strictEqual(db.peek('payments').find((x) => x.id === 'py_noauth').status, 'expired');
  });
  await t('خطای ایجاد درخواست در درگاه: ۵۰۲، سفارش لغو، انبار و رزرو کیف پول برگردانده می‌شود', async () => {
    zp.request = 'fail'; const stock = prod('p500k').stock; const w0 = wal('u_b'); const r = await call('POST', '/api/orders', checkoutBody(B, '09121110002', 'p500k', { useWallet: true, requestId: 'gw-req-fail' }), B);
    zp.request = 'ok'; assert.strictEqual(r.status, 502); const o = db.peek('orders').find((x) => x.requestId === 'gw-req-fail'); assert.strictEqual(o.status, 'cancelled'); assert.strictEqual(prod('p500k').stock, stock);
    assert.deepStrictEqual([wal('u_b').balance, wal('u_b').held], [w0.balance, w0.held]); assert(reconcileOk());
    zp.request = '5xx'; assert.strictEqual((await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p500k', { requestId: 'gw-req-5xx' }), A)).status, 502); zp.request = 'ok';
  });
  await t('ثبت تکراری با همان requestId: سفارش/پرداخت/رزرو تکراری ندارد', async () => {
    const n = db.peek('payments').length; const r = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p1m', { requestId: 'gw-order-0001' }), A); assert.strictEqual(r.json.data.duplicate, true); assert.strictEqual(db.peek('payments').length, n);
  });

  console.log('— Integration: کیف پول + درگاه (ترکیبی)، بازگشت وجه، شارژ —');
  let mixO; let mixP;
  await t('ترکیبی: رزرو ۳۰۰٬۰۰۰ در کیف پول، درگاه ۲۱۸٬۰۰۰ (×۱۰ ریال)، موجودی قابل خرج فوراً کم می‌شود', async () => {
    const n0 = zp.calls.length; const r = await call('POST', '/api/orders', checkoutBody(B, '09121110002', 'p500k', { useWallet: true, requestId: 'gw-mix-0001' }), B); assert.strictEqual(r.status, 201, r.raw);
    mixO = r.json.data.order; mixP = db.peek('payments').find((p) => p.orderId === mixO.id); assert.deepStrictEqual([mixO.paymentSnapshot.walletPortion, mixO.paymentSnapshot.externalBase, mixO.gatewayFee, mixO.paymentSnapshot.externalTotal], [300000, 200000, 18000, 218000]);
    assert.strictEqual(zp.calls.slice(n0).find((c) => c.path.endsWith('/request.json')).body.amount, 2180000); assert.deepStrictEqual([wal('u_b').balance, wal('u_b').held], [0, 300000]); assert(reconcileOk());
    assert(db.peek('wallet_ledger').some((e) => e.type === 'checkout_hold' && e.relatedId === mixO.id && e.availableDelta === -300000));
  });
  await t('ترکیبی موفق: رزرو مصرف می‌شود (checkout_settle)، سفارش پرداخت‌شده با دو رکورد (کیف پول + درگاه)، جمع = ۵۱۸٬۰۰۰', async () => {
    await call('GET', `/api/payments/callback/${mixP.ref}?Authority=${mixP.authority}`); const o = order(mixO.id);
    assert.strictEqual(o.paymentStatus, 'paid'); assert.deepStrictEqual(o.payments.map((p) => [p.method, p.amount]), [['wallet', 300000], ['gateway', 218000]]); assert.strictEqual(o.paidAmount, 518000);
    assert.deepStrictEqual([wal('u_b').balance, wal('u_b').held], [0, 0]); assert(db.peek('wallet_ledger').some((e) => e.type === 'checkout_settle' && e.relatedId === mixO.id)); assert(reconcileOk());
    await call('GET', `/api/payments/callback/${mixP.ref}?Authority=${mixP.authority}`); assert.strictEqual(db.peek('wallet_ledger').filter((e) => e.type === 'checkout_settle' && e.relatedId === mixO.id).length, 1);
  });
  await t('بازگشت وجه ترکیبی: «ناموجود» ⇒ کل ۵۱۸٬۰۰۰ (شامل کارمزد درگاه) یک‌بار به کیف پول؛ رکوردهای پرداخت اصلی دست‌نخورده', async () => {
    const r = await call('PATCH', `/api/admin/orders/${mixO.id}/status`, { status: 'unavailable' }, O); assert.strictEqual(r.status, 200, r.raw);
    const o = order(mixO.id); assert.strictEqual(o.refund.amount, 518000); assert.strictEqual(wal('u_b').balance, 518000); assert.strictEqual(o.payments.length, 2); assert.strictEqual(o.paymentStatus, 'refunded');
    assert.strictEqual((await call('PATCH', `/api/admin/orders/${mixO.id}/status`, { status: 'cancelled' }, O)).status, 409); assert.strictEqual(wal('u_b').balance, 518000); assert(reconcileOk());
  });
  await t('ترکیبی ناموفق: رزرو کیف پول دقیقاً برمی‌گردد (checkout_release) و فقط یک‌بار', async () => {
    const w0 = wal('u_b'); const r0 = await call('POST', '/api/orders', checkoutBody(B, '09121110002', 'p500k', { walletAmount: 300000, requestId: 'gw-mix-fail' }), B); assert.strictEqual(r0.status, 201, r0.raw); const o = r0.json.data.order; const p = db.peek('payments').find((x) => x.orderId === o.id);
    assert.deepStrictEqual([wal('u_b').balance, wal('u_b').held], [w0.balance - 300000, 300000]); zp.failAuth.add(p.authority);
    await call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}`); await call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}`);
    assert.deepStrictEqual([wal('u_b').balance, wal('u_b').held], [w0.balance, 0]); assert.strictEqual(db.peek('wallet_ledger').filter((e) => e.type === 'checkout_release' && e.relatedId === o.id).length, 1); assert(reconcileOk());
  });
  await t('هم‌زمانی: ۵ سفارش ترکیبی هم‌زمان با یک موجودی ⇒ موجودی هرگز منفی نمی‌شود و مجموع رزروها از موجودی بیشتر نیست', async () => {
    await credit('u_c', 400000, 'c-fund'); const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => call('POST', '/api/orders', checkoutBody(C, '09121110003', 'p500k', { useWallet: true, requestId: 'gw-c-conc-' + i }), C)));
    assert(rs.every((r) => r.status === 201)); const holds = db.peek('wallet_ledger').filter((e) => e.userId === 'u_c' && e.type === 'checkout_hold');
    assert.strictEqual(holds.length, 1); assert.strictEqual(holds[0].heldDelta, 400000); assert(wal('u_c').balance >= 0 && wal('u_c').held === 400000); assert(reconcileOk());
  });
  await t('آداپتور zarinpal-node-sdk: inquiry (inquirePayment)، parseCallback و خطای اعتبارسنجی شناسه نامعتبر', async () => {
    const auth = 'A' + '1'.repeat(35);
    zp.inquiry = { status: 'PAID', ref_id: 9001234 };
    const inq = await zarinpal.inquirePayment({ credentials: { merchantId: MERCHANT }, authority: auth });
    assert.strictEqual(inq.status, 'verified'); assert.strictEqual(inq.refId, '9001234');
    zp.inquiry = { status: 'FAILED' };
    const inq2 = await zarinpal.inquirePayment({ credentials: { merchantId: MERCHANT }, authority: auth });
    assert.strictEqual(inq2.status, 'failed');
    zp.inquiry = null;
    const p1 = zarinpal.parseCallback({ query: { Authority: auth, Status: 'OK' } });
    assert.deepStrictEqual(p1, { authority: auth, ok: true });
    const p2 = zarinpal.parseCallback({ authority: auth, status: 'NOK' });
    assert.deepStrictEqual(p2, { authority: auth, ok: false });
    const badVer = await zarinpal.verifyPayment({ credentials: { merchantId: MERCHANT }, authority: 'BAD', amountToman: 1000 });
    assert.strictEqual(badVer.status, 'failed'); assert.strictEqual(badVer.code, 'INVALID_AUTHORITY');
  });
  let topRef;
  await t('شارژ: پیش‌نمایش X + کارمزد ۹٪؛ مبالغ نامعتبر رد؛ موجودی قبل از تأیید تغییر نمی‌کند', async () => {
    const q = await call('POST', '/api/wallet/topup/quote', { amount: 1000000, gatewayId: gwId }, A); assert.deepStrictEqual([q.json.data.feeAmount, q.json.data.payable], [90000, 1090000]);
    for (const amount of [999, -5, 100.5, '5000', 1e12]) assert.strictEqual((await call('POST', '/api/wallet/topup', { amount, gatewayId: gwId }, A)).status, 400);
    assert.strictEqual((await call('POST', '/api/wallet/topup', { amount: 50000, gatewayId: snapId }, A)).status, 409);
    const before = wal('u_a').balance; const n0 = zp.calls.length; const r = await call('POST', '/api/wallet/topup', { amount: 1000000, gatewayId: gwId }, A); assert.strictEqual(r.status, 201); topRef = r.json.data.ref;
    assert.strictEqual(zp.calls.slice(n0).find((c) => c.path.endsWith('/request.json')).body.amount, 10900000); assert.strictEqual(wal('u_a').balance, before);
  });
  await t('شارژ موفق: دقیقاً X (نه کارمزد) اضافه می‌شود؛ callback تکراری/هم‌زمان کیف پول را دوباره شارژ نمی‌کند', async () => {
    const before = wal('u_a').balance; const a = authOf(topRef);
    const rs = await Promise.all(Array.from({ length: 4 }, () => call('GET', `/api/payments/callback/${topRef}?Authority=${a}`))); assert(rs.every((r) => r.location.startsWith('/wallet.html') && r.location.includes('pay=success')));
    assert.strictEqual(wal('u_a').balance, before + 1000000); assert.strictEqual(db.peek('wallet_ledger').filter((e) => e.type === 'topup' && e.idempotencyKey && e.idempotencyKey.startsWith('topup:')).length, 1); assert(reconcileOk());
  });
  await t('شارژ ناموفق: هیچ اعتباری ثبت نمی‌شود', async () => {
    const before = wal('u_a').balance; const r = await call('POST', '/api/wallet/topup', { amount: 20000, gatewayId: gwId }, A); const ref = r.json.data.ref; zp.failAuth.add(authOf(ref));
    const cb = await call('GET', `/api/payments/callback/${ref}?Authority=${authOf(ref)}&Status=OK`); assert(cb.location.includes('pay=failed')); assert.strictEqual(wal('u_a').balance, before);
  });
  await t('کاربر دیگر پرداخت من را نمی‌بیند/بررسی نمی‌کند (۴۰۴)؛ مالک فهرست پرداخت‌ها را می‌بیند و ادمین نه', async () => {
    assert.strictEqual((await call('GET', `/api/payments/${topRef}`, undefined, B)).status, 404); assert.strictEqual((await call('POST', `/api/payments/${topRef}/recheck`, {}, B)).status, 404); assert.strictEqual((await call('GET', `/api/payments/${topRef}`, undefined, A)).status, 200);
    const l = await call('GET', '/api/admin/payments', undefined, O); assert.strictEqual(l.status, 200); assert(!l.raw.includes(MERCHANT)); assert.strictEqual((await call('GET', '/api/admin/payments', undefined, AD)).status, 403);
    const dg = await call('GET', `/api/admin/gateways/${gwId}/diagnostics`, undefined, O); assert.strictEqual(dg.status, 200); assert(!dg.raw.includes(MERCHANT)); assert(dg.json.data.totals.verified >= 2);
  });
  await t('حذف امن: درگاه دارای پرداخت معلق حذف نمی‌شود؛ پس از پایان، آرشیو می‌شود و سفارش‌های قبلی snapshot خود را حفظ می‌کنند', async () => {
    const r0 = await call('POST', '/api/orders', checkoutBody(A, '09121110001', 'p500k', { requestId: 'gw-arch-0001' }), A); const p = db.peek('payments').find((x) => x.orderId === r0.json.data.order.id);
    assert.strictEqual((await call('DELETE', `/api/admin/gateways/${gwId}`, undefined, O)).status, 409); assert.strictEqual((await call('PATCH', `/api/admin/gateways/${gwId}`, { credentials: { merchantId: MERCHANT2 } }, O)).status, 409);
    await call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}`);
    await paySvc.sweep(Date.now() + 3600e3); // پرداخت‌های معلق باقیمانده از تست‌های قبلی تعیین تکلیف شوند
    const snap = JSON.stringify(order(okOrder.id).paymentSnapshot); assert.strictEqual((await call('DELETE', `/api/admin/gateways/${gwId}`, undefined, O)).status, 200);
    assert(db.peek('gateways').find((g) => g.id === gwId).archived); assert.strictEqual((await call('GET', '/api/admin/gateways', undefined, O)).json.data.items.find((g) => g.id === gwId), undefined);
    assert.strictEqual((await call('GET', '/api/checkout/gateways')).json.data.items.length, 0); assert.strictEqual(JSON.stringify(order(okOrder.id).paymentSnapshot), snap); assert(db.peek('payments').some((x) => x.gatewayId === gwId));
  });

  console.log('— Integration: کد تخفیف و کمیسیون محصول —');
  const gw2 = (await mkGw({ displayName: 'زرین‌پال (جدید)', feePercent: 0 })).json.data.gateway.id; await call('POST', `/api/admin/gateways/${gw2}/activate`, {}, O); void gw2;
  let cp1;
  await t('کد تخفیف: ایجاد/اعتبارسنجی/تکراری؛ مشتری و ادمین دسترسی ندارند', async () => {
    assert.strictEqual((await call('GET', '/api/admin/coupons', undefined, A)).status, 403); assert.strictEqual((await call('POST', '/api/admin/coupons', { code: 'X1Y2Z3', percent: 10 }, AD)).status, 403);
    for (const bad of [{ code: 'ab', percent: 10 }, { code: 'GOOD1', percent: 0 }, { code: 'GOOD1', percent: 95 }, { code: 'GOOD1', percent: 'x' }, { code: 'GOOD1', percent: 10, maxUses: 0 }, { code: 'GOOD1', percent: 10, expiresAt: 'zzz' }, { code: 'GOOD1', percent: 10, minOrder: -1 }]) assert.strictEqual((await call('POST', '/api/admin/coupons', bad, O)).status, 400, JSON.stringify(bad));
    const r = await call('POST', '/api/admin/coupons', { code: 'save10', percent: 10, minOrder: 100000, maxUses: 100, active: true }, O); assert.strictEqual(r.status, 201, r.raw); cp1 = r.json.data.coupon; assert.strictEqual(cp1.code, 'SAVE10');
    assert.strictEqual((await call('POST', '/api/admin/coupons', { code: 'SAVE10', percent: 5, active: true }, O)).status, 409);
  });
  await t('محاسبه با کد: ۱۰٪ روی کالای پس از تخفیف محصول (محصول ۲۰٪ تخفیف‌دار: ۸۰۰٬۰۰۰ → کد ۸۰٬۰۰۰)؛ حروف کوچک/بزرگ بی‌اهمیت', async () => {
    const q = (await qt(A, { items: items('pdisc'), couponCode: ' save10 ' })).json.data; assert.strictEqual(q.subtotal, 1000000); assert.strictEqual(q.productDiscount, 200000); assert.strictEqual(q.couponDiscount, 80000); assert.strictEqual(q.orderTotal, 720000); assert.strictEqual(q.coupon.percent, 10);
  });
  await t('کد نامعتبر: ناموجود، غیرفعال، منقضی، سقف تکمیل، کمتر از حداقل سفارش', async () => {
    const mk = (b) => call('POST', '/api/admin/coupons', b, O); const reason = async (code) => (await qt(A, { items: items('p1m'), couponCode: code })).json.data.issues[0].reason;
    await mk({ code: 'OFF1', percent: 5, active: false }); await mk({ code: 'OLD1', percent: 5, active: true, expiresAt: '2020-01-01' }); await mk({ code: 'FULL1', percent: 5, active: true, maxUses: 1 }); await mk({ code: 'BIG1', percent: 5, active: true, minOrder: 99999999 });
    await db.transaction(['coupons'], (d) => { d.coupons.find((c) => c.code === 'FULL1').usedCount = 1; });
    assert.deepStrictEqual([await reason('NOPE'), await reason('OFF1'), await reason('OLD1'), await reason('FULL1'), await reason('BIG1')], ['not_found', 'inactive', 'expired', 'exhausted', 'min_order']);
    const r = await call('POST', '/api/orders', { items: items('p1m'), shippingMethod: 'std', paymentMethod: 'wallet', couponCode: 'OLD1', acceptTerms: true, address: addr('09121110001'), requestId: 'cp-bad-0001' }, A); assert.strictEqual(r.status, 409); assert.strictEqual(r.json.error.code, 'COUPON_INVALID');
  });
  await t('ثبت سفارش با کد: snapshot غیرقابل‌تغییر؛ مصرف رزرو؛ تغییر بعدی کد/درصد سفارش قدیمی را عوض نمی‌کند', async () => {
    await credit('u_a', 5000000, 'a-fund-cp'); const r = await call('POST', '/api/orders', { items: items('pdisc'), shippingMethod: 'std', paymentMethod: 'wallet', couponCode: 'save10', acceptTerms: true, address: addr('09121110001'), requestId: 'cp-ok-0001' }, A); assert.strictEqual(r.status, 201, r.raw);
    const o = r.json.data.order; assert.deepStrictEqual([o.couponDiscount, o.coupon.code, o.coupon.percentBps, o.coupon.amount, o.total, o.paidAmount], [80000, 'SAVE10', 1000, 80000, 720000, 720000]);
    assert.strictEqual(db.peek('coupons').find((c) => c.id === cp1.id).usedCount, 1); assert.strictEqual(db.peek('coupon_usages').filter((u) => u.orderId === o.id).length, 1);
    await call('PATCH', `/api/admin/coupons/${cp1.id}`, { percent: 50 }, O); assert.strictEqual(order(o.id).couponDiscount, 80000); await call('PATCH', `/api/admin/coupons/${cp1.id}`, { percent: 10 }, O);
    const u = await call('GET', `/api/admin/coupons/${cp1.id}/usages`, undefined, O); assert.strictEqual(u.json.data.items.length, 1);
  });
  await t('Race: کد با سقف ۱ و ۵ سفارش هم‌زمان ⇒ دقیقاً یک سفارش موفق، بقیه COUPON_INVALID', async () => {
    await call('POST', '/api/admin/coupons', { code: 'ONCE1', percent: 10, active: true, maxUses: 1 }, O); await credit('u_a', 9000000, 'a-fund-race');
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => call('POST', '/api/orders', { items: items('p500k'), shippingMethod: 'std', paymentMethod: 'wallet', couponCode: 'ONCE1', acceptTerms: true, address: addr('09121110001'), requestId: 'cp-race-' + i }, A)));
    assert.strictEqual(rs.filter((r) => r.status === 201).length, 1); assert(rs.filter((r) => r.status !== 201).every((r) => r.json.error.code === 'COUPON_INVALID')); assert.strictEqual(db.peek('coupons').find((c) => c.code === 'ONCE1').usedCount, 1); assert(reconcileOk());
  });
  await t('ناموفق‌شدن پرداخت درگاه، مصرف کد تخفیف را آزاد می‌کند', async () => {
    await call('POST', '/api/admin/coupons', { code: 'REL1', percent: 10, active: true, maxUses: 1 }, O);
    const r0 = await call('POST', '/api/orders', { items: items('p500k'), shippingMethod: 'std', paymentMethod: 'gateway', gatewayId: gw2, couponCode: 'REL1', acceptTerms: true, address: addr('09121110001'), requestId: 'cp-rel-0001' }, A); const p = db.peek('payments').find((x) => x.orderId === r0.json.data.order.id);
    assert.strictEqual(db.peek('coupons').find((c) => c.code === 'REL1').usedCount, 1); zp.failAuth.add(p.authority); await call('GET', `/api/payments/callback/${p.ref}?Authority=${p.authority}`);
    assert.strictEqual(db.peek('coupons').find((c) => c.code === 'REL1').usedCount, 0); assert.strictEqual(db.peek('coupon_usages').find((u) => u.orderId === p.orderId).status, 'released');
  });
  await t('آرشیو کد: دیگر معتبر نیست ولی تاریخچه می‌ماند', async () => {
    assert.strictEqual((await call('DELETE', `/api/admin/coupons/${cp1.id}`, undefined, O)).status, 200); assert.strictEqual((await qt(A, { items: items('p1m'), couponCode: 'SAVE10' })).json.data.issues[0].reason, 'not_found'); assert(db.peek('coupon_usages').some((u) => u.couponId === cp1.id));
  });
  await t('کمیسیون محصول ۵٪: خط جداگانه؛ مستقل از کارمزد درگاه/ارسال/تخفیف؛ با کد تخفیف روی خالص هر خط', async () => {
    const q = (await qt(A, { items: items('pcomm'), paymentMethod: 'gateway', gatewayId: gw2 })).json.data; assert.deepStrictEqual([q.commissionTotal, q.orderTotal, q.payment.feeAmount], [50000, 1050000, 0]);
    await call('POST', '/api/admin/coupons', { code: 'COM10', percent: 10, active: true }, O); const q2 = (await qt(A, { items: items('pcomm'), couponCode: 'COM10' })).json.data; assert.strictEqual(q2.couponDiscount, 100000); assert.strictEqual(q2.commissionTotal, 45000); assert.strictEqual(q2.orderTotal, 945000);
    await call('PATCH', `/api/admin/gateways/${gw2}`, { feePercent: 10, feeEnabled: true }, O); const q3 = (await qt(A, { items: items('pcomm'), paymentMethod: 'gateway', gatewayId: gw2 })).json.data; assert.deepStrictEqual([q3.commissionTotal, q3.payment.feeAmount, q3.payment.externalBase], [50000, 105000, 1050000]);
    await call('PATCH', `/api/admin/gateways/${gw2}`, { feePercent: 0 }, O);
  });
  await t('سفارش با کمیسیون: snapshot هر خط و جمع؛ تغییر بعدی کمیسیون محصول فاکتور قدیمی را عوض نمی‌کند؛ نمای مدیر مبلغ را نشان می‌دهد', async () => {
    const r = await call('POST', '/api/orders', { items: items('pcomm', 2), shippingMethod: 'std', paymentMethod: 'wallet', acceptTerms: true, address: addr('09121110001'), requestId: 'comm-ok-0001' }, A); assert.strictEqual(r.status, 201, r.raw); const o = r.json.data.order;
    assert.deepStrictEqual([o.serviceFee, o.items[0].commissionBps, o.items[0].commissionAmount, o.total], [100000, 500, 100000, 2100000]);
    const pr = await call('PATCH', '/api/admin/products/pcomm', { commissionPercent: 12.5 }, O); assert.strictEqual(pr.status, 200, pr.raw); assert.strictEqual(pr.json.data.commissionPercent, 12.5); assert.strictEqual(pr.json.data.commissionAmount, 125000); assert.strictEqual(order(o.id).serviceFee, 100000);
    for (const bad of [-1, 51, 2.555, 'x']) assert.strictEqual((await call('PATCH', '/api/admin/products/pcomm', { commissionPercent: bad }, O)).status, 400);
    assert.strictEqual((await call('PATCH', '/api/admin/products/pcomm', { commissionPercent: 0 }, O)).json.data.commissionAmount, 0); assert.strictEqual((await call('GET', '/api/admin/products?search=pcomm', undefined, O)).status, 200);
    assert(!(await call('GET', '/api/products')).raw.includes('commission'));
  });
  await t('محصول با کمیسیون ۰٪ و سفارش dev_simulated (رفتار قبلی) دست‌نخورده کار می‌کند', async () => {
    const r = await call('POST', '/api/orders', { items: items('p500k'), shippingMethod: 'std', paymentMethod: 'dev_simulated', acceptTerms: true, address: addr('09121110001'), requestId: 'dev-sim-0001' }, A); assert.strictEqual(r.status, 201, r.raw); assert.strictEqual(r.json.data.order.total, 500000); assert.strictEqual(r.json.data.order.paymentStatus, 'unpaid'); assert.strictEqual(r.json.data.order.gatewayFee, 0);
  });
  await t('پاکسازی/ارتقای خودکار درگاه قدیمی sandbox به production در bootstrap', async () => {
    await db.transaction(['gateways'], (d) => { const g = d.gateways.find((x) => !x.archived && x.provider === 'zarinpal'); if (g) g.mode = 'sandbox'; });
    process.env.ZARINPAL_MERCHANT_ID = MERCHANT;
    await require('../src/bootstrap').autoSetupGateway({ log() {}, warn() {}, error() {} });
    delete process.env.ZARINPAL_MERCHANT_ID;
    assert(db.peek('gateways').filter((x) => !x.archived).every((x) => x.mode === 'production'));
  });
  await t('در پایان: هیچ کیف پولی منفی نیست، دفتر کل می‌خواند، authority یکتاست و هیچ راز خامی در داده‌ها/لاگ ممانعت‌شده نیست', async () => {
    assert(db.peek('wallets').every((w) => w.balance >= 0 && w.held >= 0)); assert(reconcileOk());
    const auths = db.peek('payments').map((p) => p.authority).filter(Boolean); assert.strictEqual(new Set(auths).size, auths.length);
    for (const f of ['payments.json', 'orders.json', 'audit_log.json', 'notifications.json', 'wallet_ledger.json']) { const s = fs.readFileSync(path.join(tmp, f), 'utf8'); assert(!s.includes(MERCHANT) && !s.includes(MERCHANT2), f); }
  });

  server.close(); await db.idle();
  console.log(`\nنتیجه مرحله ۴: ${pass} موفق، ${fail} ناموفق`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
