'use strict';
/*
  ============================================================================
  کیف پول و دفتر کل  —  واحد پول: «تومان» (عدد صحیح). تبدیل به ریال فقط در آداپتور درگاه انجام می‌شود.
  ============================================================================
  همه توابع روی یک «draft» تراکنش دیتابیس کار می‌کنند (باید داخل db.transaction با مجموعه‌های
  ['wallets','wallet_ledger', ...] صدا زده شوند)، پس هر تغییر مالی همراه با سفارش/برداشت در «یک» تراکنش و all-or-nothing است.

  مدل: هر کیف پول دو سطل دارد:  balance (قابل خرج)  و  held (رزرو: برداشت در انتظار).
  هر ردیف دفتر کل: availableDelta و heldDelta دارد؛ تغییرناپذیر است (فقط افزوده می‌شود).
  هم‌خوانی: wallet.balance == Σ availableDelta ،  wallet.held == Σ heldDelta  (reconcile()).
  idempotencyKey یکتا: تکرار همان درخواست هرگز دوباره ثبت نمی‌شود (replayed:true).
*/
const crypto = require('crypto');
const { HttpError } = require('../errors');
const { rid, nowIso } = require('../util');

const MAX_AMOUNT = 100_000_000_000; // ۱۰۰ میلیارد تومان؛ مرز ایمنی برای عدد صحیح
const TYPES = {
  topup: 'شارژ کیف پول', order_payment: 'پرداخت سفارش', refund: 'بازگشت وجه سفارش', adjustment: 'اصلاح توسط مدیر',
  withdrawal_hold: 'رزرو برداشت', withdrawal_release: 'آزادسازی برداشت', withdrawal_settle: 'برداشت انجام‌شده',
  checkout_hold: 'رزرو پرداخت سفارش', checkout_release: 'آزادسازی رزرو سفارش', checkout_settle: 'پرداخت سفارش (رزرو)',
};

const isMoney = (n) => Number.isSafeInteger(n) && Math.abs(n) <= MAX_AMOUNT;
function assertPositive(n, label = 'مبلغ') {
  if (!Number.isSafeInteger(n) || n <= 0 || n > MAX_AMOUNT) throw new HttpError(400, 'VALIDATION', `${label} نامعتبر است.`, { amount: `${label} باید عدد صحیح مثبت (تومان) باشد` });
}

function wallet(draft, userId) {
  let w = draft.wallets.find((x) => x.userId === userId);
  if (!w) { const t = nowIso(); w = { userId, balance: 0, held: 0, createdAt: t, updatedAt: t }; draft.wallets.push(w); }
  return w;
}

function newRef(draft) {
  for (;;) {
    const ref = 'WT-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!draft.wallet_ledger.some((e) => e.ref === ref)) return ref;
  }
}

function post(draft, { userId, type, availableDelta = 0, heldDelta = 0, idempotencyKey, relatedType = '', relatedId = '', actorId = null, reason = '' }) {
  if (!userId || !TYPES[type]) throw new Error('wallet.post: ورودی نامعتبر');
  if (!isMoney(availableDelta) || !isMoney(heldDelta) || (availableDelta === 0 && heldDelta === 0)) throw new Error('wallet.post: مبلغ نامعتبر');
  if (idempotencyKey) {
    const ex = draft.wallet_ledger.find((e) => e.idempotencyKey === idempotencyKey);
    if (ex) {
      if (ex.userId !== userId || ex.type !== type || ex.availableDelta !== availableDelta || ex.heldDelta !== heldDelta) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'این درخواست قبلاً با مقدار دیگری ثبت شده است.');
      return { entry: ex, replayed: true };
    }
  }
  const w = wallet(draft, userId);
  const balance = w.balance + availableDelta; const held = w.held + heldDelta;
  if (balance < 0) throw new HttpError(409, 'INSUFFICIENT_BALANCE', 'موجودی کیف پول کافی نیست.');
  if (held < 0) throw new Error('wallet.post: رزرو منفی (نقض یکپارچگی)');
  w.balance = balance; w.held = held; w.updatedAt = nowIso();
  const entry = {
    id: rid('wl'), ref: newRef(draft), userId, type, availableDelta, heldDelta, balanceAfter: balance, heldAfter: held, status: 'posted',
    relatedType, relatedId, ...(idempotencyKey ? { idempotencyKey } : {}), actorId, reason: String(reason).slice(0, 300), createdAt: nowIso(),
  };
  draft.wallet_ledger.push(entry);
  return { entry, replayed: false };
}

// ---- عملیات سطح بالا ----
const credit = (d, p) => { assertPositive(p.amount); return post(d, { ...p, availableDelta: p.amount }); };
const debit = (d, p) => { assertPositive(p.amount); return post(d, { ...p, availableDelta: -p.amount }); };

function payOrder(draft, order, userId) {
  const { entry } = post(draft, { userId, type: 'order_payment', availableDelta: -order.total, idempotencyKey: 'order-pay:' + order.id, relatedType: 'order', relatedId: order.id });
  order.paymentStatus = 'paid';
  order.payments = [...(order.payments || []), { id: rid('pay'), method: 'wallet', amount: order.total, ref: entry.ref, at: nowIso() }];
  order.paidAmount = order.payments.reduce((s, p) => s + p.amount, 0);
  return entry;
}

/*
  بازگشت کامل مبلغ «واقعاً پرداخت‌شده» سفارش به کیف پول (ترکیبی کیف پول+درگاه هم کامل و دقیقاً یک‌بار).
  رکوردهای پرداخت اصلی دست‌نخورده می‌مانند. idempotent: تکرار هیچ اثری ندارد.
*/
function refundOrder(draft, order, actorId, reason = '') {
  if (order.paymentStatus === 'refunded' || (order.refund && order.refund.status === 'completed')) return { refunded: false, reason: 'ALREADY_REFUNDED' };
  if (order.paymentStatus !== 'paid') return { refunded: false, reason: 'NOT_PAID' };
  const amount = (order.paidAmount || 0) - (order.refundedAmount || 0);
  if (amount <= 0) return { refunded: false, reason: 'NOTHING_TO_REFUND' };
  const refRef = 'RF-' + order.id + '-' + crypto.randomBytes(2).toString('hex').toUpperCase();
  const { entry, replayed } = post(draft, { userId: order.customerId, type: 'refund', availableDelta: amount, idempotencyKey: 'refund:' + order.id, relatedType: 'order', relatedId: order.id, actorId, reason });
  order.paymentStatus = 'refunded';
  order.refundedAmount = amount;
  order.refund = { status: 'completed', ref: refRef, ledgerRef: entry.ref, amount, destination: 'wallet', at: nowIso(), by: actorId || null };
  return { refunded: !replayed, amount, ledgerRef: entry.ref, refundRef: refRef };
}

// ---- رزرو کیف پول برای پرداخت ترکیبی (کیف پول + درگاه) ----
// hold: موجودی آزاد → رزرو. settle (پرداخت موفق): رزرو مصرف می‌شود. release (ناموفق/لغو/منقضی): رزرو به موجودی آزاد برمی‌گردد.
// هر کدام idempotent با کلید یکتا؛ settle و release هرگز هر دو روی یک پرداخت انجام نمی‌شوند.
function checkoutHold(draft, { userId, amount, paymentId, orderId }) {
  assertPositive(amount);
  return post(draft, { userId, type: 'checkout_hold', availableDelta: -amount, heldDelta: amount, idempotencyKey: 'co-hold:' + paymentId, relatedType: 'order', relatedId: orderId });
}
function checkoutSettle(draft, { userId, amount, paymentId, orderId }) {
  if (draft.wallet_ledger.some((e) => e.idempotencyKey === 'co-release:' + paymentId)) throw new Error('wallet: رزرو قبلاً آزاد شده است');
  return post(draft, { userId, type: 'checkout_settle', heldDelta: -amount, idempotencyKey: 'co-settle:' + paymentId, relatedType: 'order', relatedId: orderId });
}
function checkoutRelease(draft, { userId, amount, paymentId, orderId }) {
  if (draft.wallet_ledger.some((e) => e.idempotencyKey === 'co-settle:' + paymentId)) throw new Error('wallet: رزرو قبلاً مصرف شده است');
  return post(draft, { userId, type: 'checkout_release', availableDelta: amount, heldDelta: -amount, idempotencyKey: 'co-release:' + paymentId, relatedType: 'order', relatedId: orderId });
}

// ---- اعتبارسنجی مقصد برداشت ----
const faDigits = (s) => String(s).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660));
function luhn(num) { let sum = 0; for (let i = 0; i < 16; i++) { let d = Number(num[15 - i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; } return sum % 10 === 0; }
function ibanValid(iban) { const r = iban.slice(4) + iban.slice(0, 4); let rem = 0; for (const ch of r) { const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch; for (const c of v) rem = (rem * 10 + Number(c)) % 97; } return rem === 1; }
function parseDestination(b) {
  const bad = (m) => new HttpError(400, 'VALIDATION', m, { destination: m });
  const raw = faDigits(String((b && b.destination) || '')).replace(/[\s-]/g, '').toUpperCase();
  const method = b && b.method;
  if (method === 'card') { if (!/^\d{16}$/.test(raw) || !luhn(raw)) throw bad('شماره کارت نامعتبر است.'); return { method, destination: raw }; }
  if (method === 'sheba') { const s = raw.startsWith('IR') ? raw : 'IR' + raw; if (!/^IR\d{24}$/.test(s) || !ibanValid(s)) throw bad('شماره شبا نامعتبر است.'); return { method, destination: s }; }
  throw new HttpError(400, 'VALIDATION', 'نوع مقصد را انتخاب کنید.', { method: 'کارت یا شبا' });
}
const mask = (d) => (d.length > 8 ? d.slice(0, 4) + ' •••• ' + d.slice(-4) : '••••');

// ---- برداشت ----
function requestWithdrawal(draft, { userId, amount, method, destination, holderName, minAmount, maxPending }) {
  assertPositive(amount);
  if (amount < minAmount) throw new HttpError(400, 'VALIDATION', `حداقل مبلغ برداشت ${minAmount.toLocaleString('en-US')} تومان است.`, { amount: 'کمتر از حداقل مجاز' });
  if (draft.withdrawals.filter((w) => w.userId === userId && (w.status === 'pending' || w.status === 'processing')).length >= maxPending) throw new HttpError(429, 'TOO_MANY_WITHDRAWALS', 'درخواست‌های برداشت در حال بررسی شما به حد مجاز رسیده است.');
  const id = rid('wd'); const t = nowIso();
  const w = { id, ref: 'WD-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(2).toString('hex').toUpperCase(), userId, amount, method, destination, holderName, status: 'pending', adminNote: '', trackingRef: '', createdAt: t, updatedAt: t, history: [{ status: 'pending', at: t, by: userId }] };
  post(draft, { userId, type: 'withdrawal_hold', availableDelta: -amount, heldDelta: amount, idempotencyKey: 'wd-hold:' + id, relatedType: 'withdrawal', relatedId: id });
  draft.withdrawals.push(w);
  return w;
}
const OPEN = ['pending', 'processing'];
function settleWithdrawal(draft, w, action, { actorId, trackingRef = '', adminNote = '' }) {
  if (!OPEN.includes(w.status)) throw new HttpError(409, 'BAD_TRANSITION', 'این درخواست دیگر قابل تغییر نیست.');
  const t = nowIso();
  if (action === 'processing') { if (w.status !== 'pending') throw new HttpError(409, 'BAD_TRANSITION', 'فقط درخواست در انتظار قابل شروع پردازش است.'); w.status = 'processing'; }
  else if (action === 'complete') {
    if (!trackingRef) throw new HttpError(400, 'VALIDATION', 'کد پیگیری انتقال را وارد کنید.', { trackingRef: 'الزامی است' });
    post(draft, { userId: w.userId, type: 'withdrawal_settle', heldDelta: -w.amount, idempotencyKey: 'wd-settle:' + w.id, relatedType: 'withdrawal', relatedId: w.id, actorId });
    w.status = 'paid'; w.trackingRef = trackingRef;
  } else if (action === 'reject' || action === 'cancel') {
    if (action === 'cancel' && w.status !== 'pending') throw new HttpError(409, 'BAD_TRANSITION', 'فقط درخواست در انتظار قابل لغو است.');
    post(draft, { userId: w.userId, type: 'withdrawal_release', availableDelta: w.amount, heldDelta: -w.amount, idempotencyKey: 'wd-release:' + w.id, relatedType: 'withdrawal', relatedId: w.id, actorId });
    w.status = action === 'cancel' ? 'cancelled' : 'rejected';
  } else throw new HttpError(400, 'VALIDATION', 'اقدام نامعتبر است.', { action: 'نامعتبر' });
  if (adminNote) w.adminNote = adminNote;
  w.updatedAt = t; w.history.push({ status: w.status, at: t, by: actorId, ...(action === 'complete' ? { trackingRef } : {}) });
  return w;
}

// ---- مغایرت‌گیری ----
function reconcile(wallets, ledger) {
  const sums = new Map(); const problems = [];
  const lastAfter = new Map();
  for (const e of ledger) {
    const s = sums.get(e.userId) || { a: 0, h: 0 }; s.a += e.availableDelta; s.h += e.heldDelta; sums.set(e.userId, s);
    if (e.balanceAfter !== s.a || e.heldAfter !== s.h) problems.push({ userId: e.userId, ref: e.ref, issue: 'زنجیره balanceAfter ناسازگار' });
    lastAfter.set(e.userId, e.ref);
  }
  for (const w of wallets) {
    const s = sums.get(w.userId) || { a: 0, h: 0 };
    if (w.balance !== s.a || w.held !== s.h) problems.push({ userId: w.userId, issue: `موجودی ${w.balance}/${w.held} با دفتر کل ${s.a}/${s.h} نمی‌خواند` });
  }
  for (const uid of sums.keys()) if (!wallets.some((w) => w.userId === uid)) problems.push({ userId: uid, issue: 'کیف پول ندارد ولی دفتر کل دارد' });
  return { ok: problems.length === 0, problems };
}

module.exports = { checkoutHold, checkoutSettle, checkoutRelease, TYPES, MAX_AMOUNT, wallet, post, credit, debit, payOrder, refundOrder, parseDestination, mask, requestWithdrawal, settleWithdrawal, reconcile, assertPositive };
