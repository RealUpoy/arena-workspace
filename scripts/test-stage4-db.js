'use strict';
// تست پایداری دیتابیس: کرش در نقاط مختلف commit چندفایلی (سفارش + کیف پول + دفتر کل) و بازیابی پس از «ری‌استارت»
const fs = require('fs'); const os = require('os'); const path = require('path'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-s4db-'));
process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development';
const db = require('../src/db'); const W = require('../src/services/wallet');
let pass = 0; let fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); } }
const bal = () => (db.peek('wallets').find((w) => w.userId === 'u1') || { balance: 0 }).balance;
const ledgerN = () => db.peek('wallet_ledger').length;
const fund = (key, amount = 1000) => db.transaction(['wallets', 'wallet_ledger', 'audit_log'], (d) => { W.credit(d, { userId: 'u1', type: 'topup', amount, idempotencyKey: key }); d.audit_log.push({ id: 'a_' + key + (global.__n = (global.__n || 0) + 1), at: new Date().toISOString(), action: 'test', meta: {} }); });
const consistent = () => { const r = W.reconcile(db.peek('wallets'), db.peek('wallet_ledger')); return r.ok; };
(async () => {
  await db.init();
  await t('commit چندفایلی عادی: هر سه فایل با هم تغییر می‌کنند و ژورنال باقی نمی‌ماند', async () => {
    await fund('ok1'); assert.strictEqual(bal(), 1000); assert(!fs.existsSync(path.join(tmp, '.txn.json'))); assert(consistent());
  });
  await t('کرش «قبل از ژورنال»: هیچ‌چیز اعمال نمی‌شود (rollback کامل) و فایل‌های stg پاک می‌شوند', async () => {
    db.__test.setCrash('before-journal'); await assert.rejects(fund('c1'), /TEST_CRASH/); db.__test.setCrash(null);
    assert(!fs.readdirSync(tmp).some((f) => f.endsWith('.stg'))); await db.__test.restart();
    assert.strictEqual(bal(), 1000); assert.strictEqual(ledgerN(), 1); assert(consistent());
  });
  await t('کرش «بعد از ژورنال و قبل از rename»: پس از ری‌استارت تراکنش کامل roll-forward می‌شود', async () => {
    db.__test.setCrash('after-journal'); await assert.rejects(fund('c2'), /TEST_CRASH/); db.__test.setCrash(null);
    assert(fs.existsSync(path.join(tmp, '.txn.json'))); await db.__test.restart();
    assert.strictEqual(bal(), 2000); assert.strictEqual(ledgerN(), 2); assert(db.peek('audit_log').some((a) => a.id.startsWith('a_c2'))); assert(consistent()); assert(!fs.existsSync(path.join(tmp, '.txn.json')));
  });
  await t('کرش «بعد از rename اولین فایل»: فایل‌های ناهماهنگ پس از ری‌استارت کامل و سازگار می‌شوند', async () => {
    db.__test.setCrash('after-first-rename'); await assert.rejects(fund('c3'), /TEST_CRASH/); db.__test.setCrash(null);
    await db.__test.restart(); assert.strictEqual(bal(), 3000); assert.strictEqual(ledgerN(), 3); assert(db.peek('audit_log').some((a) => a.id.startsWith('a_c3'))); assert(consistent());
  });
  await t('تکرار همان idempotencyKey پس از بازیابی دوباره ثبت نمی‌شود', async () => {
    await fund('c3'); assert.strictEqual(bal(), 3000); assert.strictEqual(ledgerN(), 3);
  });
  await t('کش و دیسک یکسان‌اند (بعد از restart از دیسک خوانده می‌شود)', async () => {
    const disk = JSON.parse(fs.readFileSync(path.join(tmp, 'wallets.json'), 'utf8')); assert.strictEqual(disk.find((w) => w.userId === 'u1').balance, bal());
  });
  console.log(`\nنتیجه پایداری دیتابیس: ${pass} موفق، ${fail} ناموفق`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
