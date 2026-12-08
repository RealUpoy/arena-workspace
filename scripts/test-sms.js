'use strict';
// تست آداپتور پیامک Melipayamak (حالت otp و pattern) با fetch «جعلی» — این‌ها تست سرویس واقعی ملی‌پیامک نیستند.
const fs = require('fs'); const os = require('os'); const path = require('path'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-sms-')); process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.OTP_RESEND_COOLDOWN_SECONDS = '0'; process.env.OTP_MAX_PER_TARGET_PER_HOUR = '1000'; process.env.OTP_HMAC_SECRET = 'sms-test-secret-0123456789abcdef';
const cfg = require('../src/config'); const db = require('../src/db'); const sms = require('../src/services/sms'); const otp = require('../src/services/otp');
const TOKEN = 'TOKEN-abcdef0123456789'; const PHONE = '09121234567';
let pass = 0; let fail = 0; async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); } }
const calls = []; let reply = null; const logs = [];
const realFetch = global.fetch; global.fetch = async (url, opts) => { calls.push({ url, opts, body: opts.body ? JSON.parse(opts.body) : null }); const r = reply(calls.length); if (r instanceof Error) throw r; return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => { if (r.json === undefined) throw new Error('not json'); return r.json; } }; };
const origErr = console.error; console.error = (...a) => { logs.push(a.join(' ')); };
const reset = () => { calls.length = 0; logs.length = 0; };
const set = (o) => Object.assign(cfg, { MELIPAYAMAK_API_TOKEN: TOKEN, MELIPAYAMAK_MODE: 'pattern', MELIPAYAMAK_PATTERN_ID: '12345', MELIPAYAMAK_PATTERN_URL: 'https://console.melipayamak.com/api/send/shared/{token}', MELIPAYAMAK_PATTERN_BODY: '', MELIPAYAMAK_OTP_URL: 'https://console.melipayamak.com/api/send/otp/{token}', ...o });
const lastCode = () => calls[0].body.args ? calls[0].body.args[0] : Object.values(JSON.stringify(calls[0].body).match(/\d{6}/) || [''])[0];
(async () => {
  await db.init();
  console.log('— حالت otp (سرویس OTP ملی‌پیامک) —');
  await t('پاسخ «مستلزم تنظیم و تأیید مدیر» ⇒ ارسال موفق گزارش نمی‌شود؛ دلیل در لاگ (بدون توکن/شماره)؛ HTTP 502 معادل', async () => {
    set({ MELIPAYAMAK_MODE: 'otp' }); reset(); reply = () => ({ status: 200, json: { status: 'مستلزم تنظیم و تأیید مدیر' } });
    await assert.rejects(otp.request({ identifier: PHONE, ip: '1.1.1.1' }), (e) => e.status === 502 && e.code === 'OTP_SEND_FAILED');
    assert(logs.some((l) => l.includes('مستلزم تنظیم و تأیید مدیر'))); assert(!logs.join('').includes(TOKEN) && !logs.join('').includes(PHONE)); assert.strictEqual(calls.length, 1);
  });
  await t('otp موفق: code از پاسخ ملی‌پیامک گرفته و فقط HMAC ذخیره می‌شود؛ تأیید با همان کد', async () => {
    set({ MELIPAYAMAK_MODE: 'otp' }); reset(); reply = () => ({ status: 200, json: { code: '482913', status: 'ارسال موفق بود' } });
    await otp.request({ identifier: PHONE, ip: '1.1.1.2' }); assert(calls[0].url.includes(TOKEN) && calls[0].url.startsWith('https://')); assert.deepStrictEqual(calls[0].body, { to: PHONE });
    assert(!fs.readFileSync(path.join(tmp, 'otp_challenges.json'), 'utf8').includes('482913')); assert.strictEqual((await otp.verify({ identifier: PHONE, code: '482913' })).channel, 'phone');
  });

  await t('طبق مستندات کنسول: بدنه {to} و پاسخ {code,status}؛ کد ۶ و ۱۰ رقمی (نمونهٔ مستندات) پذیرفته و تأیید می‌شود', async () => {
    for (const code of ['140157', '3741437414']) {
      set({ MELIPAYAMAK_MODE: 'otp' }); reset(); reply = () => ({ status: 200, json: { code, status: '' } }); await otp.request({ identifier: '09128887766', ip: '9.9.9.' + code.length });
      assert.strictEqual(calls[0].url, `https://console.melipayamak.com/api/send/otp/${TOKEN}`); assert.deepStrictEqual(calls[0].body, { to: '09128887766' }); assert.strictEqual(calls[0].opts.headers['Content-Type'], 'application/json');
      assert.strictEqual((await otp.verify({ identifier: '09128887766', code })).channel, 'phone');
    }
  });
  console.log('— حالت pattern (کد را برنامه می‌سازد) —');
  await t('درخواست: POST به /shared/{token} با {bodyId, to, args:[کد ۶ رقمی]}؛ توکن فقط در URL (نه بدنه/لاگ)', async () => {
    set(); reset(); reply = () => ({ status: 200, json: { recId: 987654321, status: 'ارسال موفق بود' } });
    const r = await otp.request({ identifier: PHONE, ip: '1.1.1.3' }); assert.strictEqual(r.sent, true); assert.strictEqual(calls.length, 1);
    const c = calls[0]; assert.strictEqual(c.url, `https://console.melipayamak.com/api/send/shared/${TOKEN}`); assert.strictEqual(c.opts.method, 'POST'); assert.strictEqual(c.body.bodyId, 12345); assert.strictEqual(c.body.to, PHONE); assert(/^\d{6}$/.test(c.body.args[0]) && c.body.args.length === 1);
    assert(!JSON.stringify(c.body).includes(TOKEN)); assert(!logs.join('').includes(TOKEN));
  });
  await t('کدی که پیامک شد همان کدی است که تأیید می‌شود؛ کد غلط رد؛ در دیسک فقط HMAC', async () => {
    set(); reset(); reply = () => ({ status: 200, json: { recId: 1234567, status: 'ارسال موفق بود' } });
    await otp.request({ identifier: '09127654321', ip: '1.1.1.4' }); const code = calls[0].body.args[0];
    assert(!fs.readFileSync(path.join(tmp, 'otp_challenges.json'), 'utf8').includes('"' + code + '"'));
    await assert.rejects(otp.verify({ identifier: '09127654321', code: code === '000000' ? '111111' : '000000' }), (e) => e.code === 'INVALID_CODE');
    assert.strictEqual((await otp.verify({ identifier: '09127654321', code })).target, '09127654321');
  });
  await t('پاسخ‌های ناموفق: «ارسال ناموفق» (شامل زیررشتهٔ موفق)، recId=0، خطا، JSON خالی ⇒ همگی رد می‌شوند', async () => {
    for (const json of [{ status: 'ارسال ناموفق بود' }, { recId: 0, status: 'خطا' }, { recId: 5, status: 'خطا در پترن' }, { status: 'مستلزم تنظیم و تأیید مدیر' }, {}]) { set(); reset(); reply = () => ({ status: 200, json }); await assert.rejects(otp.request({ identifier: PHONE, ip: '1.1.1.5' }), (e) => e.code === 'OTP_SEND_FAILED', JSON.stringify(json)); }
  });
  await t('پاسخ موفق فقط با recId معتبر یا وضعیت «موفق» پذیرفته می‌شود', async () => {
    for (const json of [{ recId: '55512345' }, { status: 'ارسال موفق بود' }]) { set(); reset(); reply = () => ({ status: 200, json }); assert.strictEqual((await otp.request({ identifier: PHONE, ip: '1.1.1.6' })).sent, true, JSON.stringify(json)); }
  });
  await t('HTTP 4xx: بدون تلاش مجدد (پیامک تکراری نمی‌فرستد)؛ HTTP 5xx و خطای شبکه: یک‌بار تلاش مجدد، بعد شکست', async () => {
    set(); reset(); reply = () => ({ status: 400, json: { status: 'پترن یافت نشد' } }); await assert.rejects(otp.request({ identifier: PHONE, ip: '1.1.1.7' })); assert.strictEqual(calls.length, 1); assert(logs.join('').includes('پترن یافت نشد'));
    set(); reset(); reply = () => ({ status: 502, json: {} }); await assert.rejects(otp.request({ identifier: PHONE, ip: '1.1.1.8' })); assert.strictEqual(calls.length, 2);
    set(); reset(); reply = () => new Error('ECONNRESET'); await assert.rejects(otp.request({ identifier: PHONE, ip: '1.1.1.9' })); assert.strictEqual(calls.length, 2);
    set(); reset(); reply = (n) => (n === 1 ? new Error('ECONNRESET') : { status: 200, json: { recId: 777777 } }); assert.strictEqual((await otp.request({ identifier: PHONE, ip: '1.1.1.10' })).sent, true); assert.strictEqual(calls.length, 2);
  });
  await t('پیکربندی ناقص/ناامن: بدون شناسهٔ پترن، شناسهٔ غیرعددی، آدرس http، بدون توکن ⇒ SMS_NOT_CONFIGURED و هیچ درخواستی ارسال نمی‌شود', async () => {
    for (const o of [{ MELIPAYAMAK_PATTERN_ID: '' }, { MELIPAYAMAK_PATTERN_ID: '12a;DROP' }, { MELIPAYAMAK_PATTERN_URL: 'http://console.melipayamak.com/api/send/shared/{token}' }, { MELIPAYAMAK_API_TOKEN: '' }, { MELIPAYAMAK_PATTERN_BODY: '{not json' }]) { set(o); reset(); reply = () => ({ status: 200, json: { recId: 1 } }); await assert.rejects(otp.request({ identifier: PHONE, ip: '1.1.2.' + Math.floor(Math.random() * 200) }), (e) => e.code === 'OTP_SEND_FAILED', JSON.stringify(o)); assert.strictEqual(calls.length, 0, JSON.stringify(o)); }
  });
  await t('قالب بدنهٔ سفارشی (MELIPAYAMAK_PATTERN_BODY): جایگزینی ایمن {bodyId} {to} {code}', async () => {
    set({ MELIPAYAMAK_PATTERN_BODY: '{"template":{bodyId},"mobile":"{to}","params":{"p1":"{code}"}}' }); reset(); reply = () => ({ status: 200, json: { recId: 4242424 } }); await otp.request({ identifier: PHONE, ip: '1.1.3.1' });
    const b = calls[0].body; assert.strictEqual(b.template, 12345); assert.strictEqual(b.mobile, PHONE); assert(/^\d{6}$/.test(b.params.p1));
  });
  await t('آدرس سفارشی بدون {token}: توکن در هدر Authorization (نه URL)', async () => {
    set({ MELIPAYAMAK_PATTERN_URL: 'https://console.melipayamak.com/api/send/shared' }); reset(); reply = () => ({ status: 200, json: { recId: 31313131 } }); await otp.request({ identifier: PHONE, ip: '1.1.3.2' });
    assert.strictEqual(calls[0].url, 'https://console.melipayamak.com/api/send/shared'); assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer ' + TOKEN);
  });
  await t('لاگ خطا: ارقام بلند (شماره/کد/شناسه) در متن وضعیت ارائه‌دهنده حذف می‌شود', async () => {
    set(); reset(); reply = () => ({ status: 200, json: { status: `خطا برای ${PHONE} کد 482913 توکن ${TOKEN}` } }); await assert.rejects(otp.request({ identifier: PHONE, ip: '1.1.3.3' }));
    const l = logs.join(''); assert(!l.includes(PHONE) && !l.includes('482913') && !l.includes(TOKEN) && l.includes('#'));
  });
  console.error = origErr; global.fetch = realFetch; await db.idle();
  console.log(`\nنتیجه پیامک: ${pass} موفق، ${fail} ناموفق`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error = origErr; console.error(e); process.exit(1); });
