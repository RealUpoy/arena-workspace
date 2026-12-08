'use strict';
// مدیریت درگاه‌های پرداخت — فقط owner (طبق RBAC موجود). هیچ مقدار محرمانه‌ای برنمی‌گردد.
const router = require('express').Router();
const db = require('../db');
const gw = require('../services/gateways');
const registry = require('../gateways/registry');
const audit = require('../services/audit');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');

router.use(requireAuth, requireRole('owner'));
const find = (id) => { const g = db.peek('gateways').find((x) => x.id === id && !x.archived); if (!g) throw new HttpError(404, 'GATEWAY_NOT_FOUND', 'درگاه پیدا نشد.'); return g; };

router.get('/', (req, res) => {
  const list = db.peek('gateways').filter((g) => !g.archived).sort((a, b) => a.sortOrder - b.sortOrder).map(gw.view);
  ok(res, { items: list, providers: registry.catalog(), encryptionReady: require('../config').GATEWAY_ENCRYPTION_KEY.length >= 32 });
});
router.post('/', ah(async (req, res) => { ok(res, { gateway: await gw.create(req.body, req.user.id) }, 201); }));
router.patch('/:id', ah(async (req, res) => { ok(res, { gateway: await gw.update(req.params.id, req.body, req.user.id) }); }));
router.post('/:id/activate', ah(async (req, res) => { ok(res, { gateway: await gw.setActive(req.params.id, true, req.user.id) }); }));
router.post('/:id/deactivate', ah(async (req, res) => { ok(res, { gateway: await gw.setActive(req.params.id, false, req.user.id) }); }));
router.delete('/:id', ah(async (req, res) => { ok(res, await gw.archive(req.params.id, req.user.id)); }));

// تست اتصال/پیکربندی (در صورت پشتیبانی آداپتور). نتیجه بدون جزئیات محرمانه.
router.post('/:id/test', ah(async (req, res) => {
  const g = find(req.params.id); const rt = gw.runtime(g.id);
  if (gw.missingFields(g).length) throw new HttpError(409, 'GATEWAY_INCOMPLETE', 'ابتدا پیکربندی را کامل کنید.');
  const r = await rt.adapter.testConfig({ credentials: rt.credentials, mode: g.mode });
  await audit.log(req.user.id, 'gateway.test', g.id, { ok: r.ok });
  ok(res, { ok: r.ok, message: r.message });
}));

// خطاهای اخیر پرداخت (تشخیصی؛ بدون اعتبارنامه و بدون داده کارت)
router.get('/:id/diagnostics', (req, res) => {
  const g = find(req.params.id);
  const ps = db.peek('payments').filter((p) => p.gatewayId === g.id).slice(-200);
  const recent = ps.filter((p) => ['failed', 'cancelled', 'expired', 'uncertain'].includes(p.status) || (p.errors && p.errors.length)).slice(-15).reverse()
    .map((p) => ({ ref: p.ref, purpose: p.purpose, status: p.status, amount: p.amounts.externalTotal, errors: (p.errors || []).slice(-3).map((e) => ({ at: e.at, code: e.code, message: e.message })), createdAt: p.createdAt }));
  const count = (s) => ps.filter((p) => p.status === s).length;
  ok(res, { totals: { verified: count('verified'), failed: count('failed'), pending: count('created') + count('redirected'), uncertain: count('uncertain') }, recent });
});

module.exports = router;
