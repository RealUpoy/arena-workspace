'use strict';
// callback عمومی درگاه + بررسی وضعیت توسط صاحب پرداخت. اعتماد فقط به verify سروری.
const router = require('express').Router();
const db = require('../db');
const pay = require('../services/payments');
const { requireAuth } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');

const target = (p, outcome) => (p && p.purpose === 'topup' ? `/wallet.html?pay=${outcome}&ref=${encodeURIComponent(p.ref)}` : p && p.orderId ? `/orders.html?id=${encodeURIComponent(p.orderId)}&pay=${outcome}` : `/?pay=${outcome}`);

// GET ‌/api/payments/callback/:ref?Authority=…&Status=… — Status فقط اطلاعاتی است و هرگز دلیل موفقیت نیست
router.get('/callback/:ref', ah(async (req, res) => {
  const ref = String(req.params.ref || '').slice(0, 60);
  const rawAuth = req.query.Authority || req.query.authority;
  const authority = typeof rawAuth === 'string' ? rawAuth.trim().slice(0, 80) : '';
  let r;
  try { r = await pay.handleCallback(ref, authority); } catch (e) { console.error('[payments] callback error:', e.code || e.message); r = { outcome: 'pending', payment: db.peek('payments').find((x) => x.ref === ref) }; }
  res.set('Cache-Control', 'no-store');
  res.redirect(302, r.outcome === 'invalid' ? '/?pay=invalid' : target(r.payment, r.outcome));
}));

const mineOrStaff = (req, ref) => {
  const p = db.peek('payments').find((x) => x.ref === ref);
  const staff = req.user.role === 'owner' || req.user.role === 'admin';
  if (!p || (p.userId !== req.user.id && !staff)) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'پرداخت پیدا نشد.');
  return p;
};
const pub = (p) => ({ ref: p.ref, purpose: p.purpose, status: p.status, orderId: p.orderId, amount: p.amounts.externalTotal, feeAmount: p.amounts.feeAmount, gateway: p.gatewaySnapshot.displayName, createdAt: p.createdAt });

router.get('/:ref', requireAuth, (req, res) => ok(res, { payment: pub(mineOrStaff(req, req.params.ref)) }));
// «بررسی وضعیت پرداخت» (اگر کاربر از درگاه برگشت ولی نتیجه نامعلوم ماند)
router.post('/:ref/recheck', requireAuth, ah(async (req, res) => {
  const p = mineOrStaff(req, req.params.ref);
  await pay.verifyAndFinalize(p);
  ok(res, { payment: pub(db.peek('payments').find((x) => x.id === p.id)) });
}));

module.exports = router;
