'use strict';
// کد تخفیف درصدی: اعتبارسنجی سمت سرور، رزرو مصرف داخل تراکنش سفارش (ضد race)، آزادسازی هنگام ناموفق/لغو.
const db = require('../db');
const audit = require('./audit');
const { percentToBps } = require('../gateways/currency');
const { HttpError } = require('../errors');
const { rid, nowIso, fa } = require('../util');

const CODE = /^[A-Z0-9_-]{3,32}$/;
const MAX_PERCENT_BPS = 9000; // حداکثر ۹۰٪ تا سفارش رایگان/صفر ممکن نشود
const normCode = (c) => fa(String(c || '')).trim().toUpperCase();
const MSG = { not_found: 'کد تخفیف معتبر نیست.', inactive: 'این کد تخفیف فعال نیست.', expired: 'مهلت استفاده از این کد تخفیف تمام شده است.', exhausted: 'سقف استفاده از این کد تخفیف تکمیل شده است.', min_order: 'مبلغ سفارش برای استفاده از این کد کافی نیست.' };

// خالص: coupons را از بیرون می‌گیرد (peek یا draft). goodsNet = مبلغ کالاها پس از تخفیف محصول (بدون ارسال/کمیسیون)
function validate(coupons, rawCode, goodsNet, now = Date.now()) {
  const code = normCode(rawCode);
  const c = coupons.find((x) => x.code === code && !x.archived);
  if (!c) return { error: 'not_found' };
  if (!c.active) return { error: 'inactive' };
  if (c.expiresAt && Date.parse(c.expiresAt) < now) return { error: 'expired' };
  if (c.maxUses !== null && c.maxUses !== undefined && c.usedCount >= c.maxUses) return { error: 'exhausted' };
  if (goodsNet < (c.minOrder || 0)) return { error: 'min_order', minOrder: c.minOrder };
  return { coupon: c };
}
const message = (err) => MSG[err] || MSG.not_found;

function reserve(d, coupon, order, amount) {
  const c = d.coupons.find((x) => x.id === coupon.id);
  if (c.maxUses !== null && c.maxUses !== undefined && c.usedCount >= c.maxUses) throw new HttpError(409, 'COUPON_INVALID', MSG.exhausted);
  c.usedCount += 1; c.updatedAt = nowIso();
  d.coupon_usages.push({ id: rid('cu'), couponId: c.id, code: c.code, userId: order.customerId, orderId: order.id, amount, status: 'applied', at: nowIso() });
}
function release(d, orderId) {
  const u = d.coupon_usages.find((x) => x.orderId === orderId && x.status === 'applied'); if (!u) return false;
  u.status = 'released'; u.releasedAt = nowIso();
  const c = d.coupons.find((x) => x.id === u.couponId); if (c && c.usedCount > 0) c.usedCount -= 1;
  return true;
}

function parse(b, partial) {
  const bad = (f, m) => new HttpError(400, 'VALIDATION', m, { [f]: m });
  const o = {};
  if (!partial || b.code !== undefined) { const code = normCode(b.code); if (!CODE.test(code)) throw bad('code', 'کد باید ۳ تا ۳۲ حرف انگلیسی/عدد/خط تیره باشد.'); o.code = code; }
  if (!partial || b.percent !== undefined) { const bps = percentToBps(b.percent); if (bps === null || bps <= 0 || bps > MAX_PERCENT_BPS) throw bad('percent', 'درصد تخفیف باید بین ۰٫۰۱ و ۹۰ باشد.'); o.percentBps = bps; }
  if (!partial || b.expiresAt !== undefined) { if (b.expiresAt === null || b.expiresAt === '' || b.expiresAt === undefined) o.expiresAt = null; else { const t = Date.parse(b.expiresAt); if (!Number.isFinite(t)) throw bad('expiresAt', 'تاریخ انقضا نامعتبر است.'); o.expiresAt = new Date(t).toISOString(); } }
  if (!partial || b.maxUses !== undefined) { if (b.maxUses === null || b.maxUses === '' || b.maxUses === undefined) o.maxUses = null; else { const n = Number(b.maxUses); if (!Number.isInteger(n) || n < 1 || n > 10_000_000) throw bad('maxUses', 'سقف استفاده باید عدد صحیح مثبت باشد.'); o.maxUses = n; } }
  if (!partial || b.minOrder !== undefined) { const n = Number(b.minOrder === undefined || b.minOrder === '' ? 0 : b.minOrder); if (!Number.isSafeInteger(n) || n < 0) throw bad('minOrder', 'حداقل مبلغ سفارش نامعتبر است.'); o.minOrder = n; }
  if (!partial || b.active !== undefined) { if (typeof b.active !== 'boolean') throw bad('active', 'وضعیت نامعتبر است.'); o.active = b.active; }
  return o;
}
const view = (c) => ({ id: c.id, code: c.code, percent: c.percentBps / 100, expiresAt: c.expiresAt || null, maxUses: c.maxUses ?? null, usedCount: c.usedCount, minOrder: c.minOrder || 0, active: c.active, archived: !!c.archived, createdAt: c.createdAt, updatedAt: c.updatedAt });

async function create(b, actorId) {
  const o = parse(b, false);
  return db.transaction(['coupons', 'audit_log'], (d) => {
    if (d.coupons.some((c) => c.code === o.code)) throw new HttpError(409, 'DUPLICATE', 'این کد قبلاً ثبت شده است.', { code: 'تکراری' });
    const t = nowIso(); const c = { id: rid('cp'), ...o, usedCount: 0, archived: false, createdAt: t, updatedAt: t };
    d.coupons.push(c); audit.add(d, actorId, 'coupon.create', c.id, { code: c.code, percent: c.percentBps / 100 }); return view(c);
  });
}
async function update(id, b, actorId) {
  const o = parse(b || {}, true);
  return db.transaction(['coupons', 'audit_log'], (d) => {
    const c = d.coupons.find((x) => x.id === id && !x.archived); if (!c) throw new HttpError(404, 'NOT_FOUND', 'کد تخفیف پیدا نشد.');
    if (o.code && o.code !== c.code && d.coupons.some((x) => x.code === o.code)) throw new HttpError(409, 'DUPLICATE', 'این کد قبلاً ثبت شده است.', { code: 'تکراری' });
    if (o.maxUses !== undefined && o.maxUses !== null && o.maxUses < c.usedCount) throw new HttpError(400, 'VALIDATION', 'سقف استفاده کمتر از دفعات استفاده‌شده است.', { maxUses: 'کمتر از مصرف فعلی' });
    Object.assign(c, o); c.updatedAt = nowIso(); audit.add(d, actorId, 'coupon.update', c.id, { changed: Object.keys(o).join(',') }); return view(c);
  });
}
// حذف = آرشیو (تاریخچه استفاده و سفارش‌های قدیمی دست‌نخورده می‌مانند)
async function archive(id, actorId) {
  return db.transaction(['coupons', 'audit_log'], (d) => {
    const c = d.coupons.find((x) => x.id === id && !x.archived); if (!c) throw new HttpError(404, 'NOT_FOUND', 'کد تخفیف پیدا نشد.');
    c.archived = true; c.active = false; c.updatedAt = nowIso(); audit.add(d, actorId, 'coupon.archive', c.id, { code: c.code }); return { archived: true };
  });
}
module.exports = { validate, message, reserve, release, create, update, archive, view, normCode, MAX_PERCENT_BPS };
