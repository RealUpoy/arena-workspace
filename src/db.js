'use strict';
/*
  دیتابیس JSON محلی — فقط برای توسعه و نمونه اولیه کوچک.
  - همه داده‌ها هنگام شروع در حافظه بارگذاری می‌شوند و نوشتن‌ها از یک صف سراسری (قفل) عبور می‌کنند.
  - هر نوشتن: اعتبارسنجی → نوشتن در فایل موقت → rename اتمی. در صورت خطا هیچ تغییری ثبت نمی‌شود.
  - فقط «یک پروسه سرور» باید روی این پوشه کار کند (قفل pid در database/.server.lock).
  - JSON خراب: نسخه خراب کنار گذاشته می‌شود و آخرین پشتیبان بازیابی می‌شود؛ بدون پشتیبان، برنامه متوقف می‌شود (بازنویسی بی‌صدا نداریم).
*/
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const cfg = require('./config');
const { validators, defaults } = require('./schemas');

const NAMES = ['users', 'products', 'categories', 'orders', 'sessions', 'settings', 'otp_challenges', 'audit_log', 'tickets', 'notifications', 'wallets', 'wallet_ledger', 'withdrawals', 'gateways', 'payments', 'coupons', 'coupon_usages', 'pages'];
const BACKUP_NAMES = ['users', 'products', 'categories', 'orders', 'settings', 'audit_log', 'tickets', 'notifications', 'wallets', 'wallet_ledger', 'withdrawals', 'gateways', 'payments', 'coupons', 'coupon_usages', 'pages']; // sessions/otp پشتیبان‌گیری نمی‌شود
const cache = {};
let chain = Promise.resolve();

const fpath = (n) => path.join(cfg.DB_DIR, n + '.json');
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
// structuredClone از Node 17 است؛ داده‌های ما فقط JSON هستند پس جایگزین ساده برای Node 16 کافی است
const clone = typeof structuredClone === 'function' ? structuredClone : (v) => JSON.parse(JSON.stringify(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function atomicWrite(name, data) {
  const f = fpath(name);
  const tmp = `${f}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  for (let i = 0; ; i++) {
    try { await fsp.rename(tmp, f); return; } catch (e) {
      // روی ویندوز آنتی‌ویروس گاهی فایل را لحظه‌ای قفل می‌کند
      if (i >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { await fsp.unlink(tmp).catch(() => {}); throw e; }
      await sleep(60 * (i + 1));
    }
  }
}

/*
  ===== ثبت چندفایلی «اتمیک» با ژورنال (roll-forward) =====
  مشکل: یک تراکنش مالی چند فایل JSON را تغییر می‌دهد و کرش بین rename ها می‌توانست فایل‌ها را ناهماهنگ بگذارد.
  راه‌حل: ۱) همه فایل‌های جدید کامل نوشته و fsync می‌شوند (*.stg)  ۲) ژورنال .txn.json «اتمیک» (rename) ساخته می‌شود
  — از این لحظه تراکنش «تعهد‌شده» است  ۳) rename ها انجام و ژورنال حذف می‌شود. هنگام راه‌اندازی اگر ژورنال مانده باشد،
  rename های باقیمانده کامل می‌شود. اگر کرش قبل از ژورنال بود، هیچ‌چیز اعمال نشده و فایل‌های *.stg دور ریخته می‌شوند.
  محدودیت: این برای کرش «پروسه» است؛ قطع برق بدون fsync دایرکتوری روی بعضی فایل‌سیستم‌ها هنوز ریسک دارد.
*/
const JOURNAL = () => path.join(cfg.DB_DIR, '.txn.json');
const test = { crash: null }; // فقط تست‌ها
async function writeSynced(file, text) {
  const fh = await fsp.open(file, 'w');
  try { await fh.writeFile(text, 'utf8'); await fh.sync().catch(() => {}); } finally { await fh.close(); }
}
async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { await fsp.rename(from, to); return; } catch (e) {
      if (i >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await sleep(60 * (i + 1));
    }
  }
}
async function recoverJournal() {
  let j = null;
  try { j = JSON.parse(await fsp.readFile(JOURNAL(), 'utf8')); } catch { /* بدون ژورنال یا ناقص */ }
  if (j && Array.isArray(j.files)) {
    for (const f of j.files) {
      const from = path.join(cfg.DB_DIR, path.basename(f.tmp)); const to = path.join(cfg.DB_DIR, path.basename(f.final));
      try { await renameRetry(from, to); } catch (e) { if (e.code !== 'ENOENT') throw e; } // ENOENT: قبلاً rename شده
    }
    console.warn(`[db] ژورنال ناتمام تراکنش ${j.id} کامل شد (${j.files.length} فایل).`);
  }
  await fsp.unlink(JOURNAL()).catch(() => {});
  try { for (const f of await fsp.readdir(cfg.DB_DIR)) if (f.endsWith('.stg')) await fsp.unlink(path.join(cfg.DB_DIR, f)).catch(() => {}); } catch { /* ignore */ }
}
async function commitAll(changed, draft) {
  if (changed.length === 1) { await atomicWrite(changed[0], draft[changed[0]]); return; }
  const files = [];
  try {
    for (const n of changed) {
      const tmp = `${fpath(n)}.${process.pid}.${files.length}.stg`;
      await writeSynced(tmp, JSON.stringify(draft[n], null, 2));
      files.push({ tmp: path.basename(tmp), final: path.basename(fpath(n)) });
    }
    if (test.crash === 'before-journal') throw new Error('TEST_CRASH');
    const jtmp = JOURNAL() + '.' + process.pid + '.new';
    await writeSynced(jtmp, JSON.stringify({ id: stamp(), files }));
    await renameRetry(jtmp, JOURNAL());
  } catch (e) {
    for (const f of files) await fsp.unlink(path.join(cfg.DB_DIR, f.tmp)).catch(() => {});
    throw e;
  }
  if (test.crash === 'after-journal') throw new Error('TEST_CRASH');
  for (let i = 0; i < files.length; i++) {
    await renameRetry(path.join(cfg.DB_DIR, files[i].tmp), path.join(cfg.DB_DIR, files[i].final));
    if (test.crash === 'after-first-rename' && i === 0) throw new Error('TEST_CRASH');
  }
  await fsp.unlink(JOURNAL()).catch(() => {});
}

async function backupFiles(name) {
  try {
    return (await fsp.readdir(cfg.BACKUP_DIR)).filter((f) => f.startsWith(name + '.') && f.endsWith('.json')).sort();
  } catch { return []; }
}

async function restoreFromBackup(name) {
  const files = await backupFiles(name);
  for (const f of files.reverse()) {
    try {
      const d = JSON.parse(await fsp.readFile(path.join(cfg.BACKUP_DIR, f), 'utf8'));
      validators[name](d);
      await atomicWrite(name, d);
      console.warn(`[db] ${name}.json از پشتیبان ${f} بازیابی شد.`);
      return d;
    } catch { /* نسخه بعدی */ }
  }
  return null;
}

async function load(name) {
  const f = fpath(name);
  let raw;
  try { raw = await fsp.readFile(f, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`خواندن ${f} ممکن نیست (${e.code || e.message}). دسترسی پوشه را بررسی کنید.`);
    const restored = BACKUP_NAMES.includes(name) ? await restoreFromBackup(name) : null;
    if (restored) return restored;
    const d = defaults[name]();
    validators[name](d);
    await atomicWrite(name, d);
    return d;
  }
  try {
    const d = JSON.parse(raw);
    validators[name](d);
    return d;
  } catch (err) {
    await fsp.copyFile(f, `${f}.corrupt-${stamp()}`).catch(() => {});
    const restored = await restoreFromBackup(name);
    if (restored) return restored;
    throw new Error(`فایل ${name}.json خراب یا نامعتبر است (${err.message}) و پشتیبان سالمی نیست. فایل دست‌نخورده مانده؛ آن را دستی بررسی کنید.`);
  }
}

async function prune(name, keep = 30) {
  const files = await backupFiles(name);
  for (const f of files.slice(0, Math.max(0, files.length - keep))) await fsp.unlink(path.join(cfg.BACKUP_DIR, f)).catch(() => {});
}

async function backup(names = BACKUP_NAMES, label = '') {
  const s = stamp() + (label ? '_' + label.replace(/[^a-z0-9-]/gi, '') : '');
  for (const n of names) {
    try { await fsp.copyFile(fpath(n), path.join(cfg.BACKUP_DIR, `${n}.${s}.json`)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await prune(n);
  }
  return s;
}

async function init() {
  for (const d of [cfg.DB_DIR, cfg.BACKUP_DIR, cfg.UPLOAD_DIR]) await fsp.mkdir(d, { recursive: true });
  await recoverJournal();
  for (const n of NAMES) cache[n] = await load(n);
  // یک پشتیبان خودکار در روز
  const last = (await backupFiles('users')).pop();
  let age = Infinity;
  if (last) { try { age = Date.now() - (await fsp.stat(path.join(cfg.BACKUP_DIR, last))).mtimeMs; } catch { /* ignore */ } }
  if (age > 24 * 3600e3) await backup(BACKUP_NAMES, 'auto');
}

// کپی امن برای خواندن در مسیرهای عادی
const get = (name) => clone(cache[name]);
// ارجاع مستقیم فقط‌خواندنی (تغییرش ندهید!) برای مسیرهای پرتکرار مثل نشست‌ها
const peek = (name) => cache[name];

/*
  transaction(names, fn, {backup, label})
  fn یک «پیش‌نویس» از مجموعه‌ها می‌گیرد؛ اگر بدون خطا تمام شود، تغییرها اعتبارسنجی و ذخیره می‌شوند.
  اگر fn خطا بدهد (مثلاً HttpError) هیچ چیز ذخیره نمی‌شود.
*/
function transaction(names, fn, opts = {}) {
  const run = async () => {
    if (opts.backup) await backup(opts.backup, opts.label || 'pre-change');
    const draft = {};
    for (const n of names) draft[n] = clone(cache[n]);
    const result = await fn(draft);
    const changed = names.filter((n) => JSON.stringify(draft[n]) !== JSON.stringify(cache[n]));
    for (const n of changed) validators[n](draft[n]);
    await commitAll(changed, draft);
    for (const n of changed) cache[n] = draft[n];
    return result;
  };
  const p = chain.then(run);
  chain = p.catch(() => {});
  return p;
}

const idle = () => chain;

// ---- قفل «یک سرور» ----
// فایل قفل شامل pid است و هر ۱۰ ثانیه «زنده‌نگه‌داشته» می‌شود. اگر پروسه مرده باشد یا قفل بیش از ۳۰ ثانیه تازه نشده باشد
// (مثلاً بعد از خاموشی ناگهانی یا ری‌استارت کانتینر هاست) قفل کهنه حساب می‌شود و سرور جدید بدون مشکل بالا می‌آید.
const LOCK_STALE_MS = 30000;
let heartbeat = null;
const lockFile = () => path.join(cfg.DB_DIR, '.server.lock');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function serverRunning() {
  try {
    const f = lockFile();
    const pid = Number(fs.readFileSync(f, 'utf8'));
    const age = Date.now() - fs.statSync(f).mtimeMs;
    return pid && pid !== process.pid && alive(pid) && age < LOCK_STALE_MS ? pid : 0;
  } catch { return 0; }
}
function acquireLock() {
  const pid = serverRunning();
  if (pid) throw new Error(`سرور دیگری (pid ${pid}) از همین دیتابیس استفاده می‌کند.`);
  fs.mkdirSync(cfg.DB_DIR, { recursive: true });
  fs.writeFileSync(lockFile(), String(process.pid));
  heartbeat = setInterval(() => { try { const t = new Date(); fs.utimesSync(lockFile(), t, t); } catch { /* ignore */ } }, 10000);
  heartbeat.unref();
}
function releaseLock() {
  if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
  try { if (Number(fs.readFileSync(lockFile(), 'utf8')) === process.pid) fs.unlinkSync(lockFile()); } catch { /* ignore */ }
}

// فقط برای تست کرش (شبیه‌سازی ری‌استارت پروسه)
const __test = { setCrash: (p) => { test.crash = p; }, restart: async () => { await recoverJournal(); for (const n of NAMES) cache[n] = await load(n); } };

module.exports = { init, get, peek, transaction, backup, idle, serverRunning, acquireLock, releaseLock, NAMES, __test };
