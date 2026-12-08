'use strict';
// npm run selftest — تست‌های خودکار منطق اصلی (دیتابیس، اعتبارسنجی، قیمت‌گذاری، نشست‌ها، seed).
// روی یک پوشه موقت اجرا می‌شود و به دیتابیس واقعی شما دست نمی‌زند. به اینترنت یا سرور نیاز ندارد.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-selftest-'));
process.env.DATA_DIR = tmp;
process.env.NODE_ENV = 'development';

const cfg = require('../src/config');
const db = require('../src/db');
const seed = require('../src/seed');
const sessions = require('../src/sessions');
const { priceCart, unitFinal } = require('../src/pricing');
const input = require('../src/input');
const { publicUser, slugify, fa, uniqueSlug } = require('../src/util');
const { restock, TRANSITIONS } = require('../src/orderlogic');

let pass = 0; let failN = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✔', name); } catch (e) { failN++; console.log('  ✘', name, '\n     ', e.message); }
}
const throwsAsync = async (fn, re) => { let err; try { await fn(); } catch (e) { err = e; } assert(err, 'باید خطا می‌داد'); if (re) assert(re.test(err.message), err.message); return err; };

(async () => {
  await db.init();
  await seed.seedCatalog();

  console.log('دیتابیس');
  await t('فایل‌های JSON ساخته می‌شوند', () => { for (const n of db.NAMES) assert(fs.existsSync(path.join(tmp, n + '.json')), n); });
  await t('داده نمونه: ۴ دسته و ۱۳ محصول، همه تصویرها وجود دارند', () => {
    assert.strictEqual(db.peek('categories').length, 4);
    assert.strictEqual(db.peek('products').length, 13);
    for (const p of db.peek('products')) assert(fs.existsSync(path.join(cfg.ROOT, ...p.image.split('/'))), p.image);
    assert(db.peek('products').some((p) => !p.active) && db.peek('products').some((p) => p.stock === 0));
  });
  await t('seed دوباره‌اجرا چیزی تکراری نمی‌سازد', async () => { assert.strictEqual(await seed.seedCatalog(), 0); assert.strictEqual(db.peek('products').length, 13); });
  await t('داده نامعتبر ذخیره نمی‌شود و حافظه دست‌نخورده می‌ماند', async () => {
    const before = JSON.stringify(db.peek('products'));
    await throwsAsync(() => db.transaction(['products'], (d) => { d.products[0].price = -5; }), /نامعتبر/);
    assert.strictEqual(JSON.stringify(db.peek('products')), before);
    assert.strictEqual(JSON.stringify(JSON.parse(fs.readFileSync(path.join(tmp, 'products.json'), 'utf8'))), before);
  });
  await t('slug تکراری رد می‌شود', async () => {
    await throwsAsync(() => db.transaction(['products'], (d) => { d.products[1].slug = d.products[0].slug; }), /تکراری/);
  });
  await t('خطا داخل تراکنش = بدون ذخیره', async () => {
    await throwsAsync(() => db.transaction(['products'], (d) => { d.products[0].stock = 999; throw new Error('boom'); }), /boom/);
    assert.notStrictEqual(db.peek('products')[0].stock, 999);
  });
  await t('۶۰ نوشتن هم‌زمان بدون گم‌شدن داده (صف‌بندی)', async () => {
    const start = db.peek('categories').length;
    await Promise.all(Array.from({ length: 60 }, (_, i) => db.transaction(['categories'], (d) => { d.categories.push({ id: 'c' + i, name: 'x' + i, slug: 'x' + i }); })));
    assert.strictEqual(db.peek('categories').length, start + 60);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'categories.json'), 'utf8')).length, start + 60);
  });
  await t('پشتیبان‌گیری قبل از تغییر مخرب', async () => {
    await db.transaction(['products'], () => {}, { backup: ['products'], label: 'test' });
    assert(fs.readdirSync(cfg.BACKUP_DIR).some((f) => f.startsWith('products.') && f.endsWith('_test.json')));
  });
  await t('JSON خراب: بازیابی از پشتیبان (در پروسه جدید)', () => {
    fs.writeFileSync(path.join(tmp, 'products.json'), '{ not json');
    const out = execFileSync(process.execPath, ['-e', "const db=require('./src/db');db.init().then(()=>console.log('N='+db.peek('products').length))"], { cwd: path.join(__dirname, '..'), env: { ...process.env } }).toString();
    assert(/N=\d+/.test(out), out);
    assert(fs.readdirSync(tmp).some((f) => f.includes('.corrupt-')));
  });
  await t('JSON خراب بدون پشتیبان: توقف با خطای واضح (بدون بازنویسی)', () => {
    const t2 = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-selftest2-'));
    fs.writeFileSync(path.join(t2, 'users.json'), 'garbage');
    let failed = false;
    try { execFileSync(process.execPath, ['-e', "require('./src/db').init().catch(e=>{console.error(e.message);process.exit(3)})"], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: t2 }, stdio: 'pipe' }); } catch (e) { failed = e.status === 3 && /خراب/.test(String(e.stderr)); }
    assert(failed);
    assert.strictEqual(fs.readFileSync(path.join(t2, 'users.json'), 'utf8'), 'garbage');
  });

  console.log('قیمت‌گذاری');
  const settings = db.get('settings');
  const products = db.get('products');
  const hp = products.find((p) => p.slug === 'wireless-headphone-ava'); // ۴٬۸۵۰٬۰۰۰ با ۱۵٪ تخفیف
  await t('تخفیف درصدی', () => assert.strictEqual(unitFinal(hp), 4122500));
  await t('جمع جزء، تخفیف، ارسال و مجموع', () => {
    const cable = products.find((p) => p.slug === 'braided-usbc-cable'); // ۲۴۵٬۰۰۰
    const r = priceCart([{ productId: cable.id, quantity: 2 }], products, settings, 'standard');
    assert(r.ok); assert.strictEqual(r.subtotal, 490000); assert.strictEqual(r.discount, 0); assert.strictEqual(r.shipping, 60000); assert.strictEqual(r.total, 550000);
  });
  await t('ارسال رایگان بالای حد مجاز', () => {
    const r = priceCart([{ productId: hp.id, quantity: 1 }], products, settings, 'express');
    assert(r.ok && r.freeShipping && r.shipping === 0 && r.total === 4122500 && r.discount === 727500);
  });
  await t('تعداد بیش از موجودی، ناموجود، غیرفعال و ناشناس گزارش می‌شوند', () => {
    const dm = products.find((p) => p.slug === 'ceramic-cookware-7pc'); // موجودی ۹
    const r = priceCart([{ productId: dm.id, quantity: 50 }], products, settings, 'standard');
    assert(!r.ok); assert.strictEqual(r.lines[0].quantity, 9); assert(r.issues.some((i) => i.code === 'insufficient_stock' && i.available === 9));
    for (const [slug, code] of [['led-desk-lamp', 'out_of_stock'], ['handheld-console-soon', 'unavailable']]) {
      const r2 = priceCart([{ productId: products.find((p) => p.slug === slug).id, quantity: 1 }], products, settings, 'standard');
      assert(!r2.ok && r2.issues[0].code === code, slug);
    }
    assert(priceCart([{ productId: 'nope', quantity: 1 }], products, settings, 'standard').issues[0].code === 'unavailable');
  });
  await t('روش ارسال نامعتبر رد می‌شود؛ آیتم‌های تکراری ادغام می‌شوند', () => {
    const c = products.find((p) => p.slug === 'braided-usbc-cable');
    assert(!priceCart([{ productId: c.id, quantity: 1 }], products, settings, 'hack').ok);
    const r = priceCart([{ productId: c.id, quantity: 1 }, { productId: c.id, quantity: 2 }], products, settings, 'standard');
    assert.strictEqual(r.lines.length, 1); assert.strictEqual(r.lines[0].quantity, 3);
  });
  await t('بازگرداندن موجودی هنگام لغو', () => {
    const ps = db.get('products'); const p = ps[0]; const s0 = p.stock; const sold0 = p.soldCount;
    restock(ps, { items: [{ productId: p.id, quantity: 3 }] });
    assert.strictEqual(ps[0].stock, s0 + 3); assert.strictEqual(ps[0].soldCount, sold0 - 3);
    assert.deepStrictEqual(TRANSITIONS.delivered, []); assert(!TRANSITIONS.shipped.includes('cancelled'));
  });

  console.log('اعتبارسنجی ورودی');
  const bad = (fn) => { try { fn(); } catch (e) { return e; } return null; };
  await t('ثبت‌نام معتبر (ارقام فارسی، ایمیل .local، تبدیل شماره)', () => {
    const r = input.parseRegister({ name: '  علی   رضایی ', email: 'Test@Example.LOCAL', phone: '۰۹۱۲۳۴۵۶۷۸۹', password: 'abc12345xyz' });
    assert.strictEqual(r.email, 'test@example.local'); assert.strictEqual(r.phone, '09123456789'); assert.strictEqual(r.name, 'علی رضایی');
    assert.strictEqual(input.parseRegister({ name: 'علی', email: 'a@b.cc', phone: '+989123456789', password: 'abc12345xyz' }).phone, '09123456789');
  });
  await t('ثبت‌نام نامعتبر: رمز ضعیف/ایمیل بد/شماره بد', () => {
    for (const body of [
      { name: 'علی', email: 'x', phone: '09123456789', password: 'abc12345xyz' },
      { name: 'علی', email: 'a@b.cc', phone: '123', password: 'abc12345xyz' },
      { name: 'علی', email: 'a@b.cc', phone: '09123456789', password: 'short1' },
      { name: 'علی', email: 'a@b.cc', phone: '09123456789', password: 'onlyletters' },
      { name: 'ع', email: 'a@b.cc', phone: '09123456789', password: 'abc12345xyz' },
      null, 'string', [],
    ]) { const e = bad(() => input.parseRegister(body)); assert(e && e.status === 400, JSON.stringify(body)); }
  });
  await t('ورود: ایمیل/شماره نرمال می‌شود', () => {
    assert.strictEqual(input.parseLogin({ identifier: 'A@B.CO', password: 'x' }).identifier, 'a@b.co');
    assert.strictEqual(input.parseLogin({ identifier: '۰۹۱۲۳۴۵۶۷۸۹', password: 'x' }).identifier, '09123456789');
    assert(bad(() => input.parseLogin({ identifier: 'a@b.co' })));
  });
  await t('مسیر تصویر: traversal، مسیر ویندوز و SVG در uploads رد می‌شود', () => {
    for (const p of ['../../etc/passwd', 'C:\\Windows\\x.png', 'uploads/products/../x.png', '/uploads/products/abcdef123456.png', 'uploads/products/abcdef123456.svg', 'uploads/products/abcdef123456.png%00', 'database/users.json', 'assets/images/products/a/b.png']) {
      assert(bad(() => input.parseProduct({ image: p }, true)), p);
    }
    for (const p of ['uploads/products/abcdef1234567890.jpg', 'assets/images/products/wireless-headphone-ava.svg', 'assets/images/placeholders/no-image.svg']) assert(!bad(() => input.parseProduct({ image: p }, true)), p);
  });
  await t('محصول: ایجاد نیازمند فیلدهای الزامی، ویرایش جزئی مجاز', () => {
    assert(bad(() => input.parseProduct({ name: 'محصول' })));
    assert.deepStrictEqual(input.parseProduct({ price: '۱۲۰۰', stock: 3 }, true), { price: 1200, stock: 3 });
    assert(bad(() => input.parseProduct({ discountPercent: 95 }, true)));
    assert(bad(() => input.parseProduct({ price: -1 }, true)));
    assert(bad(() => input.parseProduct({ price: 1.5 }, true)));
  });
  await t('پرداخت: رد بدون پذیرش قوانین/کد پستی بد؛ پذیرش داده کامل', () => {
    const base = { items: [{ productId: 'p1', quantity: 2 }], shippingMethod: 'standard', paymentMethod: 'dev_simulated', acceptTerms: true, address: { fullName: 'علی رضایی', phone: '09123456789', city: 'تهران', address: 'خیابان آزادی، پلاک ۱۰', postalCode: '۱۲۳۴۵۶۷۸۹۰' } };
    const ok1 = input.parseCheckout(base);
    assert.strictEqual(ok1.address.postalCode, '1234567890');
    assert(bad(() => input.parseCheckout({ ...base, acceptTerms: false })));
    assert(bad(() => input.parseCheckout({ ...base, address: { ...base.address, postalCode: '12' } })));
    assert(bad(() => input.parseCheckout({ ...base, items: [{ productId: 'p1', quantity: 0 }] })));
    assert(bad(() => input.parseCheckout({ ...base, items: [] })));
    assert(bad(() => input.parseCheckout({ ...base, items: [{ productId: 'p1', quantity: 1000 }] })));
  });
  await t('نامک و جستجوی فارسی', () => {
    assert.strictEqual(slugify('هدفون  بی‌سیم مدل ۲'), 'هدفون-بی-سیم-مدل-2');
    assert.strictEqual(fa('كيف'), fa('کیف'));
    assert.strictEqual(uniqueSlug('a', [{ id: '1', slug: 'a' }, { id: '2', slug: 'a-2' }]), 'a-3');
  });
  await t('publicUser هرگز passwordHash نشان نمی‌دهد', () => {
    const o = publicUser({ id: 'u', name: 'n', email: 'e', passwordHash: 'SECRET', role: 'customer', active: true, createdAt: 'x' });
    assert(!JSON.stringify(o).includes('SECRET')); assert(!('passwordHash' in o));
  });

  console.log('نشست‌ها');
  await t('ساخت، جستجو، حذف نشست؛ فقط هش توکن ذخیره می‌شود', async () => {
    const s = await sessions.create('u_test');
    assert(sessions.lookup(s.token));
    assert(!fs.readFileSync(path.join(tmp, 'sessions.json'), 'utf8').includes(s.token), 'توکن خام نباید ذخیره شود');
    assert.strictEqual(sessions.lookup('wrong-token'), null);
    await sessions.destroy(s.token);
    assert.strictEqual(sessions.lookup(s.token), null);
  });
  await t('نشست منقضی/بی‌فعالیت رد می‌شود؛ حداکثر ۵ نشست برای هر کاربر', async () => {
    const s = await sessions.create('u_exp');
    await db.transaction(['sessions'], (d) => { d.sessions.find((x) => x.userId === 'u_exp').expiresAt = Date.now() - 1; });
    assert.strictEqual(sessions.lookup(s.token), null);
    const toks = []; for (let i = 0; i < 7; i++) toks.push(await sessions.create('u_many'));
    assert.strictEqual(db.peek('sessions').filter((x) => x.userId === 'u_many').length, 5);
    assert.strictEqual(sessions.lookup(toks[0].token), null); assert(sessions.lookup(toks[6].token));
    await sessions.destroyForUser('u_many');
    assert.strictEqual(db.peek('sessions').filter((x) => x.userId === 'u_many').length, 0);
  });
  await t('ورود دوباره توکن متفاوت می‌سازد (ضد fixation)', async () => {
    const a = await sessions.create('u_fix'); const b = await sessions.create('u_fix');
    assert.notStrictEqual(a.token, b.token); assert.notStrictEqual(a.csrf, b.csrf);
  });
  await t('مقایسه ایمن CSRF', () => { assert(sessions.safeEqual('abc', 'abc')); assert(!sessions.safeEqual('abc', 'abd')); assert(!sessions.safeEqual('abc', 'abcd')); });


  console.log('تنظیمات هاست ابری');
  const cfgOf = (extra) => JSON.parse(execFileSync(process.execPath, ['-e', "const c=require('./src/config');console.log(JSON.stringify({host:c.HOST,secure:c.SECURE_COOKIES,sim:c.DEV_SIMULATED_PAYMENT,origins:c.ALLOWED_ORIGINS}))"], { cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, DATA_DIR: tmp, ...extra } }).toString());
  await t('پیش‌فرض: فقط محلی، کوکی غیر Secure، پرداخت آزمایشی روشن', () => { const c = cfgOf({}); assert.deepStrictEqual([c.host, c.secure, c.sim], ['127.0.0.1', false, true]); });
  await t('production: کوکی Secure روشن و پرداخت آزمایشی خاموش', () => { const c = cfgOf({ NODE_ENV: 'production' }); assert.deepStrictEqual([c.secure, c.sim], [true, false]); });
  await t('production روی HTTP: COOKIE_SECURE=false کوکی را غیر Secure می‌کند', () => { assert.strictEqual(cfgOf({ NODE_ENV: 'production', COOKIE_SECURE: 'false' }).secure, false); });
  await t('دمو: DEV_SIMULATED_PAYMENT=true در production روشن می‌شود', () => { assert.strictEqual(cfgOf({ NODE_ENV: 'production', DEV_SIMULATED_PAYMENT: 'true' }).sim, true); assert.strictEqual(cfgOf({ DEV_SIMULATED_PAYMENT: 'false' }).sim, false); });
  await t('PUBLIC_URL به Originهای مجاز اضافه می‌شود و HOST قابل تنظیم است', () => { const c = cfgOf({ PUBLIC_URL: 'http://example.test:45892/path', HOST: '0.0.0.0' }); assert.deepStrictEqual([c.host, c.origins], ['0.0.0.0', ['http://example.test:45892']]); });

  console.log('قفل «یک سرور»');
  const lockPath = path.join(tmp, '.server.lock');
  await t('قفل تازه با pid زنده = در حال اجرا؛ قفل کهنه یا pid مرده = آزاد', () => {
    fs.writeFileSync(lockPath, String(process.ppid));
    assert(db.serverRunning(), 'قفل تازه باید فعال باشد');
    const old = new Date(Date.now() - 120000); fs.utimesSync(lockPath, old, old);
    assert.strictEqual(db.serverRunning(), 0, 'قفل کهنه باید آزاد باشد');
    fs.writeFileSync(lockPath, '999999'); assert.strictEqual(db.serverRunning(), 0, 'pid مرده باید آزاد باشد');
    fs.unlinkSync(lockPath);
  });
  await t('acquireLock/releaseLock', () => { db.acquireLock(); assert.strictEqual(Number(fs.readFileSync(lockPath, 'utf8')), process.pid); db.releaseLock(); assert(!fs.existsSync(lockPath)); });

  let hasBcrypt = true; try { require.resolve('bcryptjs'); } catch { hasBcrypt = false; }
  if (hasBcrypt) {
    console.log('راه‌اندازی خودکار owner (هاست بدون ترمینال)');
    const runBoot = (dir, env) => execFileSync(process.execPath, ['-e', "require('./src/db').init().then(async()=>{const r=await require('./src/bootstrap').autoSetup({log(){},warn(){},error(){}});const db=require('./src/db');console.log(JSON.stringify({created:r.created,reason:r.reason||null,users:db.peek('users').length,products:db.peek('products').length,hash:(db.peek('users')[0]||{}).passwordHash||''}))})"], { cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', DATA_DIR: dir, ...env } }).toString();
    const bdir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-boot-'));
    await t('بدون OWNER_INITIAL_PASSWORD چیزی ساخته نمی‌شود', () => { const r = JSON.parse(runBoot(bdir, {})); assert.deepStrictEqual([r.created, r.reason, r.users], [false, 'no-password', 0]); });
    await t('رمز ضعیف رد می‌شود', () => { const r = JSON.parse(runBoot(bdir, { OWNER_INITIAL_PASSWORD: 'short' })); assert.deepStrictEqual([r.created, r.reason], [false, 'invalid-password']); });
    await t('رمز معتبر: owner + داده نمونه، رمز به‌صورت هش', () => { const r = JSON.parse(runBoot(bdir, { OWNER_INITIAL_PASSWORD: 'StrongPass1234' })); assert(r.created && r.users === 1 && r.products === 13); assert(!r.hash.includes('StrongPass1234') && r.hash.length > 20); });
    await t('اجرای دوباره: owner بازنویسی نمی‌شود', () => { const r = JSON.parse(runBoot(bdir, { OWNER_INITIAL_PASSWORD: 'AnotherPass9999' })); assert.deepStrictEqual([r.created, r.reason, r.users], [false, 'exists', 1]); });
    fs.rmSync(bdir, { recursive: true, force: true });
  } else console.log('راه‌اندازی خودکار owner: رد شد (bcryptjs نصب نیست)');

  let bc = null; try { bc = require('bcryptjs'); } catch { /* هنوز نصب نشده */ }
  if (bc) {
    console.log('رمزنگاری (bcryptjs نصب است)');
    await t('هش bcrypt و تطبیق رمز', async () => {
      const { hashPassword, verifyPassword } = require('../src/security');
      const h = await hashPassword('Secret123abc');
      assert(h.startsWith('$2')); assert(await verifyPassword('Secret123abc', h)); assert(!(await verifyPassword('secret123abc', h)));
    });
  } else console.log('رمزنگاری: رد شد (bcryptjs هنوز نصب نیست — بعد از npm install دوباره اجرا کنید)');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\nنتیجه: ${pass} موفق، ${failN} ناموفق`);
  process.exit(failN ? 1 : 0);
})();
