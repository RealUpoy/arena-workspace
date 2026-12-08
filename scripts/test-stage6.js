'use strict';
// مرحله ۶: رویدادهای امنیتی → اعلان، مدیریت اعلان‌ها، بازگشت وجه، گزارش حسابرسی، کیف پول در جزئیات کاربر (RBAC/XSS)
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-s6-')); process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.COOKIE_SECURE = 'false'; process.env.SESSION_TTL_HOURS = ''; process.env.OTP_ROUTE_LIMIT = '100000'; process.env.OTP_RESEND_COOLDOWN_SECONDS = '0';
const db = require('../src/db'); const sessions = require('../src/sessions'); const mail = require('../src/services/mail'); const sms = require('../src/services/sms'); const W = require('../src/services/wallet'); const { hashPassword } = require('../src/security');
const sent = { sms: [] }; mail.setTransport({ sendMail: async () => ({ rejected: [] }) }); sms.setProvider(async (phone) => { const code = String(100000 + sent.sms.length * 37); sent.sms.push({ phone, code }); return { code }; });
let pass = 0; let fail = 0; async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); } }
let base;
function call(method, url, body, who) { return new Promise((resolve, reject) => { const data = body === undefined ? null : JSON.stringify(body); const headers = { 'X-Requested-With': 'fetch', Accept: 'application/json' }; if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); } if (who) { headers.Cookie = sessions.COOKIE + '=' + who.token; headers['X-CSRF-Token'] = who.csrf; } const u = new URL(base + url); const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* */ } resolve({ status: res.statusCode, json, raw: b }); }); }); r.on('error', reject); if (data) r.write(data); r.end(); }); }
const mk = (id, role, extra = {}) => ({ id, name: id, email: id + '@example.com', phone: extra.phone || '', city: '', address: '', postalCode: '', passwordHash: extra.passwordHash || '', role, active: true, emailVerified: true, phoneVerified: !!extra.phone, createdAt: new Date().toISOString() });
const notes = (uid, type) => db.peek('notifications').filter((n) => n.userId === uid && (!type || n.type === type));
(async () => {
  await db.init(); await require('../src/seed').seedCatalog();
  const pw = await hashPassword('OldPass12345');
  await db.transaction(['users'], (d) => { d.users.push(mk('u_a', 'customer', { phone: '09121110001', passwordHash: pw }), mk('u_b', 'customer', { phone: '09121110002' }), mk('u_owner', 'owner'), mk('u_admin', 'admin')); });
  const app = require('../src/app').buildApp(); const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.on('listening', r)); base = 'http://127.0.0.1:' + server.address().port;
  const A = await sessions.create('u_a'); const B = await sessions.create('u_b'); const O = await sessions.create('u_owner'); const AD = await sessions.create('u_admin');

  console.log('— اعلان رویدادهای امنیتی —');
  await t('تغییر رمز ⇒ اعلان امنیتی؛ logout-all ⇒ اعلان؛ بدون افشای محتوا (رمز/کد)', async () => {
    const r = await call('POST', '/api/profile/password', { currentPassword: 'OldPass12345', newPassword: 'NewPass12345' }, A); assert.strictEqual(r.status, 200, r.raw); await db.idle();
    assert(notes('u_a', 'security').some((n) => n.title.includes('رمز عبور'))); assert(!JSON.stringify(notes('u_a')).includes('NewPass12345'));
    const A2 = await sessions.create('u_a'); assert.strictEqual((await call('POST', '/api/auth/logout-all', {}, A2)).status, 200); await db.idle(); assert(notes('u_a', 'security').some((n) => n.title.includes('همه دستگاه')));
  });
  await t('تأیید موبایل جدید با OTP ⇒ اعلان؛ مدیر: بستن نشست/بازیابی ⇒ اعلان برای کاربر', async () => {
    const Bs = await sessions.create('u_b'); await call('POST', '/api/profile/contact/request', { identifier: '09125559999' }, Bs); const code = sent.sms[sent.sms.length - 1].code;
    assert.strictEqual((await call('POST', '/api/profile/contact/verify', { identifier: '09125559999', code }, Bs)).status, 200); await db.idle(); assert(notes('u_b', 'security').some((n) => n.title.includes('موبایل')));
    assert.strictEqual((await call('POST', '/api/admin/users/u_b/revoke-sessions', {}, O)).status, 200); assert.strictEqual((await call('POST', '/api/admin/users/u_b/recover', {}, O)).status, 200); await db.idle();
    assert(notes('u_b', 'security').filter((n) => /مدیر/.test(n.title)).length >= 2);
  });
  console.log('— مدیریت اعلان‌ها / حسابرسی / بازگشت وجه —');
  const A4 = await sessions.create('u_a'); // نشست‌های قبلی با logout-all بسته شده‌اند
  await t('RBAC: اعلان‌ها، گزارش حسابرسی، لیست بازگشت وجه: فقط owner (مشتری ۴۰۳، ادمین ۴۰۳، ناشناس ۴۰۱)', async () => {
    for (const [m, u] of [['GET', '/api/admin/notifications'], ['POST', '/api/admin/notifications'], ['GET', '/api/admin/audit'], ['GET', '/api/admin/payments/refunds/list']]) { assert.strictEqual((await call(m, u, m === 'GET' ? undefined : {})).status, 401, 'anon ' + u); assert.strictEqual((await call(m, u, m === 'GET' ? undefined : {}, A4)).status, 403, 'cust ' + u); assert.strictEqual((await call(m, u, m === 'GET' ? undefined : {}, AD)).status, 403, 'admin ' + u); }
  });
  await t('ارسال اعلان دستی: اعتبارسنجی، کاربر ناموجود ۴۰۴، payload XSS به‌صورت متن، audit ثبت', async () => {
    assert.strictEqual((await call('POST', '/api/admin/notifications', { userId: 'u_a', title: 'x' }, O)).status, 400); assert.strictEqual((await call('POST', '/api/admin/notifications', { userId: 'nope', title: 'عنوان معتبر' }, O)).status, 404);
    const x = '<img src=x onerror=alert(1)>'; const r = await call('POST', '/api/admin/notifications', { userId: 'u_a', title: 'اطلاعیه ' + x, body: x }, O); assert.strictEqual(r.status, 201, r.raw);
    const mine = (await call('GET', '/api/notifications', undefined, A4)).json.data.items.find((n) => n.type === 'announcement'); assert(mine && mine.title.includes('<img') && mine.link === ''); assert(db.peek('audit_log').some((e) => e.action === 'notification.send'));
    const list = await call('GET', '/api/admin/notifications', undefined, O); assert.strictEqual(list.status, 200); assert(list.json.data.items.length >= 3);
  });
  await t('بازگشت وجه: سفارش پرداخت‌شده با کیف پول → «ناموجود» → در لیست بازگشت وجه، فقط owner', async () => {
    await db.transaction(['wallets', 'wallet_ledger'], (d) => W.credit(d, { userId: 'u_a', type: 'topup', amount: 5000000, idempotencyKey: 'fund6' })); const p = db.peek('products').find((x) => x.active && x.stock > 5);
    const A3 = await sessions.create('u_a'); const o = await call('POST', '/api/orders', { items: [{ productId: p.id, quantity: 1 }], shippingMethod: 'standard', paymentMethod: 'wallet', acceptTerms: true, address: { fullName: 'تست تست', phone: '09121110001', city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890' }, requestId: 'ref-6-0001' }, A3); assert.strictEqual(o.status, 201, o.raw);
    assert.strictEqual((await call('PATCH', `/api/admin/orders/${o.json.data.order.id}/status`, { status: 'unavailable' }, O)).status, 200);
    const l = await call('GET', '/api/admin/payments/refunds/list', undefined, O); assert.strictEqual(l.json.data.items[0].orderId, o.json.data.order.id); assert(/^RF-/.test(l.json.data.items[0].refundRef));
  });
  await t('جزئیات کاربر: کیف پول و تراکنش‌ها فقط برای owner؛ ادمین نمی‌بیند؛ audit قابل‌خواندن بدون راز', async () => {
    const o = (await call('GET', '/api/admin/users/u_a', undefined, O)).json.data; assert(o.wallet && o.wallet.recent.length >= 1 && typeof o.wallet.balance === 'number'); const ad = (await call('GET', '/api/admin/users/u_a', undefined, AD)).json.data; assert(!('wallet' in ad));
    const au = await call('GET', '/api/admin/audit', undefined, O); assert.strictEqual(au.status, 200); assert(!/OldPass|NewPass|passwordHash|codeHmac/i.test(au.raw)); assert(au.json.data.items.length >= 3);
  });
  await t('متن ذخیره‌شده: کد پیگیری بانک «حساس به حروف» و نیم‌فاصله نام صاحب حساب حفظ می‌شود (باگ نرمال‌سازی جستجو)', async () => {
    const A5 = await sessions.create('u_a'); const wd = await call('POST', '/api/wallet/withdrawals', { amount: 20000, method: 'card', destination: '6037997000000019', holderName: 'فاطمه‌زهرا رضایی' }, A5); assert.strictEqual(wd.status, 201, wd.raw);
    const id = wd.json.data.withdrawal.id; assert.strictEqual(db.peek('withdrawals').find((w) => w.id === id).holderName, 'فاطمه‌زهرا رضایی');
    const done = await call('PATCH', '/api/admin/wallet/withdrawals/' + id, { action: 'complete', trackingRef: 'TRK-AbC-9x', adminNote: 'یادداشت‌ ABC' }, O); assert.strictEqual(done.status, 200, done.raw);
    const w = db.peek('withdrawals').find((x) => x.id === id); assert.strictEqual(w.trackingRef, 'TRK-AbC-9x'); assert.strictEqual(w.adminNote, 'یادداشت‌ ABC');
  });
  server.close(); await db.idle(); console.log(`\nنتیجه مرحله ۶ (Node): ${pass} موفق، ${fail} ناموفق`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
