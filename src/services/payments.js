'use strict';
/*
  ===== سرویس مرکزی پرداخت (مستقل از ارائه‌دهنده) =====
  چرخه عمر: created → redirected → verified | failed | cancelled | expired | uncertain
  قوانین:
   • فقط «تأیید سروری» (adapter.verifyPayment) سفارش را «پرداخت‌شده» یا کیف پول را شارژ می‌کند؛ پارامترهای callback/مرورگر دلیل پرداخت نیستند.
   • finalize داخل «یک» تراکنش و idempotent است؛ callback تکراری/هم‌زمان اثر دوباره ندارد (کارمزد دوباره اعمال نمی‌شود).
   • مبلغ تأیید با مبلغ ذخیره‌شده در رکورد پرداخت (نه کلاینت) انجام می‌شود؛ تبدیل ریال فقط داخل آداپتور.
   • ناموفق/لغو/منقضی: رزرو کیف پول آزاد، سفارش لغو + موجودی انبار و کد تخفیف برگردانده می‌شود، هیچ کارمزدی دریافت‌شده ثبت نمی‌شود.
*/
const crypto = require('crypto');
const db = require('../db');
const cfg = require('../config');
const gw = require('./gateways');
const walletSvc = require('./wallet');
const coupons = require('./coupons');
const notify = require('./notify');
const audit = require('./audit');
const { restock } = require('../orderlogic');
const { HttpError } = require('../errors');
const { rid, nowIso } = require('../util');

const TERMINAL = ['verified', 'failed', 'cancelled', 'expired'];
const COLLECTIONS = ['payments', 'orders', 'products', 'wallets', 'wallet_ledger', 'notifications', 'coupons', 'coupon_usages', 'users', 'audit_log'];

const newRef = () => 'PAY-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
function callbackUrl(ref) { return `${(cfg.PUBLIC_URL || '').replace(/\/+$/, '')}/api/payments/callback/${ref}`; }
const pushError = (p, code, message) => { p.errors = [...(p.errors || []), { at: nowIso(), code: String(code).slice(0, 40), message: String(message).slice(0, 160) }].slice(-10); };

// رکورد پرداخت (داخل تراکنش ساخت سفارش/شارژ). amounts همگی تومان.
function buildRecord({ purpose, userId, orderId = null, gateway, amounts, requestId = '' }) {
  const t = nowIso();
  return {
    id: rid('py'), ref: newRef(), purpose, userId, orderId, gatewayId: gateway.id, provider: gateway.provider, mode: 'production',
    gatewaySnapshot: { id: gateway.id, provider: gateway.provider, displayName: gateway.displayName, feeBps: amounts.feeBps },
    amounts, status: 'created', authority: undefined, refId: '', cardPan: '', errors: [], createdAt: t, updatedAt: t,
    expiresAt: new Date(Date.now() + cfg.PAYMENT_EXPIRY_MINUTES * 60e3).toISOString(), ...(requestId ? { requestId } : {}),
  };
}

// بعد از commit: درخواست پرداخت را به درگاه می‌دهد. خطا ⇒ پرداخت ناموفق (سفارش لغو/رزرو آزاد).
async function startRedirect(paymentId) {
  const p = db.peek('payments').find((x) => x.id === paymentId);
  if (!p || p.status !== 'created') return p ? { redirectUrl: p.redirectUrl || null, payment: p } : null;
  let rt; let user;
  try {
    rt = gw.runtime(p.gatewayId);
    const cb = callbackUrl(p.ref);
    if (!/^https?:\/\/.+/.test(cb)) throw new rt.adapter.GatewayError('GW_CONFIG', 'آدرس عمومی سایت (PUBLIC_URL) تنظیم نشده است.', '');
    const u = db.peek('users').find((x) => x.id === p.userId);
    const ord = p.orderId ? db.peek('orders').find((x) => x.id === p.orderId) : null;
    user = { mobile: (u && (u.phone || u.contactPhone)) || (ord && ord.shippingAddress && ord.shippingAddress.phone) || '', email: u && u.email };
    const r = await rt.adapter.createPayment({ credentials: rt.credentials, mode: 'production', amountToman: p.amounts.externalTotal, callbackUrl: cb, description: p.purpose === 'topup' ? 'شارژ کیف پول' : 'پرداخت سفارش ' + p.orderId, user });
    await db.transaction(['payments'], (d) => { const x = d.payments.find((y) => y.id === p.id); x.authority = r.authority; x.redirectUrl = r.redirectUrl; x.status = 'redirected'; x.updatedAt = nowIso(); });
    return { redirectUrl: r.redirectUrl };
  } catch (e) {
    console.error('[payments] createPayment failed:', e.code || 'ERR'); // پیام درگاه/اعتبارنامه لاگ نمی‌شود
    await finalizeFailure(p.id, 'failed', e.code || 'CREATE_FAILED', 'ایجاد درخواست پرداخت ناموفق بود.');
    throw new HttpError(502, 'GATEWAY_ERROR', 'اتصال به درگاه پرداخت برقرار نشد. دوباره تلاش کنید یا درگاه دیگری را انتخاب کنید.');
  }
}

// ---- پایان موفق ----
function applySuccess(d, p, result) {
  p.status = 'verified'; p.refId = result.refId || ''; p.cardPan = result.cardPan ? String(result.cardPan).replace(/\D/g, '').slice(-4).padStart(4, '•') : ''; p.verifiedAt = nowIso(); p.updatedAt = p.verifiedAt;
  if (p.purpose === 'topup') {
    walletSvc.credit(d, { userId: p.userId, type: 'topup', amount: p.amounts.externalBase, idempotencyKey: 'topup:' + p.id, relatedType: 'payment', relatedId: p.id });
    notify.add(d, { userId: p.userId, type: 'wallet_topup', title: 'کیف پول شما شارژ شد', body: 'شارژ کیف پول با موفقیت انجام شد.', link: '/wallet.html', dedupeKey: 'pay:' + p.id });
    return 'topup_ok';
  }
  const o = d.orders.find((x) => x.id === p.orderId);
  if (!o) throw new Error('payments: سفارش پیدا نشد');
  if (o.paymentSnapshot && o.paymentSnapshot.externalTotal !== p.amounts.externalTotal) throw new Error('payments: مبلغ سفارش و پرداخت نمی‌خواند'); // دفاع در برابر ناسازگاری داده
  const entries = [];
  if (p.amounts.walletPortion > 0) { const { entry } = walletSvc.checkoutSettle(d, { userId: p.userId, amount: p.amounts.walletPortion, paymentId: p.id, orderId: o.id }); entries.push({ id: rid('pay'), method: 'wallet', amount: p.amounts.walletPortion, ref: entry.ref, at: nowIso() }); }
  entries.push({ id: rid('pay'), method: 'gateway', provider: p.provider, gatewayId: p.gatewayId, gatewayName: p.gatewaySnapshot.displayName, amount: p.amounts.externalTotal, baseAmount: p.amounts.externalBase, feeAmount: p.amounts.feeAmount, feeBps: p.amounts.feeBps, ref: p.refId, paymentRef: p.ref, at: nowIso() });
  o.payments = [...(o.payments || []), ...entries]; o.paidAmount = o.payments.reduce((s, x) => s + x.amount, 0); o.paymentStatus = 'paid'; o.updatedAt = nowIso();
  notify.add(d, { userId: p.userId, type: 'payment_success', title: 'پرداخت سفارش شما تأیید شد', body: 'سفارش ' + o.id + ' پرداخت شد.', link: '/orders.html?id=' + encodeURIComponent(o.id), dedupeKey: 'pay:' + p.id });
  return 'order_paid';
}

// ---- پایان ناموفق (ناموفق/لغو/منقضی) ----
function applyFailure(d, p, status, code, message) {
  p.status = status; p.updatedAt = nowIso(); pushError(p, code, message);
  if (p.purpose === 'topup') { notify.add(d, { userId: p.userId, type: 'payment_failed', title: 'شارژ کیف پول انجام نشد', body: 'پرداخت تأیید نشد. مبلغی از شما کسر نشده است.', link: '/wallet.html', dedupeKey: 'pay:' + p.id }); return 'topup_failed'; }
  const o = d.orders.find((x) => x.id === p.orderId);
  if (o && o.paymentStatus !== 'paid') {
    if (p.amounts.walletPortion > 0) walletSvc.checkoutRelease(d, { userId: p.userId, amount: p.amounts.walletPortion, paymentId: p.id, orderId: o.id });
    if (o.status === 'pending') { restock(d.products, o); o.status = 'cancelled'; o.statusHistory.push({ status: 'cancelled', at: nowIso(), by: 'system', reason: 'payment_' + status }); }
    o.paymentStatus = 'failed'; o.updatedAt = nowIso(); coupons.release(d, o.id);
    notify.add(d, { userId: p.userId, type: 'payment_failed', title: 'پرداخت سفارش انجام نشد', body: 'سفارش ' + o.id + ' لغو شد. مبلغی از شما کسر نشده است (در صورت کسر، به‌زودی برمی‌گردد).', link: '/orders.html?id=' + encodeURIComponent(o.id), dedupeKey: 'pay:' + p.id });
  }
  return 'order_failed';
}

async function finalizeSuccess(paymentId, result) {
  const r = await db.transaction(COLLECTIONS, (d) => {
    const p = d.payments.find((x) => x.id === paymentId); if (!p) throw new Error('payment not found');
    if (TERMINAL.includes(p.status)) return { state: p.status, replay: true, p };
    if (p.status === 'uncertain' && p.refId) return { state: p.status, replay: true, p };
    return { state: applySuccess(d, p, result), replay: false, p: { ...p } };
  });
  if (!r.replay) emailOutcome(r.p, true);
  return r;
}
async function finalizeFailure(paymentId, status, code, message) {
  const r = await db.transaction(COLLECTIONS, (d) => {
    const p = d.payments.find((x) => x.id === paymentId); if (!p) throw new Error('payment not found');
    if (TERMINAL.includes(p.status)) return { state: p.status, replay: true, p };
    return { state: applyFailure(d, p, status, code, message), replay: false, p: { ...p } };
  });
  if (!r.replay) emailOutcome(r.p, false);
  return r;
}
function emailOutcome(p, success) {
  const subject = success ? (p.purpose === 'topup' ? 'کیف پول شما شارژ شد' : 'پرداخت سفارش شما تأیید شد') : 'پرداخت انجام نشد';
  notify.emailUser(p.userId, subject, [success ? 'برای مشاهده جزئیات وارد حساب کاربری خود شوید.' : 'مبلغی از حساب شما کسر نشده یا در صورت کسر برگردانده می‌شود.']).catch(() => {});
}

// تأیید سروری با درگاه (برای callback، بررسی دستی و جاروکننده)
async function verifyAndFinalize(p) {
  if (TERMINAL.includes(p.status)) return { state: p.status, replay: true };
  if (!p.authority) return { state: p.status, pending: true };
  let rt; try { rt = gw.runtime(p.gatewayId); } catch (e) { await db.transaction(['payments'], (d) => { const x = d.payments.find((y) => y.id === p.id); pushError(x, 'NO_RUNTIME', 'پیکربندی درگاه در دسترس نیست'); }); return { state: p.status, pending: true }; }
  const v = await rt.adapter.verifyPayment({ credentials: rt.credentials, mode: p.mode, authority: p.authority, amountToman: p.amounts.externalTotal });
  if (v.status === 'verified' || v.status === 'already_verified') return finalizeSuccess(p.id, v);
  if (v.status === 'failed') return finalizeFailure(p.id, 'failed', v.code === null || v.code === undefined ? 'VERIFY_FAILED' : 'V' + v.code, 'پرداخت توسط درگاه تأیید نشد.');
  await db.transaction(['payments'], (d) => { const x = d.payments.find((y) => y.id === p.id); pushError(x, v.code || 'TRANSIENT', 'خطای موقت در استعلام پرداخت'); });
  return { state: p.status, pending: true, transient: true };
}

// callback مرورگر: فقط ref + authority به‌عنوان «شناسه» استفاده می‌شوند؛ صحت پرداخت با verify سروری تعیین می‌شود
async function handleCallback(ref, authority) {
  const p = db.peek('payments').find((x) => x.ref === ref);
  if (!p) return { outcome: 'invalid' };
  if (typeof authority !== 'string' || !p.authority || authority !== p.authority) {
    await db.transaction(['payments'], (d) => { const x = d.payments.find((y) => y.id === p.id); pushError(x, 'CALLBACK_MISMATCH', 'callback با authority ناسازگار'); }).catch(() => {});
    return { outcome: 'invalid' };
  }
  const r = await verifyAndFinalize(p);
  const fresh = db.peek('payments').find((x) => x.id === p.id);
  return { outcome: fresh.status === 'verified' ? 'success' : TERMINAL.includes(fresh.status) ? 'failed' : 'pending', payment: fresh, replay: !!r.replay };
}

// جاروکننده: پرداخت‌های معلق قدیمی را بررسی می‌کند (کاربر callback را نزده/شبکه قطع بوده)
async function sweep(now = Date.now()) {
  const res = { checked: 0, expired: 0, verified: 0, uncertain: 0 };
  const list = db.peek('payments').filter((p) => (p.status === 'created' || p.status === 'redirected') && Date.parse(p.expiresAt) < now);
  for (const p of list) {
    res.checked++;
    try {
      if (!p.authority) { await finalizeFailure(p.id, 'expired', 'NO_AUTHORITY', 'درخواست به درگاه ثبت نشد'); res.expired++; continue; }
      const r = await verifyAndFinalize(p);
      const st = db.peek('payments').find((x) => x.id === p.id).status;
      if (st === 'verified') res.verified++;
      else if (st === 'failed') res.expired++;
      else if (now - Date.parse(p.createdAt) > 24 * 3600e3) { // بیش از ۲۴ ساعت نامعلوم: رها نکن، رها هم نکن → «نامعلوم» برای بررسی دستی
        await db.transaction(['payments'], (d) => { const x = d.payments.find((y) => y.id === p.id); if (!TERMINAL.includes(x.status)) { x.status = 'uncertain'; x.updatedAt = nowIso(); pushError(x, 'UNCERTAIN', 'نتیجه پرداخت نامعلوم؛ نیاز به بررسی دستی'); } });
        res.uncertain++;
      }
      void r;
    } catch (e) { console.error('[payments] sweep error:', e.code || e.message); }
  }
  return res;
}

module.exports = { buildRecord, startRedirect, verifyAndFinalize, finalizeSuccess, finalizeFailure, handleCallback, sweep, callbackUrl, TERMINAL, COLLECTIONS };
