'use strict';
// npm run reconcile — فقط‌خواندنی: موجودی هر کیف پول را با مجموع دفتر کل مقایسه می‌کند. هیچ داده‌ای تغییر نمی‌کند.
const db = require('../src/db');
const { reconcile } = require('../src/services/wallet');
(async () => {
  await db.init();
  const r = reconcile(db.peek('wallets'), db.peek('wallet_ledger'));
  console.log(`کیف پول‌ها: ${db.peek('wallets').length} — ردیف دفتر کل: ${db.peek('wallet_ledger').length}`);
  if (r.ok) console.log('✔ همه موجودی‌ها با دفتر کل می‌خواند.');
  else { console.log('✘ مغایرت:'); r.problems.forEach((p) => console.log(' -', p.userId, p.ref || '', p.issue)); }
  process.exit(r.ok ? 0 : 1);
})();
