'use strict';
// پیش‌نمایش محاسبه سفارش (همان منطق ثبت سفارش) + فهرست عمومی درگاه‌های فعال
const router = require('express').Router();
const db = require('../db');
const checkout = require('../services/checkout');
const gw = require('../services/gateways');
const { requireAuth } = require('../middleware');
const { ok } = require('../http');
const { parseItems } = require('../input');
const { HttpError } = require('../errors');

router.get('/gateways', (req, res) => ok(res, { items: gw.publicList() }));

// فقط ورودی‌ها (سبد، ارسال، کد تخفیف، درگاه، استفاده از کیف پول) پذیرفته می‌شود؛ همه مبلغ‌ها را سرور برمی‌گرداند
router.post('/quote', requireAuth, (req, res) => {
  const b = req.body || {};
  const items = parseItems(b.items);
  if (b.paymentMethod !== undefined && !['wallet', 'gateway', 'dev_simulated'].includes(b.paymentMethod)) throw new HttpError(400, 'VALIDATION', 'روش پرداخت نامعتبر است.');
  const q = checkout.quote(checkout.dataFromDb(db), req.user, { items, shippingMethod: typeof b.shippingMethod === 'string' ? b.shippingMethod : '', paymentMethod: b.paymentMethod, ...checkout.parsePayInput(b) });
  ok(res, {
    ok: q.ok, issues: q.issues.map((i) => ({ ...i, text: checkout.issueText(i) })),
    lines: q.lines.map((l) => ({ productId: l.productId, name: l.name, quantity: l.quantity, unitFinal: l.unitFinal, lineTotal: l.lineTotal, commissionAmount: l.commissionAmount })),
    subtotal: q.subtotal, productDiscount: q.productDiscount, coupon: q.coupon ? { code: q.coupon.code, percent: q.coupon.percentBps / 100, amount: q.coupon.amount } : null, couponDiscount: q.couponDiscount,
    commissionTotal: q.commissionTotal, shipping: q.shipping, freeShipping: q.freeShipping, orderTotal: q.orderTotal,
    payment: q.payment ? { method: q.payment.method, walletBalance: q.payment.walletBalance, walletUsed: q.payment.walletUsed, externalBase: q.payment.externalBase, gateway: q.payment.gateway ? { id: q.payment.gateway.id, displayName: q.payment.gateway.displayName } : null, feePercent: q.payment.feeBps / 100, feeAmount: q.payment.feeAmount, externalTotal: q.payment.externalTotal, payable: q.payment.payable } : null,
  });
});
module.exports = router;
