'use strict';
// تست‌های مرحله ۱ (احراز هویت OTP، نشست ۴۸ ساعته، بازیابی، شرط خرید). درون‌پروسه، با ارائه‌دهنده پیامک/ایمیل «جعلی»؛
// هیچ پیامک/ایمیل واقعی ارسال نمی‌شود و به دیتابیس واقعی دست نمی‌زند.
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-s1-'));
process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.COOKIE_SECURE = 'false';
process.env.OTP_ROUTE_LIMIT = '100000'; process.env.OTP_RESEND_COOLDOWN_SECONDS = '1'; process.env.OTP_MAX_PER_TARGET_PER_HOUR = '100'; process.env.SESSION_TTL_HOURS = ''; process.env.SESSION_IDLE_MINUTES = ''; // خالی = پیش‌فرض کد (فایل .env واقعی را نادیده می‌گیرد)
 process.env.OTP_MAX_ATTEMPTS = '3'; process.env.OTP_MAX_PER_IP_PER_HOUR = '1000';
delete process.env.OWNER_INITIAL_PASSWORD;
const db = require('../src/db'); const sms = require('../src/services/sms'); const mail = require('../src/services/mail');
const sessions = require('../src/sessions'); const { hashPassword } = require('../src/security');
const sent = { sms: [], mail: [] };
sms.setProvider(async (phone) => { const code = String(100000 + sent.sms.length * 7919 % 899999); sent.sms.push({ phone, code }); return { code }; });
mail.setTransport({ sendMail: async (m) => { sent.mail.push(m); return { rejected: [] }; } });

let pass = 0; let fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let base; let server;
function call(method, url, body, jar = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = { 'X-Requested-With': 'fetch', Accept: 'application/json' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    if (jar.cookie) headers.Cookie = jar.cookie;
    if (jar.csrf) headers['X-CSRF-Token'] = jar.csrf;
    const u = new URL(base + url);
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => {
        const sc = res.headers['set-cookie']; if (sc) { const c = sc.find((x) => /^_?_?(Host-)?sid=/.test(x)); if (c) jar.cookie = c.split(';')[0]; jar._setCookie = sc; }
        let json = null; try { json = JSON.parse(b); } catch { /* */ }
        if (json && json.data && json.data.csrfToken) jar.csrf = json.data.csrfToken;
        resolve({ status: res.statusCode, json, headers: res.headers });
      });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
async function login(identifier, jar = {}) {
  const lastSms = sent.sms.length; const lastMail = sent.mail.length;
  const r1 = await call('POST', '/api/auth/otp/request', { identifier }, jar); assert.strictEqual(r1.status, 200, JSON.stringify(r1.json));
  let code; if (identifier.includes('@')) code = /\d{6}/.exec(sent.mail[lastMail].html)[0]; else code = sent.sms[lastSms].code;
  const r2 = await call('POST', '/api/auth/otp/verify', { identifier, code }, jar); assert([200, 201].includes(r2.status), JSON.stringify(r2.json));
  return r2;
}

(async () => {
  await db.init();
  const app = require('../src/app').buildApp();
  server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.on('listening', r)); base = 'http://127.0.0.1:' + server.address().port;

  console.log('ثبت‌نام و ورود با OTP');
  const jarP = {}; let phoneUser;
  await t('ثبت‌نام با موبایل (پیامک) → حساب جدید + نشست', async () => {
    const r = await login('09121234567', jarP); phoneUser = r.json.data.user;
    assert.strictEqual(r.status, 201); assert(r.json.data.isNew); assert.strictEqual(phoneUser.phone, '09121234567'); assert.strictEqual(phoneUser.phoneVerified, true); assert(!('passwordHash' in phoneUser));
    const me = await call('GET', '/api/auth/me', undefined, jarP); assert.strictEqual(me.json.data.user.id, phoneUser.id);
  });
  const jarE = {};
  await t('ثبت‌نام با ایمیل (ایمیل OTP)', async () => {
    const r = await login('Mail.User@Example.com', jarE); assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.data.user.email, 'mail.user@example.com'); assert.strictEqual(r.json.data.user.emailVerified, true);
    assert(sent.mail[sent.mail.length - 1].html.includes('dir="rtl"'));
  });
  await t('ورود دوباره با همان روش (نه حساب جدید)', async () => {
    await sleep(1100); const r = await login('+989121234567', {}); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.data.user.id, phoneUser.id);
  });
  await t('OTP در پاسخ API یا فایل نشست/لاگ نیست؛ فقط HMAC ذخیره می‌شود', async () => {
    const raw = fs.readFileSync(path.join(tmp, 'otp_challenges.json'), 'utf8');
    for (const s of sent.sms) assert(!raw.includes('"' + s.code + '"'));
    assert(/codeHmac/.test(raw));
  });
  await t('کد نادرست رد می‌شود و بعد از حداکثر تلاش، کد درست هم باطل است', async () => {
    await sleep(1100);
    await call('POST', '/api/auth/otp/request', { identifier: '09125550001' });
    const good = sent.sms[sent.sms.length - 1].code; const bad = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i++) { const r = await call('POST', '/api/auth/otp/verify', { identifier: '09125550001', code: bad }); assert.strictEqual(r.status, 400); assert.strictEqual(r.json.error.code, 'INVALID_CODE'); }
    const r = await call('POST', '/api/auth/otp/verify', { identifier: '09125550001', code: good }); assert.strictEqual(r.status, 400);
  });
  await t('کد منقضی رد می‌شود', async () => {
    await sleep(1100);
    await call('POST', '/api/auth/otp/request', { identifier: '09125550002' });
    const good = sent.sms[sent.sms.length - 1].code;
    await db.transaction(['otp_challenges'], (d) => { d.otp_challenges.filter((c) => c.target === '09125550002').forEach((c) => { c.expiresAt = Date.now() - 1; }); });
    assert.strictEqual((await call('POST', '/api/auth/otp/verify', { identifier: '09125550002', code: good })).status, 400);
  });
  await t('فاصله ارسال مجدد (cooldown) اعمال می‌شود', async () => {
    await call('POST', '/api/auth/otp/request', { identifier: '09125550003' });
    const r = await call('POST', '/api/auth/otp/request', { identifier: '09125550003' }); assert.strictEqual(r.status, 429); assert.strictEqual(r.json.error.code, 'OTP_RATE_LIMIT');
  });
  await t('سقف ساعتی به‌ازای مقصد', async () => {
    const cfg = require('../src/config'); cfg.OTP_MAX_PER_TARGET_PER_HOUR = 3;
    let last; for (let i = 0; i < 6; i++) { await sleep(1050); last = await call('POST', '/api/auth/otp/request', { identifier: '09125550004' }); if (last.status === 429) break; }
    cfg.OTP_MAX_PER_TARGET_PER_HOUR = 100; assert.strictEqual(last.status, 429); assert.strictEqual(i_count(), 3);
    function i_count() { return db.peek('otp_challenges').filter((c) => c.target === '09125550004').length; }
  });
  await t('کد قبلی با درخواست جدید باطل می‌شود', async () => {
    await sleep(1100); await call('POST', '/api/auth/otp/request', { identifier: '09125550005' }); const old = sent.sms[sent.sms.length - 1].code;
    await sleep(1100); await call('POST', '/api/auth/otp/request', { identifier: '09125550005' }); const fresh = sent.sms[sent.sms.length - 1].code;
    if (old !== fresh) assert.strictEqual((await call('POST', '/api/auth/otp/verify', { identifier: '09125550005', code: old })).status, 400);
    assert([200, 201].includes((await call('POST', '/api/auth/otp/verify', { identifier: '09125550005', code: fresh })).status));
  });
  await t('ضد شناسایی حساب: پاسخ درخواست برای حساب موجود و ناموجود یکسان است', async () => {
    await sleep(1100); const a = await call('POST', '/api/auth/otp/request', { identifier: '09121234567' }); const b = await call('POST', '/api/auth/otp/request', { identifier: '09129999999' });
    assert.deepStrictEqual(a.json, b.json);
  });
  await t('ورودی نامعتبر → ۴۰۰', async () => { assert.strictEqual((await call('POST', '/api/auth/otp/request', { identifier: 'abc' })).status, 400); assert.strictEqual((await call('POST', '/api/auth/otp/request', {})).status, 400); });
  await t('حساب غیرفعال: پاسخ مثل عادی، ولی چیزی ارسال نمی‌شود و ورود ممکن نیست', async () => {
    await db.transaction(['users'], (d) => { d.users.find((u) => u.phone === '09121234567').active = false; });
    await sleep(1100); const n = sent.sms.length; const r = await call('POST', '/api/auth/otp/request', { identifier: '09121234567' });
    assert.strictEqual(r.status, 200); assert.strictEqual(sent.sms.length, n);
    assert.strictEqual((await call('POST', '/api/auth/otp/verify', { identifier: '09121234567', code: '123456' })).status, 400);
    await db.transaction(['users'], (d) => { d.users.find((u) => u.phone === '09121234567').active = true; });
  });
  await t('خطای ارائه‌دهنده پیامک: موفقیت گزارش نمی‌شود و راهنمای ایمیل برمی‌گردد', async () => {
    sms.setProvider(async () => { throw new sms.SmsError('SMS_PROVIDER_ERROR', 'x'); });
    await sleep(1100); const r = await call('POST', '/api/auth/otp/request', { identifier: '09127770000' }); assert.strictEqual(r.status, 502); assert.strictEqual(r.json.error.code, 'OTP_SEND_FAILED'); assert(r.json.error.message.includes('ایمیل'));
    sms.setProvider(async (phone) => { const code = '424242'; sent.sms.push({ phone, code }); return { code }; });
  });
  await t('ثبت‌نام با رمز غیرفعال است (۴۱۰)', async () => { assert.strictEqual((await call('POST', '/api/auth/register', { email: 'a@b.co', password: 'abc12345' })).status, 410); });

  console.log('نشست ۴۸ ساعته');
  await t('پیش‌فرض ۴۸ ساعت؛ کوکی HttpOnly + SameSite؛ نشست سمت سرور با هش', async () => {
    const cfg = require('../src/config'); assert.strictEqual(cfg.SESSION_TTL_HOURS, 48);
    const sc = jarP._setCookie.join(';'); assert(/HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc)); assert(new RegExp('Max-Age=' + 48 * 3600).test(sc));
    const raw = fs.readFileSync(path.join(tmp, 'sessions.json'), 'utf8'); assert(!raw.includes(jarP.cookie.split('=')[1]));
  });
  await t('نشست با فعالیت لغزان تمدید می‌شود و بدون فعالیت بعد از ۴۸ ساعت منقضی', async () => {
    const tok = jarP.cookie.split('=')[1]; const s = sessions.lookup(tok); assert(s);
    await db.transaction(['sessions'], (d) => { const r = d.sessions.find((x) => x.idHash === s.idHash); r.lastSeen = Date.now() - 6 * 60e3; r.expiresAt = Date.now() + 3600e3; });
    const me = await call('GET', '/api/auth/me', undefined, jarP); assert(me.json.data.user);
    await db.idle(); const s2 = sessions.lookup(tok); assert(s2.expiresAt > Date.now() + 47 * 3600e3, 'باید دوباره ~۴۸ ساعت شود');
    await db.transaction(['sessions'], (d) => { const r = d.sessions.find((x) => x.idHash === s.idHash); r.lastSeen = Date.now() - 49 * 3600e3; r.expiresAt = Date.now() - 1000; });
    assert.strictEqual(sessions.lookup(tok), null);
    assert.strictEqual((await call('GET', '/api/auth/me', undefined, jarP)).json.data.user, null);
  });
  await t('سقف مطلق نشست (۳۰ روز) رعایت می‌شود', async () => {
    const r = await login('09128880000', {}); const jar = {}; // نشست جدید برای بررسی
    const j2 = {}; await sleep(1100); await login('09128880001', j2); const tok = j2.cookie.split('=')[1]; const s = sessions.lookup(tok);
    await db.transaction(['sessions'], (d) => { d.sessions.find((x) => x.idHash === s.idHash).createdAt = Date.now() - 31 * 86400e3; });
    assert.strictEqual(sessions.lookup(tok), null); assert(r && jar);
  });
  await t('ورود جدید توکن نشست را عوض می‌کند (ضد fixation) و logout نشست را باطل می‌کند', async () => {
    await sleep(1100); const jar = {}; await login('09121234567', jar); const first = jar.cookie;
    await sleep(1100); await login('09121234567', jar); assert.notStrictEqual(jar.cookie, first);
    assert.strictEqual(sessions.lookup(first.split('=')[1]), null);
    const c = jar.cookie; await call('POST', '/api/auth/logout', {}, jar); assert.strictEqual(sessions.lookup(c.split('=')[1]), null);
  });
  await t('خروج از همه دستگاه‌ها', async () => {
    await sleep(1100); const a = {}; const b = {}; await login('09126660001', a); await sleep(1100); await login('09126660001', b);
    const ra = await call('POST', '/api/auth/logout-all', {}, b); assert.strictEqual(ra.status, 200);
    assert.strictEqual((await call('GET', '/api/auth/me', undefined, a)).json.data.user, null);
  });

  console.log('شرط خرید: ایمیل تأییدشده یا موبایل تأییدشده');
  const prods = () => db.peek('products');
  await t('ایمیل‌محور بدون تأیید موبایل → فقط با شماره تماس/گیرنده سفارش ثبت می‌شود', async () => {
    await require('../src/seed').seedCatalog(); const p = prods().find((x) => x.active && x.stock > 0);
    const cp = await call('PATCH', '/api/profile', { contactPhone: '09120001111' }, jarE); assert.strictEqual(cp.status, 200, JSON.stringify(cp.json)); assert.strictEqual(cp.json.data.user.contactPhone, '09120001111'); assert.strictEqual(cp.json.data.user.phoneVerified, false);
    const body = { items: [{ productId: p.id, quantity: 1 }], shippingMethod: 'standard', paymentMethod: 'dev_simulated', acceptTerms: true, address: { fullName: 'تست تست', phone: '09121234567', city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890' } };
    const r = await call('POST', '/api/orders', body, jarE); assert([200, 201].includes(r.status), JSON.stringify(r.json));
  });
  await t('موبایل‌محور بدون ایمیل → سفارش مجاز (و شماره تماسِ تاییدنشده برای ورود پذیرفته نمی‌شود)', async () => {
    const p = prods().find((x) => x.active && x.stock > 0);
    const jarPhoneOnly = {}; await sleep(1100); await login('09121234568', jarPhoneOnly);
    const body = { items: [{ productId: p.id, quantity: 1 }], shippingMethod: 'standard', paymentMethod: 'dev_simulated', acceptTerms: true, address: { fullName: 'تست موبایلی', phone: '09121234568', city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890' } };
    const r = await call('POST', '/api/orders', body, jarPhoneOnly); assert([200, 201].includes(r.status), JSON.stringify(r.json));
    // contactPhone نباید جلوی ساخت/ورود حساب مستقل با همان شماره را بگیرد یا به حساب ایمیلی وصل شود
    const jarCP = {}; await sleep(1100); const lc = await login('09120001111', jarCP); assert.notStrictEqual(lc.json.data.user.id, jarE_id());
    function jarE_id() { return db.peek('users').find((u) => u.email === 'mail.user@example.com').id; }
  });
  await t('حساب بدون ایمیل و موبایل تأییدشده → سفارش رد می‌شود (CONTACT_NOT_VERIFIED)', async () => {
    const unv = { id: 'u_unverified', name: 'Unverified', email: 'unverified@example.com', phone: '', contactPhone: '09120002222', city: '', address: '', postalCode: '', passwordHash: '', role: 'customer', active: true, emailVerified: false, phoneVerified: false, createdAt: new Date().toISOString() };
    await db.transaction(['users'], (d) => { d.users.push(unv); });
    const jarU = await sessions.create(unv.id); const jarUC = { cookie: sessions.COOKIE + '=' + jarU.token, csrf: jarU.csrf };
    const p = prods().find((x) => x.active && x.stock > 0);
    const body = { items: [{ productId: p.id, quantity: 1 }], shippingMethod: 'standard', paymentMethod: 'dev_simulated', acceptTerms: true, address: { fullName: 'تست تست', phone: '09120002222', city: 'تهران', address: 'خیابان آزمایش پلاک ۱', postalCode: '1234567890' } };
    const r = await call('POST', '/api/orders', body, jarUC); assert.strictEqual(r.status, 403, JSON.stringify(r.json)); assert.strictEqual(r.json.error.code, 'CONTACT_NOT_VERIFIED');
  });
  await t('شماره تأییدنشده (پروفایل PATCH) مستقیماً روی phone قابل ثبت نیست', async () => {
    const r = await call('PATCH', '/api/profile', { phone: '09123334444' }, jarE); assert.strictEqual(r.status, 400); assert.strictEqual(r.json.error.code, 'PHONE_VERIFY_REQUIRED');
  });
  await t('تأیید اختیاری موبایل با OTP در پروفایل → phoneVerified فعال می‌شود', async () => {
    await call('POST', '/api/profile/contact/request', { identifier: '09123334444' }, jarE); const code = sent.sms[sent.sms.length - 1].code;
    assert.strictEqual((await call('POST', '/api/profile/contact/verify', { identifier: '09123334444', code: code === '999999' ? '000000' : '999999' }, jarE)).status, 400);
    const v = await call('POST', '/api/profile/contact/verify', { identifier: '09123334444', code }, jarE); assert.strictEqual(v.status, 200, JSON.stringify(v.json)); assert.strictEqual(v.json.data.user.phoneVerified, true);
  });
  await t('کد تأیید مقصد متعلق به دیگری به کاربر دیگر نمی‌رسد و تأیید نمی‌شود (ضد شناسایی)', async () => {
    await sleep(1100); const n = sent.sms.length; const r = await call('POST', '/api/profile/contact/request', { identifier: '09121234567' }, jarE); assert.strictEqual(r.status, 200); assert.strictEqual(sent.sms.length, n);
  });

  console.log('بازیابی و مدیریت');
  const owner = { id: 'u_owner_t', name: 'Owner', email: 'owner@example.test', phone: '', city: '', address: '', postalCode: '', passwordHash: await hashPassword('OwnerPass123'), role: 'owner', active: true, emailVerified: true, phoneVerified: false, createdAt: new Date().toISOString() };
  await db.transaction(['users'], (d) => { d.users.push(owner); });
  const jarO = {}; await call('POST', '/api/auth/login', { identifier: 'owner@example.test', password: 'OwnerPass123' }, jarO);
  await t('ورود با رمز برای حساب قدیمی/مدیر کار می‌کند؛ حساب بدون رمز با رمز وارد نمی‌شود', async () => {
    assert((await call('GET', '/api/auth/me', undefined, jarO)).json.data.user.role === 'owner');
    const r = await call('POST', '/api/auth/login', { identifier: '09121234567', password: 'anything123' }, {}); assert.strictEqual(r.status, 401);
  });
  await t('مشتری به endpointهای بازیابی دسترسی ندارد (۴۰۳)', async () => {
    const jar = {}; await sleep(1100); await login('09121234567', jar);
    assert.strictEqual((await call('POST', '/api/admin/users/' + phoneUser.id + '/recover', {}, jar)).status, 403);
  });
  await t('owner: بازیابی حساب نشست‌ها را باطل و در audit ثبت می‌کند', async () => {
    const jar = {}; await sleep(1100); await login('09121234567', jar);
    const r = await call('POST', '/api/admin/users/' + phoneUser.id + '/recover', {}, jarO); assert.strictEqual(r.status, 200);
    assert.strictEqual((await call('GET', '/api/auth/me', undefined, jar)).json.data.user, null);
    assert(db.peek('audit_log').some((e) => e.action === 'admin.recover_account' && e.actorId === owner.id));
  });
  await t('owner: رمز موقت فقط ایمیل می‌شود (در پاسخ نیست)، تغییر رمز اجباری و سایر مسیرها قفل', async () => {
    await db.transaction(['users'], (d) => { const u = d.users.find((x) => x.id === 'u_legacy') || d.users.push({ id: 'u_legacy', name: 'Legacy', email: 'legacy@example.com', phone: '', city: '', address: '', postalCode: '', passwordHash: 'x', role: 'customer', active: true, emailVerified: true, createdAt: new Date().toISOString() }); });
    const hash = await hashPassword('OldPass12345'); await db.transaction(['users'], (d) => { d.users.find((x) => x.id === 'u_legacy').passwordHash = hash; });
    const n = sent.mail.length; const r = await call('POST', '/api/admin/users/u_legacy/temp-password', {}, jarO);
    assert.strictEqual(r.status, 200); assert(!JSON.stringify(r.json).match(/[A-Za-z]{4}[a-z]{4}\d{4}/)); assert(sent.mail.length === n + 1);
    const temp = /[A-HJ-NP-Z]{4}[a-hj-km-np-z]{4}[2-9]{4}/.exec(sent.mail[n].text)[0];
    const jar = {}; const l = await call('POST', '/api/auth/login', { identifier: 'legacy@example.com', password: temp }, jar); assert.strictEqual(l.status, 200); assert.strictEqual(l.json.data.user.mustChangePassword, true);
    assert.strictEqual((await call('GET', '/api/orders/mine', undefined, jar)).json.error.code, 'PASSWORD_CHANGE_REQUIRED');
    const c = await call('POST', '/api/profile/password', { currentPassword: temp, newPassword: 'NewPass12345' }, jar); assert.strictEqual(c.status, 200);
    assert.strictEqual((await call('GET', '/api/orders/mine', undefined, jar)).status, 200);
  });
  await t('رمز موقت برای حساب بدون رمز یا بدون ایمیل تأییدشده رد می‌شود', async () => {
    assert.strictEqual((await call('POST', '/api/admin/users/' + phoneUser.id + '/temp-password', {}, jarO)).status, 409);
  });
  await t('پنل مدیریت هیچ هش/رمز/OTP نشان نمی‌دهد', async () => {
    const r = await call('GET', '/api/admin/users/' + phoneUser.id, undefined, jarO); const s = JSON.stringify(r.json);
    assert(!/passwordHash|codeHmac|"code"/i.test(s)); assert(r.json.data.recentActivity.length >= 1);
  });
  await t('CSRF: درخواست با نشست ولی بدون توکن رد می‌شود', async () => {
    const jar = { cookie: jarO.cookie }; assert.strictEqual((await call('POST', '/api/admin/users/' + phoneUser.id + '/revoke-sessions', {}, jar)).status, 403);
  });
  await t('سرویس ایمیل: خطای SMTP جزئیات/اعتبارنامه را فاش نمی‌کند و isConfigured تنظیم ناقص را تشخیص می‌دهد', async () => {
    const cfg = require('../src/config');
    mail.setTransport(null);
    const prev = { ...cfg.SMTP };
    cfg.SMTP.host = 'smtp.example.com'; cfg.SMTP.user = 'u'; cfg.SMTP.password = 'p'; cfg.SMTP.fromEmail = 'u@x.com';
    assert.strictEqual(mail.isConfigured(), false);
    cfg.SMTP.host = 'mail.example.org';
    assert.strictEqual(mail.isConfigured(), true);
    Object.assign(cfg.SMTP, prev);
    mail.setTransport({ sendMail: async () => { throw new Error('535 auth failed user=info@example.com pass=SECRET123'); } });
    let err; try { await mail.sendMail({ to: 'a@b.co', subject: 's', lines: ['x'] }); } catch (e) { err = e; }
    assert(err && !/SECRET123|535/.test(err.message) && err.code === 'MAIL_SEND_FAILED');
  });

  server.close(); await db.idle();
  console.log(`\nنتیجه مرحله ۱: ${pass} موفق، ${fail} ناموفق`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
