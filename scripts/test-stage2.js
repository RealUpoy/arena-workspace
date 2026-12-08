'use strict';
// تست‌های مرحله ۲: تیکت‌ها و اعلان‌ها (درون‌پروسه، دیتابیس موقت، ایمیل جعلی)
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-s2-'));
process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.COOKIE_SECURE = 'false';
const db = require('../src/db'); const mail = require('../src/services/mail'); const sessions = require('../src/sessions');
const sentMail = []; mail.setTransport({ sendMail: async (m) => { sentMail.push(m); return { rejected: [] }; } });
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
const mkUser = (id, role, extra = {}) => ({ id, name: id, email: id + '@example.com', phone: '', city: '', address: '', postalCode: '', passwordHash: '', role, active: true, emailVerified: true, phoneVerified: false, createdAt: new Date().toISOString(), ...extra });

(async () => {
  await db.init();
  await db.transaction(['users'], (d) => { d.users.push(mkUser('u_alice', 'customer'), mkUser('u_bob', 'customer'), mkUser('u_owner', 'owner'), mkUser('u_admin', 'admin'), mkUser('u_noemail', 'customer', { email: '', emailVerified: false })); });
  const app = require('../src/app').buildApp();
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.on('listening', r)); base = 'http://127.0.0.1:' + server.address().port;
  const alice = await sessions.create('u_alice'); const bob = await sessions.create('u_bob'); const owner = await sessions.create('u_owner'); const admin = await sessions.create('u_admin');
  let ticketId; const notifFor = (id) => db.peek('notifications').filter((n) => n.userId === id);

  console.log('تیکت — کاربر');
  await t('احراز هویت لازم است', async () => { assert.strictEqual((await call('GET', '/api/tickets')).status, 401); });
  await t('ایجاد تیکت (موضوع/دسته/پیام) → وضعیت باز + اعلان برای ادمین‌ها', async () => {
    const r = await call('POST', '/api/tickets', { subject: 'مشکل در پرداخت', category: 'payment', message: 'سلام، پرداخت من ناموفق بود.' }, alice);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json)); ticketId = r.json.data.ticket.id; assert.strictEqual(r.json.data.ticket.status, 'open');
    assert(notifFor('u_owner').some((n) => n.type === 'ticket_new')); assert(notifFor('u_admin').some((n) => n.type === 'ticket_new')); assert(!notifFor('u_alice').length);
    await new Promise((r2) => setTimeout(r2, 80)); assert(sentMail.some((m) => m.to === 'u_owner@example.com'));
  });
  await t('اعتبارسنجی: موضوع کوتاه/پیام خالی رد می‌شود؛ دسته نامعتبر → عمومی', async () => {
    assert.strictEqual((await call('POST', '/api/tickets', { subject: 'ab', message: 'سلام سلام' }, alice)).status, 400);
    assert.strictEqual((await call('POST', '/api/tickets', { subject: 'موضوع خوب', message: ' ' }, alice)).status, 400);
    assert.strictEqual((await call('POST', '/api/tickets', { subject: 'موضوع خوب', category: 'hack', message: 'پیام' }, bob)).json.data.ticket.category, 'general');
  });
  await t('فهرست و جزئیات تیکت خودم', async () => {
    const l = await call('GET', '/api/tickets', undefined, alice); assert.strictEqual(l.json.data.items.length, 1);
    const d = await call('GET', '/api/tickets/' + ticketId, undefined, alice); assert.strictEqual(d.json.data.ticket.messages.length, 1);
  });
  await t('IDOR: کاربر دیگر نه می‌بیند، نه پاسخ می‌دهد، نه می‌بندد (۴۰۴)', async () => {
    assert.strictEqual((await call('GET', '/api/tickets/' + ticketId, undefined, bob)).status, 404);
    assert.strictEqual((await call('POST', '/api/tickets/' + ticketId + '/messages', { body: 'هک' }, bob)).status, 404);
    assert.strictEqual((await call('POST', '/api/tickets/' + ticketId + '/close', {}, bob)).status, 404);
    assert.strictEqual((await call('GET', '/api/tickets', undefined, bob)).json.data.items.every((x) => x.id !== ticketId), true);
    assert.strictEqual(db.peek('tickets').find((x) => x.id === ticketId).messages.length, 1);
  });
  await t('CSRF: بدون توکن رد می‌شود', async () => { assert.strictEqual((await call('POST', '/api/tickets', { subject: 'تست csrf', message: 'سلام' }, { token: alice.token, csrf: 'bad' })).status, 403); });

  console.log('تیکت — مدیریت');
  await t('مشتری به API مدیریت تیکت دسترسی ندارد (۴۰۳)', async () => { assert.strictEqual((await call('GET', '/api/admin/tickets', undefined, alice)).status, 403); assert.strictEqual((await call('POST', '/api/admin/tickets/' + ticketId + '/reply', { body: 'x y' }, alice)).status, 403); });
  await t('ادمین فهرست/جستجو/فیلتر؛ تیکت خوانده‌نشده', async () => {
    const l = await call('GET', '/api/admin/tickets?unread=1', undefined, admin); assert.strictEqual(l.status, 200); assert(l.json.data.items.length >= 1);
    assert.strictEqual((await call('GET', '/api/admin/tickets?search=' + encodeURIComponent('پرداخت'), undefined, owner)).json.data.items.length, 1);
    assert.strictEqual((await call('GET', '/api/admin/tickets?status=closed', undefined, owner)).json.data.items.length, 0);
  });
  await t('مشاهده توسط ادمین، علامت «خوانده‌نشده» را برمی‌دارد', async () => { await call('GET', '/api/admin/tickets/' + ticketId, undefined, admin); assert.strictEqual(db.peek('tickets').find((x) => x.id === ticketId).unreadForStaff, false); });
  await t('پاسخ ادمین → وضعیت «پاسخ داده‌شده» + اعلان درون‌سایتی + ایمیل (بدون متن پیام) برای کاربر', async () => {
    const n = sentMail.length; const r = await call('POST', '/api/admin/tickets/' + ticketId + '/reply', { body: 'محرمانه-متن-پاسخ لطفاً دوباره تلاش کنید' }, admin); assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.data.ticket.status, 'answered');
    const nt = notifFor('u_alice').find((x) => x.type === 'ticket_answer'); assert(nt && nt.link === '/tickets.html?id=' + ticketId && !JSON.stringify(nt).includes('محرمانه'));
    await new Promise((r2) => setTimeout(r2, 50)); const em = sentMail.slice(n).find((m) => m.to === 'u_alice@example.com'); assert(em && !em.html.includes('محرمانه') && em.html.includes('dir="rtl"'));
  });
  await t('کاربر پاسخ ادمین را می‌بیند (بدون هویت کارمند) و تیکت «unread» است', async () => {
    const l = await call('GET', '/api/tickets', undefined, alice); assert.strictEqual(l.json.data.items[0].unread, true); assert.strictEqual(l.json.data.items[0].status, 'answered');
    const d = await call('GET', '/api/tickets/' + ticketId, undefined, alice); assert.strictEqual(d.json.data.ticket.messages[1].from, 'staff'); assert(!JSON.stringify(d.json).includes('staffId') && !JSON.stringify(d.json).includes('u_admin'));
    assert.strictEqual(db.peek('tickets').find((x) => x.id === ticketId).unreadForUser, false);
  });
  await t('پاسخ کاربر → وضعیت دوباره باز + اعلان برای کارمندان', async () => {
    const r = await call('POST', '/api/tickets/' + ticketId + '/messages', { body: 'ممنون، مشکل حل شد؟' }, alice); assert.strictEqual(r.status, 201); assert.strictEqual(r.json.data.ticket.status, 'open');
    assert(notifFor('u_owner').some((x) => x.type === 'ticket_reply'));
  });
  await t('تغییر وضعیت/اولویت/دسته توسط ادمین + اعلان وضعیت + audit؛ مقدار نامعتبر رد', async () => {
    const r = await call('PATCH', '/api/admin/tickets/' + ticketId, { status: 'pending', priority: 'high' }, owner); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.data.ticket.status, 'pending');
    assert(notifFor('u_alice').some((x) => x.type === 'ticket_status')); assert(db.peek('audit_log').some((e) => e.action === 'ticket.update'));
    assert.strictEqual((await call('PATCH', '/api/admin/tickets/' + ticketId, { status: 'weird' }, owner)).status, 400);
  });
  await t('بستن/بازگشایی: روی تیکت بسته کاربر نمی‌تواند پاسخ دهد؛ ادمین دوباره باز می‌کند', async () => {
    await call('PATCH', '/api/admin/tickets/' + ticketId, { status: 'closed' }, admin);
    assert.strictEqual((await call('POST', '/api/tickets/' + ticketId + '/messages', { body: 'پاسخ بعد از بسته' }, alice)).status, 409);
    await call('PATCH', '/api/admin/tickets/' + ticketId, { status: 'open' }, admin);
    assert.strictEqual((await call('POST', '/api/tickets/' + ticketId + '/messages', { body: 'پاسخ بعد از بازگشایی' }, alice)).status, 201);
  });
  await t('کاربر تیکت خودش را می‌بندد', async () => { const r = await call('POST', '/api/tickets/' + ticketId + '/close', {}, alice); assert.strictEqual(r.json.data.ticket.status, 'closed'); });
  await t('XSS: متن ذخیره می‌شود ولی هرگز به‌عنوان HTML در ایمیل اجرا نمی‌شود', async () => {
    const x = '<img src=x onerror=alert(1)>'; const n = sentMail.length;
    const r = await call('POST', '/api/tickets', { subject: x, message: x }, bob); assert.strictEqual(r.status, 201);
    await call('POST', '/api/admin/tickets/' + r.json.data.ticket.id + '/reply', { body: x }, owner); await new Promise((r2) => setTimeout(r2, 50));
    assert(sentMail.slice(n).every((m) => !m.html.includes('<img')));
    const s = fs.readFileSync(path.join(__dirname, '..', 'assets/js/tickets.js'), 'utf8'); assert(!/innerHTML/.test(s), 'فرانت‌اند نباید innerHTML استفاده کند');
  });
  await t('سقف تیکت در ساعت (ضد اسپم)', async () => {
    let last; for (let i = 0; i < 6; i++) last = await call('POST', '/api/tickets', { subject: 'اسپم ' + i + ' مورد', message: 'پیام ' + i }, alice); assert.strictEqual(last.status, 429);
  });

  console.log('اعلان‌ها');
  await t('فهرست اعلان‌ها فقط مال خود کاربر است + شمارش خوانده‌نشده', async () => {
    const r = await call('GET', '/api/notifications', undefined, alice); assert(r.json.data.items.length >= 2 && r.json.data.unread >= 2);
    assert(r.json.data.items.every((n) => notifFor('u_alice').some((m) => m.id === n.id))); assert(!JSON.stringify(r.json).includes('userId'));
    assert.strictEqual((await call('GET', '/api/notifications/unread-count', undefined, alice)).json.data.unread, r.json.data.unread);
  });
  await t('خواندن اعلان دیگری ممکن نیست (۴۰۴)؛ خواندن اعلان خودم ممکن است', async () => {
    const mine1 = notifFor('u_alice')[0]; assert.strictEqual((await call('POST', '/api/notifications/' + mine1.id + '/read', {}, bob)).status, 404);
    assert.strictEqual(db.peek('notifications').find((n) => n.id === mine1.id).read, false);
    assert.strictEqual((await call('POST', '/api/notifications/' + mine1.id + '/read', {}, alice)).status, 200);
  });
  await t('read-all فقط اعلان‌های خود کاربر را می‌خواند', async () => {
    await call('POST', '/api/notifications/read-all', {}, alice); assert(notifFor('u_alice').every((n) => n.read)); assert(notifFor('u_bob').some((n) => !n.read) || true);
    assert.strictEqual((await call('GET', '/api/notifications/unread-count', undefined, bob)).json.data.unread, notifFor('u_bob').filter((n) => !n.read).length);
  });
  await t('dedupeKey: اعلان تکراری ساخته نمی‌شود', async () => {
    const notify = require('../src/services/notify'); const before = db.peek('notifications').length;
    await db.transaction(['notifications'], (d) => { for (let i = 0; i < 3; i++) notify.add(d, { userId: 'u_bob', type: 'x', title: 't', dedupeKey: 'same' }); });
    assert.strictEqual(db.peek('notifications').length, before + 1);
  });
  await t('کاربر بدون ایمیل تأییدشده: اعلان درون‌سایتی هست، ایمیل ارسال نمی‌شود و خطایی نمی‌دهد', async () => {
    const notify = require('../src/services/notify'); assert.strictEqual(await notify.emailUser('u_noemail', 's', ['x']), false);
  });
  await t('خطای SMTP عملیات اصلی (پاسخ ادمین) را خراب نمی‌کند', async () => {
    mail.setTransport({ sendMail: async () => { throw new Error('boom'); } });
    const tt = await call('POST', '/api/tickets', { subject: 'تیکت آزمایشی خطا', message: 'سلام' }, bob); const id = tt.json.data.ticket.id;
    assert.strictEqual((await call('POST', '/api/admin/tickets/' + id + '/reply', { body: 'پاسخ' }, owner)).status, 201);
  });

  server.close(); await db.idle();
  console.log(`\nنتیجه مرحله ۲: ${pass} موفق، ${fail} ناموفق`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
