'use strict';
// تست‌های مرحله ۳: کیف پول، دفتر کل، برداشت، پرداخت با کیف پول، بازگشت وجه (درون‌پروسه، دیتابیس موقت)
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-s3-'));
process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.COOKIE_SECURE = 'false';
const db = require('../src/db'); const mail = require('../src/services/mail'); const sessions = require('../src/sessions'); const W = require('../src/services/wallet');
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
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* */ } resolve({ status: res.statusCode, json }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const mkUser = (id, role, extra = {}) => ({ id, name: id, email: id + '@example.com', phone: extra.phone || '', city: '', address: '', postalCode: '', passwordHash: '', role, active: true, emailVerified: true, phoneVerified: !!extra.phone, createdAt: new Date().toISOString(), ...extra });
const wal = (id) => db.peek('wallets').find((w) => w.userId === id) || { balance: 0, held: 0 };
const addr = (phone) => ({ fullName: 'تست تست', phone, city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890' });
const VALID_CARD = '6037997000000019'; // Luhn معتبر (آزمایشی)
const luhnOk = (n) => { let s = 0; for (let i = 0; i < 16; i++) { let d = +n[15 - i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } s += d; } return s % 10 === 0; };
const mkSheba = () => { // شبای معتبر mod-97
  const body = '0170000000000000000000'.slice(0, 22); const tmpS = body + '1827' + '00'; let rem = 0; for (const c of tmpS) rem = (rem * 10 + +c) % 97; const cd = String(98 - rem).padStart(2, '0'); return 'IR' + cd + body;
};

(async () => {
  await db.init(); await require('../src/seed').seedCatalog();
  await db.transaction(['users'], (d) => { d.users.push(mkUser('u_a', 'customer', { phone: '09121110001' }), mkUser('u_b', 'customer', { phone: '09121110002' }), mkUser('u_nophone', 'customer'), mkUser('u_owner', 'owner'), mkUser('u_admin', 'admin')); });
  const app = require('../src/app').buildApp(); const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.on('listening', r)); base = 'http://127.0.0.1:' + server.address().port;
  const A = await sessions.create('u_a'); const B = await sessions.create('u_b'); const NP = await sessions.create('u_nophone'); const O = await sessions.create('u_owner'); const AD = await sessions.create('u_admin');
  const credit = (uid, amount, key) => db.transaction(['wallets', 'wallet_ledger'], (d) => W.credit(d, { userId: uid, type: 'topup', amount, idempotencyKey: key }));
  const product = () => db.peek('products').find((p) => p.active && p.stock >= 20);

  console.log('دفتر کل (سرویس)');
  await t('credit/debit، شناسه مرجع یکتا، موجودی = مجموع دفتر', async () => {
    const r = await credit('u_a', 1000000, 'k1'); assert(/^WT-/.test(r.entry.ref)); assert.strictEqual(wal('u_a').balance, 1000000);
    await db.transaction(['wallets', 'wallet_ledger'], (d) => W.debit(d, { userId: 'u_a', type: 'adjustment', amount: 250000, idempotencyKey: 'k2' }));
    assert.strictEqual(wal('u_a').balance, 750000); assert(W.reconcile(db.peek('wallets'), db.peek('wallet_ledger')).ok);
    assert.strictEqual(new Set(db.peek('wallet_ledger').map((e) => e.ref)).size, db.peek('wallet_ledger').length);
  });
  await t('Idempotency: تکرار همان کلید دوباره ثبت نمی‌شود؛ کلید با مبلغ دیگر → ۴۰۹', async () => {
    const before = db.peek('wallet_ledger').length; const r = await credit('u_a', 1000000, 'k1'); assert.strictEqual(r.replayed, true);
    assert.strictEqual(db.peek('wallet_ledger').length, before); assert.strictEqual(wal('u_a').balance, 750000);
    await assert.rejects(credit('u_a', 5, 'k1'), (e) => e.code === 'IDEMPOTENCY_CONFLICT');
  });
  await t('مبلغ نامعتبر: اعشار، صفر، منفی، رشته، بزرگ‌تر از سقف رد می‌شود', async () => {
    for (const bad of [100.5, 0, -5, '100', 1e15, NaN, Infinity]) await assert.rejects(credit('u_a', bad, 'bad' + String(bad)), (e) => e.code === 'VALIDATION');
    assert.strictEqual(wal('u_a').balance, 750000);
  });
  await t('برداشت بیش از موجودی → INSUFFICIENT_BALANCE و هیچ تغییری', async () => {
    const n = db.peek('wallet_ledger').length; await assert.rejects(db.transaction(['wallets', 'wallet_ledger'], (d) => W.debit(d, { userId: 'u_a', type: 'adjustment', amount: 999999999, idempotencyKey: 'big' })), (e) => e.code === 'INSUFFICIENT_BALANCE');
    assert.strictEqual(db.peek('wallet_ledger').length, n);
  });
  await t('ردیف‌های دفتر کل تغییرناپذیرند (snapshot قبل/بعد از عملیات بعدی یکی است)', async () => {
    const snap = JSON.stringify(db.peek('wallet_ledger')); await credit('u_b', 1000, 'imm1'); await credit('u_b', 2000, 'imm2');
    assert(JSON.stringify(db.peek('wallet_ledger')).startsWith(snap.slice(0, -1)));
  });
  await t('reconcile ناهماهنگی دستکاری‌شده را پیدا می‌کند', async () => {
    const w = JSON.parse(JSON.stringify(db.peek('wallets'))); w[0].balance += 1; assert.strictEqual(W.reconcile(w, db.peek('wallet_ledger')).ok, false);
  });

  console.log('کیف پول — API کاربر');
  await t('احراز هویت لازم؛ هر کاربر فقط کیف پول/تراکنش خودش را می‌بیند', async () => {
    assert.strictEqual((await call('GET', '/api/wallet')).status, 401);
    const a = await call('GET', '/api/wallet', undefined, A); assert.strictEqual(a.json.data.balance, 750000);
    const tx = await call('GET', '/api/wallet/transactions', undefined, A); assert(tx.json.data.items.length >= 2); assert(!JSON.stringify(tx.json).includes('u_b') && !JSON.stringify(tx.json).includes('idempotencyKey'));
    assert.strictEqual((await call('GET', '/api/wallet', undefined, NP)).json.data.balance, 0);
  });

  console.log('پرداخت سفارش با کیف پول');
  const orderBody = (p, phone, extra = {}) => ({ items: [{ productId: p.id, quantity: 1 }], shippingMethod: 'standard', paymentMethod: 'wallet', acceptTerms: true, address: addr(phone), ...extra });
  await credit('u_a', 30000000, 'fund-orders');
  let paidOrder;
  await t('wallet-only: سفارش «پرداخت‌شده»، دقیقاً مبلغ total کسر، رکورد پرداخت و ردیف دفتر کل', async () => {
    const p = product(); const before = wal('u_a').balance; const stock = p.stock;
    const r = await call('POST', '/api/orders', orderBody(p, '09121110001', { requestId: 'req-wallet-0001' }), A); assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    paidOrder = r.json.data.order; assert.strictEqual(paidOrder.paymentStatus, 'paid'); assert.strictEqual(paidOrder.paidAmount, paidOrder.total); assert.strictEqual(paidOrder.payments[0].method, 'wallet');
    assert.strictEqual(wal('u_a').balance, before - paidOrder.total); assert.strictEqual(db.peek('products').find((x) => x.id === p.id).stock, stock - 1);
    assert(db.peek('wallet_ledger').some((e) => e.type === 'order_payment' && e.relatedId === paidOrder.id && e.availableDelta === -paidOrder.total));
  });
  await t('ثبت دوباره با همان requestId: سفارش/کسر تکراری ندارد', async () => {
    const p = product(); const before = wal('u_a').balance; const r = await call('POST', '/api/orders', orderBody(p, '09121110001', { requestId: 'req-wallet-0001' }), A);
    assert.strictEqual(r.json.data.duplicate, true); assert.strictEqual(wal('u_a').balance, before);
  });
  await t('موجودی کافی نیست → ۴۰۹ و سفارش/موجودی انبار دست‌نخورده (rollback کامل)', async () => {
    const p = product(); const stock = db.peek('products').find((x) => x.id === p.id).stock; const orders = db.peek('orders').length;
    const r = await call('POST', '/api/orders', orderBody(p, '09121110002', { requestId: 'req-wallet-poor' }), B); assert.strictEqual(r.status, 409); assert.strictEqual(r.json.error.code, 'INSUFFICIENT_BALANCE');
    assert.strictEqual(db.peek('orders').length, orders); assert.strictEqual(db.peek('products').find((x) => x.id === p.id).stock, stock); assert.strictEqual(wal('u_b').balance, 3000);
  });
  await t('هم‌زمانی: ۸ سفارش هم‌زمان با موجودی برای ۳ سفارش → دقیقاً ۳ موفق، موجودی هرگز منفی نمی‌شود', async () => {
    const p = product(); const unit = (await call('POST', '/api/orders', orderBody(p, '09121110002', { requestId: 'probe-0001' }), B)).json; // دارای موجودی ناکافی؛ فقط برای فهمیدن قیمت از سفارش پرداخت‌شده قبلی
    void unit; const total = paidOrder.total; const target = await db.transaction(['wallets', 'wallet_ledger'], (d) => { const w = W.wallet(d, 'u_b'); return w.balance; });
    await credit('u_b', total * 3 - target, 'conc-fund'); assert.strictEqual(wal('u_b').balance, total * 3);
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => call('POST', '/api/orders', orderBody(p, '09121110002', { requestId: 'conc-req-' + i }), B)));
    const okN = results.filter((r) => r.status === 201).length; assert.strictEqual(okN, 3, results.map((r) => r.status).join(','));
    assert.strictEqual(wal('u_b').balance, 0); assert(W.reconcile(db.peek('wallets'), db.peek('wallet_ledger')).ok);
  });

  console.log('بازگشت وجه سفارش');
  await t('مالک «کالا ناموجود» می‌زند → کل مبلغ دقیقاً یک‌بار به کیف پول، وضعیت refunded، اعلان درون‌سایتی', async () => {
    const before = wal('u_a').balance; const r = await call('PATCH', '/api/admin/orders/' + paidOrder.id + '/status', { status: 'unavailable' }, O); assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const o = db.peek('orders').find((x) => x.id === paidOrder.id); assert.strictEqual(o.status, 'unavailable'); assert.strictEqual(o.paymentStatus, 'refunded'); assert.strictEqual(o.refund.amount, paidOrder.total); assert(/^RF-/.test(o.refund.ref));
    assert.strictEqual(wal('u_a').balance, before + paidOrder.total); assert.strictEqual(o.payments.length, 1); assert.strictEqual(o.payments[0].amount, paidOrder.total);
    const n = db.peek('notifications').find((x) => x.userId === 'u_a' && x.type === 'order_refund'); assert(n && /کیف پول/.test(n.body));
    assert(db.peek('audit_log').some((e) => e.action === 'order.refund' && e.actorId === 'u_owner'));
  });
  await t('بازگشت تکراری: وضعیت نهایی تغییر نمی‌کند، refundOrder مستقیم هم اثری ندارد', async () => {
    const before = wal('u_a').balance; assert.strictEqual((await call('PATCH', '/api/admin/orders/' + paidOrder.id + '/status', { status: 'cancelled' }, O)).status, 409);
    const res = await db.transaction(['orders', 'wallets', 'wallet_ledger'], (d) => W.refundOrder(d, d.orders.find((x) => x.id === paidOrder.id), 'u_owner')); assert.strictEqual(res.refunded, false);
    assert.strictEqual(wal('u_a').balance, before);
    assert.strictEqual(db.peek('wallet_ledger').filter((e) => e.type === 'refund' && e.relatedId === paidOrder.id).length, 1);
  });
  await t('«ناموجود» موجودی انبار را برنمی‌گرداند؛ «لغو» برمی‌گرداند', async () => {
    const p = product(); const s0 = db.peek('products').find((x) => x.id === p.id).stock; await credit('u_a', 5000000, 'fund-a2');
    const o1 = (await call('POST', '/api/orders', orderBody(p, '09121110001', { requestId: 'req-un-0001' }), A)).json.data.order; const s1 = db.peek('products').find((x) => x.id === p.id).stock; assert.strictEqual(s1, s0 - 1);
    await call('PATCH', '/api/admin/orders/' + o1.id + '/status', { status: 'unavailable' }, AD); assert.strictEqual(db.peek('products').find((x) => x.id === p.id).stock, s1);
    const o2 = (await call('POST', '/api/orders', orderBody(p, '09121110001', { requestId: 'req-un-0002' }), A)).json.data.order; const s2 = db.peek('products').find((x) => x.id === p.id).stock;
    await call('PATCH', '/api/admin/orders/' + o2.id + '/status', { status: 'cancelled' }, AD); assert.strictEqual(db.peek('products').find((x) => x.id === p.id).stock, s2 + 1);
    assert.strictEqual(db.peek('orders').find((x) => x.id === o2.id).paymentStatus, 'refunded');
  });
  await t('پرداخت ترکیبی (کیف پول ۳۰۰ + درگاه ۲۰۰ در رکوردهای ذخیره‌شده): کل ۵۰۰ دقیقاً یک‌بار به کیف پول', async () => {
    const p = product(); const o = (await call('POST', '/api/orders', { ...orderBody(p, '09121110001', { requestId: 'req-mixed-01' }), paymentMethod: 'dev_simulated' }, A)).json.data.order;
    await db.transaction(['orders'], (d) => { const x = d.orders.find((y) => y.id === o.id); x.paymentStatus = 'paid'; x.payments = [{ id: 'p1', method: 'wallet', amount: 300, ref: 'x', at: x.createdAt }, { id: 'p2', method: 'zarinpal', amount: 200, ref: 'AUTH1', at: x.createdAt }]; x.paidAmount = 500; });
    const before = wal('u_a').balance; await call('PATCH', '/api/admin/orders/' + o.id + '/status', { status: 'unavailable' }, O);
    assert.strictEqual(wal('u_a').balance, before + 500); const x = db.peek('orders').find((y) => y.id === o.id); assert.strictEqual(x.payments.length, 2); assert.strictEqual(x.refund.amount, 500);
  });
  await t('سفارش پرداخت‌نشده لغو شود: بازگشت وجهی ندارد', async () => {
    const p = product(); const o = (await call('POST', '/api/orders', { ...orderBody(p, '09121110001', { requestId: 'req-unpaid-01' }), paymentMethod: 'dev_simulated' }, A)).json.data.order;
    const before = wal('u_a').balance; await call('PATCH', '/api/admin/orders/' + o.id + '/status', { status: 'cancelled' }, O); assert.strictEqual(wal('u_a').balance, before); assert(!db.peek('orders').find((y) => y.id === o.id).refund);
  });
  await t('سفارش ارسال‌شده قابل «ناموجود/لغو» نیست (۴۰۹) و بازگشت وجه ندارد', async () => {
    const p = product(); const o = (await call('POST', '/api/orders', orderBody(p, '09121110001', { requestId: 'req-ship-0001' }), A)).json.data.order;
    await call('PATCH', '/api/admin/orders/' + o.id + '/status', { status: 'processing' }, O); await call('PATCH', '/api/admin/orders/' + o.id + '/status', { status: 'shipped' }, O);
    assert.strictEqual((await call('PATCH', '/api/admin/orders/' + o.id + '/status', { status: 'unavailable' }, O)).status, 409);
  });
  await t('مشتری نمی‌تواند وضعیت/بازگشت وجه را خودش بزند', async () => {
    assert.strictEqual((await call('PATCH', '/api/admin/orders/' + paidOrder.id + '/status', { status: 'unavailable' }, A)).status, 403);
  });

  console.log('برداشت');
  const wdBody = (o = {}) => ({ amount: 200000, method: 'card', destination: VALID_CARD, holderName: 'علی رضایی', ...o });
  let wd;
  await t('اعتبارسنجی مقصد: کارت نامعتبر (Luhn)، شبای نامعتبر، کمتر از حداقل، موبایل تأییدنشده', async () => {
    assert(luhnOk(VALID_CARD));
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals', wdBody({ destination: '6037997000000011' }), A)).status, 400);
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals', wdBody({ method: 'sheba', destination: 'IR000000000000000000000000' }), A)).status, 400);
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals', wdBody({ amount: 5 }), A)).status, 400);
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals', wdBody({ amount: 150.5 }), A)).status, 400);
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals', wdBody(), NP)).status, 403);
  });
  await t('درخواست برداشت: مبلغ رزرو می‌شود؛ قابل خرج نیست؛ مقصد در پاسخ ماسک است', async () => {
    const before = wal('u_a'); const r = await call('POST', '/api/wallet/withdrawals', wdBody({ destination: '۶۰۳۷۹۹۷۰۰۰۰۰۰۰۱۹' }), A); assert.strictEqual(r.status, 201, JSON.stringify(r.json)); wd = r.json.data.withdrawal;
    assert(!JSON.stringify(r.json).includes(VALID_CARD)); assert.strictEqual(wal('u_a').balance, before.balance - 200000); assert.strictEqual(wal('u_a').held, before.held + 200000);
    assert(db.peek('notifications').some((n) => n.userId === 'u_owner' && n.type === 'withdrawal_new'));
  });
  await t('موجودی رزروشده خرج نمی‌شود: سفارش با کیف پول فقط از موجودی آزاد', async () => {
    const free = wal('u_a').balance; await db.transaction(['wallets', 'wallet_ledger'], (d) => { const w = d.wallets.find((x) => x.userId === 'u_a'); void w; }); assert(free >= 0);
    const r = await db.transaction(['wallets', 'wallet_ledger'], (d) => W.debit(d, { userId: 'u_a', type: 'adjustment', amount: free + 1, idempotencyKey: 'overspend' })).catch((e) => e); assert.strictEqual(r.code, 'INSUFFICIENT_BALANCE');
  });
  await t('سقف درخواست‌های باز برداشت', async () => {
    await credit('u_a', 10000000, 'fund-wd'); let last; for (let i = 0; i < 4; i++) last = await call('POST', '/api/wallet/withdrawals', wdBody({ amount: 10000 + i }), A); assert.strictEqual(last.status, 429);
    for (const w of db.peek('withdrawals').filter((x) => x.userId === 'u_a' && x.id !== wd.id)) await call('POST', '/api/wallet/withdrawals/' + w.id + '/cancel', {}, A);
  });
  await t('IDOR: کاربر دیگر درخواست را لغو/مشاهده نمی‌کند؛ ادمین (غیرمالک) به مدیریت مالی دسترسی ندارد', async () => {
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals/' + wd.id + '/cancel', {}, B)).status, 404);
    assert.strictEqual((await call('GET', '/api/wallet/withdrawals', undefined, B)).json.data.items.length, 0);
    assert.strictEqual((await call('GET', '/api/admin/wallet/withdrawals', undefined, AD)).status, 403); assert.strictEqual((await call('PATCH', '/api/admin/wallet/withdrawals/' + wd.id, { action: 'reject' }, AD)).status, 403);
    assert.strictEqual((await call('POST', '/api/admin/wallet/adjust', { userId: 'u_a', amount: 1000, reason: 'تست', requestId: 'hack-12345' }, A)).status, 403);
  });
  await t('مالک: پردازش → تکمیل بدون کد پیگیری رد → با کد پیگیری: رزرو تسویه می‌شود', async () => {
    const lst = await call('GET', '/api/admin/wallet/withdrawals', undefined, O); assert(lst.json.data.items.find((x) => x.id === wd.id).destination === VALID_CARD);
    assert.strictEqual((await call('PATCH', '/api/admin/wallet/withdrawals/' + wd.id, { action: 'processing' }, O)).status, 200);
    assert.strictEqual((await call('PATCH', '/api/admin/wallet/withdrawals/' + wd.id, { action: 'complete' }, O)).status, 400);
    const held = wal('u_a').held; const r = await call('PATCH', '/api/admin/wallet/withdrawals/' + wd.id, { action: 'complete', trackingRef: 'TRK-998877', adminNote: 'واریز شد' }, O); assert.strictEqual(r.status, 200);
    assert.strictEqual(wal('u_a').held, held - 200000); assert.strictEqual(db.peek('withdrawals').find((x) => x.id === wd.id).status, 'paid');
    assert.strictEqual((await call('PATCH', '/api/admin/wallet/withdrawals/' + wd.id, { action: 'reject' }, O)).status, 409);
    assert(db.peek('notifications').some((n) => n.userId === 'u_a' && n.type === 'withdrawal_status'));
  });
  await t('رد درخواست: مبلغ رزرو آزاد می‌شود؛ لغو توسط کاربر هم همین‌طور؛ تکرار ممکن نیست', async () => {
    const r1 = (await call('POST', '/api/wallet/withdrawals', wdBody({ amount: 50000 }), A)).json.data.withdrawal; const b0 = wal('u_a').balance;
    assert.strictEqual((await call('PATCH', '/api/admin/wallet/withdrawals/' + r1.id, { action: 'reject', adminNote: 'نام صاحب حساب نمی‌خواند' }, O)).status, 200); assert.strictEqual(wal('u_a').balance, b0 + 50000);
    assert.strictEqual((await call('PATCH', '/api/admin/wallet/withdrawals/' + r1.id, { action: 'reject' }, O)).status, 409); assert.strictEqual(wal('u_a').balance, b0 + 50000);
    const r2 = (await call('POST', '/api/wallet/withdrawals', wdBody({ amount: 60000 }), A)).json.data.withdrawal; const b1 = wal('u_a').balance;
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals/' + r2.id + '/cancel', {}, A)).status, 200); assert.strictEqual(wal('u_a').balance, b1 + 60000);
    assert.strictEqual((await call('POST', '/api/wallet/withdrawals/' + r2.id + '/cancel', {}, A)).status, 409);
  });
  await t('شبای معتبر پذیرفته می‌شود', async () => { const r = await call('POST', '/api/wallet/withdrawals', wdBody({ method: 'sheba', destination: mkSheba().slice(2), amount: 20000 }), A); assert.strictEqual(r.status, 201, JSON.stringify(r.json)); });

  console.log('اصلاح مدیر و مغایرت');
  await t('adjust: فقط مالک، دلیل و requestId الزامی، تکراری اثری ندارد، منفی‌شدن ممنوع، audit ثبت می‌شود', async () => {
    const b0 = wal('u_b').balance;
    assert.strictEqual((await call('POST', '/api/admin/wallet/adjust', { userId: 'u_b', amount: 5000, reason: 'x', requestId: 'adj-req-001' }, O)).status, 400);
    const r = await call('POST', '/api/admin/wallet/adjust', { userId: 'u_b', amount: 5000, reason: 'جبران خسارت تاخیر', requestId: 'adj-req-001' }, O); assert.strictEqual(r.status, 201); assert.strictEqual(wal('u_b').balance, b0 + 5000);
    const r2 = await call('POST', '/api/admin/wallet/adjust', { userId: 'u_b', amount: 5000, reason: 'جبران خسارت تاخیر', requestId: 'adj-req-001' }, O); assert.strictEqual(r2.json.data.replayed, true); assert.strictEqual(wal('u_b').balance, b0 + 5000);
    assert.strictEqual((await call('POST', '/api/admin/wallet/adjust', { userId: 'u_b', amount: -99999999, reason: 'کسر بیش از موجودی', requestId: 'adj-req-002' }, O)).status, 409);
    assert(db.peek('audit_log').some((e) => e.action === 'wallet.adjust')); assert(db.peek('wallet_ledger').some((e) => e.type === 'adjustment' && e.actorId === 'u_owner' && e.reason));
  });
  await t('خلاصه مدیریتی: reconcile سالم و مجموع‌ها درست', async () => {
    const s = (await call('GET', '/api/admin/wallet/summary', undefined, O)).json.data; assert.strictEqual(s.reconcile.ok, true, JSON.stringify(s.reconcile));
    assert.strictEqual(s.totalBalance, db.peek('wallets').reduce((a, w) => a + w.balance, 0));
    assert((await call('GET', '/api/admin/wallet/ledger?type=refund', undefined, O)).json.data.items.every((e) => e.type === 'refund'));
  });
  await t('در پایان همه تست‌ها: هیچ کیف پولی منفی نیست و دفتر کل با موجودی‌ها می‌خواند', async () => {
    assert(db.peek('wallets').every((w) => w.balance >= 0 && w.held >= 0)); assert(W.reconcile(db.peek('wallets'), db.peek('wallet_ledger')).ok);
  });

  server.close(); await db.idle();
  console.log(`\nنتیجه مرحله ۳: ${pass} موفق، ${fail} ناموفق`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
