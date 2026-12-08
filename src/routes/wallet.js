'use strict';
// کیف پول کاربر: موجودی، تراکنش‌ها، درخواست برداشت. مبلغ‌ها همه «تومان». هیچ مقداری از فرانت‌اند اعتماد نمی‌شود.
const router = require('express').Router();
const db = require('../db');
const cfg = require('../config');
const wallet = require('../services/wallet');
const notify = require('../services/notify');
const audit = require('../services/audit');
const { requireAuth } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { paginate, digits, ftext } = require('../util');
const { parsePage } = require('../input');

router.use(requireAuth);
const pubEntry = (e) => ({ ref: e.ref, type: e.type, typeLabel: wallet.TYPES[e.type], availableDelta: e.availableDelta, heldDelta: e.heldDelta, balanceAfter: e.balanceAfter, status: e.status, relatedType: e.relatedType, relatedId: e.relatedId, createdAt: e.createdAt });
const pubWd = (w) => ({ id: w.id, ref: w.ref, amount: w.amount, method: w.method, destination: wallet.mask(w.destination), holderName: w.holderName, status: w.status, trackingRef: w.status === 'paid' ? w.trackingRef : '', createdAt: w.createdAt, updatedAt: w.updatedAt });

router.get('/', (req, res) => {
  const w = db.peek('wallets').find((x) => x.userId === req.user.id);
  ok(res, { balance: w ? w.balance : 0, held: w ? w.held : 0, currency: 'تومان', minWithdrawal: cfg.WALLET_MIN_WITHDRAWAL, canWithdraw: !!req.user.phoneVerified });
});

router.get('/transactions', (req, res) => {
  const { page, limit } = parsePage(req.query, 50, 15);
  const list = db.peek('wallet_ledger').filter((e) => e.userId === req.user.id).slice().reverse();
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map(pubEntry) });
});

router.get('/withdrawals', (req, res) => {
  const list = db.peek('withdrawals').filter((w) => w.userId === req.user.id).slice().reverse();
  ok(res, { items: list.slice(0, 50).map(pubWd) });
});

router.post('/withdrawals', ah(async (req, res) => {
  if (!req.user.phoneVerified) throw new HttpError(403, 'PHONE_NOT_VERIFIED', 'برای برداشت ابتدا شماره موبایل خود را تأیید کنید.');
  const b = req.body || {};
  const amount = typeof b.amount === 'number' ? b.amount : Number(digits(String(b.amount || '')).replace(/[,\s]/g, ''));
  const dest = wallet.parseDestination(b);
  const holderName = ftext(b.holderName).slice(0, 80);
  if (holderName.length < 3) throw new HttpError(400, 'VALIDATION', 'نام صاحب حساب را وارد کنید.', { holderName: 'الزامی است' });
  const w = await db.transaction(['wallets', 'wallet_ledger', 'withdrawals', 'notifications', 'users'], (d) => {
    const x = wallet.requestWithdrawal(d, { userId: req.user.id, amount, ...dest, holderName, minAmount: cfg.WALLET_MIN_WITHDRAWAL, maxPending: cfg.WALLET_MAX_PENDING_WITHDRAWALS });
    notify.addForStaff(d, { type: 'withdrawal_new', title: 'درخواست برداشت جدید', body: 'یک درخواست برداشت از کیف پول ثبت شد.', link: '/admin.html?tab=wallet', dedupeKey: 'wdn:' + x.id }, req.user.id);
    return x;
  });
  ok(res, { withdrawal: pubWd(w) }, 201);
}));

router.post('/withdrawals/:id/cancel', ah(async (req, res) => {
  const w = await db.transaction(['wallets', 'wallet_ledger', 'withdrawals'], (d) => {
    const x = d.withdrawals.find((y) => y.id === req.params.id && y.userId === req.user.id);
    if (!x) throw new HttpError(404, 'NOT_FOUND', 'درخواست پیدا نشد.');
    return wallet.settleWithdrawal(d, x, 'cancel', { actorId: req.user.id });
  });
  ok(res, { withdrawal: pubWd(w) });
}));

// ---- شارژ کیف پول از درگاه ----
// مشتری مبلغ شارژ (X) را انتخاب می‌کند؛ کارمزد درگاه «روی X» محاسبه و اضافه پرداخت می‌شود (پرداختی = X + کارمزد)؛ کیف پول دقیقاً X شارژ می‌شود.
// موجودی فقط پس از «تأیید سروری» پرداخت افزایش می‌یابد (services/payments.applySuccess).
const gwSvc = require('../services/gateways');
const paySvc = require('../services/payments');
const registry = require('../gateways/registry');
const { feeAmount } = require('../gateways/currency');
const TOPUP_MIN = 10000; const TOPUP_MAX = 100_000_000;
function topupQuote(b) {
  const amount = typeof b.amount === 'number' ? b.amount : NaN;
  if (!Number.isSafeInteger(amount) || amount < TOPUP_MIN || amount > TOPUP_MAX) throw new HttpError(400, 'VALIDATION', `مبلغ شارژ باید عدد صحیح بین ${TOPUP_MIN.toLocaleString('en-US')} و ${TOPUP_MAX.toLocaleString('en-US')} تومان باشد.`, { amount: 'نامعتبر' });
  const g = db.peek('gateways').find((x) => x.id === b.gatewayId);
  if (!g || gwSvc.status(g) !== 'active') throw new HttpError(409, 'GATEWAY_UNAVAILABLE', 'درگاه انتخاب‌شده در دسترس نیست.');
  const feeBps = gwSvc.effectiveFeeBps(g); const fee = feeAmount(amount, feeBps);
  const min = (registry.get(g.provider) || {}).minAmountToman || 1;
  if (amount + fee < min) throw new HttpError(409, 'AMOUNT_TOO_LOW', 'مبلغ کمتر از حداقل درگاه است.');
  return { g, amount, feeBps, fee };
}
router.post('/topup/quote', (req, res) => {
  const q = topupQuote(req.body || {});
  ok(res, { amount: q.amount, gateway: { id: q.g.id, displayName: q.g.displayName }, feePercent: q.feeBps / 100, feeAmount: q.fee, payable: q.amount + q.fee });
});
router.post('/topup', ah(async (req, res) => {
  const q = topupQuote(req.body || {});
  const rec = await db.transaction(['payments', 'gateways'], (d) => {
    const g = d.gateways.find((x) => x.id === q.g.id);
    const p = paySvc.buildRecord({ purpose: 'topup', userId: req.user.id, gateway: g, amounts: { orderTotal: 0, walletPortion: 0, externalBase: q.amount, feeBps: q.feeBps, feeAmount: q.fee, externalTotal: q.amount + q.fee } });
    const open = d.payments.filter((x) => x.userId === req.user.id && x.purpose === 'topup' && (x.status === 'created' || x.status === 'redirected'));
    if (open.length >= 5) throw new HttpError(429, 'TOO_MANY_PAYMENTS', 'چند پرداخت شارژ در حال انجام دارید؛ کمی بعد تلاش کنید.');
    d.payments.push(p); return p;
  });
  const { redirectUrl } = await paySvc.startRedirect(rec.id);
  ok(res, { redirectUrl, ref: rec.ref, amount: q.amount, feeAmount: q.fee, payable: q.amount + q.fee }, 201);
}));

module.exports = router;
