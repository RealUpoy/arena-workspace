'use strict';
// مدیریت کدهای تخفیف (owner). حذف = آرشیو؛ تاریخچه استفاده حفظ می‌شود.
const router = require('express').Router();
const db = require('../db');
const coupons = require('../services/coupons');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { paginate } = require('../util');
const { parsePage } = require('../input');

router.use(requireAuth, requireRole('owner'));
router.get('/', (req, res) => ok(res, { items: db.peek('coupons').filter((c) => !c.archived).slice().reverse().map(coupons.view) }));
router.post('/', ah(async (req, res) => ok(res, { coupon: await coupons.create(req.body, req.user.id) }, 201)));
router.patch('/:id', ah(async (req, res) => ok(res, { coupon: await coupons.update(req.params.id, req.body, req.user.id) })));
router.delete('/:id', ah(async (req, res) => ok(res, await coupons.archive(req.params.id, req.user.id))));
router.get('/:id/usages', (req, res) => {
  const c = db.peek('coupons').find((x) => x.id === req.params.id); if (!c) throw new HttpError(404, 'NOT_FOUND', 'کد تخفیف پیدا نشد.');
  const { page, limit } = parsePage(req.query, 100, 20);
  const list = db.peek('coupon_usages').filter((u) => u.couponId === c.id).slice().reverse();
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map((u) => ({ orderId: u.orderId, amount: u.amount, status: u.status, at: u.at, releasedAt: u.releasedAt || null })) });
});
module.exports = router;
