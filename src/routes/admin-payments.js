'use strict';
// فهرست پرداخت‌ها و بررسی دستی (owner/admin). هیچ اعتبارنامه/داده کارت کامل نمایش داده نمی‌شود.
const router = require('express').Router();
const db = require('../db');
const pay = require('../services/payments');
const audit = require('../services/audit');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { paginate } = require('../util');
const { parsePage } = require('../input');

router.use(requireAuth, requireRole('owner'));
const view = (p) => ({ ref: p.ref, purpose: p.purpose, orderId: p.orderId, userId: p.userId, gateway: p.gatewaySnapshot.displayName, provider: p.provider, mode: p.mode, status: p.status, orderTotal: p.amounts.orderTotal || 0, walletPortion: p.amounts.walletPortion || 0, externalBase: p.amounts.externalBase, feePercent: p.amounts.feeBps / 100, feeAmount: p.amounts.feeAmount, externalTotal: p.amounts.externalTotal, refId: p.refId, cardPan: p.cardPan, errors: (p.errors || []).slice(-3), createdAt: p.createdAt, verifiedAt: p.verifiedAt || null });
router.get('/', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 20);
  let list = db.peek('payments').slice().reverse();
  if (typeof req.query.status === 'string' && req.query.status) list = list.filter((p) => p.status === req.query.status);
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map(view) });
});
// رکوردهای بازگشت وجه سفارش‌ها (کیف پول)
router.get('/refunds/list', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 20);
  const list = db.peek('orders').filter((o) => o.refund && o.refund.status === 'completed').slice().sort((a, b) => b.refund.at.localeCompare(a.refund.at));
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map((o) => ({ orderId: o.id, userId: o.customerId, amount: o.refund.amount, refundRef: o.refund.ref, ledgerRef: o.refund.ledgerRef, destination: o.refund.destination, at: o.refund.at, by: o.refund.by, orderStatus: o.status, paidAmount: o.paidAmount })) });
});
router.post('/:ref/recheck', ah(async (req, res) => {
  const p = db.peek('payments').find((x) => x.ref === req.params.ref); if (!p) throw new HttpError(404, 'NOT_FOUND', 'پرداخت پیدا نشد.');
  await pay.verifyAndFinalize(p); await audit.log(req.user.id, 'payment.recheck', p.ref, {});
  ok(res, { payment: view(db.peek('payments').find((x) => x.id === p.id)) });
}));
module.exports = router;
