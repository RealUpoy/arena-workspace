'use strict';
// مدیریت کاربران و سفارش‌ها (owner/admin با محدودیت‌های نقش)
const router = require('express').Router();
// «آخرین ورود» از زمان ساخت نشست‌های فعال (نه فیلد users) — ورود عادی دیگر users.json را بازنویسی نمی‌کند
const withLogin = (u) => { const o = publicUser(u); let m = 0; for (const x of db.peek('sessions')) if (x.userId === u.id && x.createdAt > m) m = x.createdAt; if (m) o.lastLoginAt = new Date(m).toISOString(); return o; };
const db = require('../db');
const sessions = require('../sessions');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { nowIso, paginate, fa, publicUser, digits } = require('../util');
const { parsePage } = require('../input');
const { ROLES, ORDER_STATUS, PAY_STATUS } = require('../schemas');
const { TRANSITIONS, restock } = require('../orderlogic');
const crypto = require('crypto');
const audit = require('../services/audit');
const mail = require('../services/mail');
const notify = require('../services/notify');
const walletSvc = require('../services/wallet');
const couponSvc = require('../services/coupons');
const { hashPassword } = require('../security');

router.use(requireAuth, requireRole('owner', 'admin'));

/*
  قوانین کاربران:
  - owner: لیست همه کاربران؛ تغییر نقش (customer/admin/owner) و فعال/غیرفعال کردن دیگران.
  - admin: فقط «مشتری‌ها» را می‌بیند و فقط وضعیت فعال/غیرفعال مشتری‌ها را تغییر می‌دهد؛ تغییر نقش ندارد
    (پس admin نمی‌تواند به خودش یا دیگری owner بدهد).
  - هیچ‌کس نقش یا وضعیت خودش را تغییر نمی‌دهد؛ آخرین owner فعال هرگز تنزل/غیرفعال نمی‌شود.
*/
const isOwner = (req) => req.user.role === 'owner';
const activeOwners = (users) => users.filter((u) => u.role === 'owner' && u.active);

router.get('/users', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 20);
  const q = typeof req.query.search === 'string' ? fa(req.query.search).slice(0, 80) : '';
  let list = db.peek('users');
  if (!isOwner(req)) list = list.filter((u) => u.role === 'customer');
  if (ROLES.includes(req.query.role)) list = list.filter((u) => u.role === req.query.role);
  if (req.query.status === 'active') list = list.filter((u) => u.active);
  if (req.query.status === 'inactive') list = list.filter((u) => !u.active);
  if (q) list = list.filter((u) => fa(u.name).includes(q) || u.email.includes(q) || (u.phone && u.phone.includes(digits(q))) || (u.contactPhone && u.contactPhone.includes(digits(q))));
  list = list.map(withLogin).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  ok(res, paginate(list, page, limit));
});

router.get('/users/:id', (req, res) => {
  const u = db.peek('users').find((x) => x.id === req.params.id);
  if (!u || (!isOwner(req) && u.role !== 'customer')) throw new HttpError(404, 'USER_NOT_FOUND', 'کاربر پیدا نشد.');
  const orders = db.peek('orders').filter((o) => o.customerId === u.id);
  const recent = db.peek('audit_log').filter((e) => e.targetId === u.id || e.actorId === u.id).slice(-10).reverse().map((e) => ({ at: e.at, action: e.action }));
  ok(res, {
    user: withLogin(u), orderCount: orders.length, totalOrdered: orders.filter((o) => !['cancelled', 'unavailable'].includes(o.status)).reduce((s, o) => s + o.total, 0),
    activeSessions: db.peek('sessions').filter((x) => x.userId === u.id && x.expiresAt > Date.now()).length,
    recentOrders: orders.slice(-5).reverse().map((o) => ({ id: o.id, status: o.status, total: o.total, createdAt: o.createdAt })),
    recentActivity: recent,
    ...(isOwner(req) ? (() => { const w = db.peek('wallets').find((x) => x.userId === u.id); return { wallet: { balance: w ? w.balance : 0, held: w ? w.held : 0, recent: db.peek('wallet_ledger').filter((e) => e.userId === u.id).slice(-5).reverse().map((e) => ({ ref: e.ref, type: e.type, availableDelta: e.availableDelta, heldDelta: e.heldDelta, createdAt: e.createdAt })) } }; })() : {}),
  });
});

router.patch('/users/:id/role', requireRole('owner'), ah(async (req, res) => {
  const role = req.body && req.body.role;
  if (!ROLES.includes(role)) throw new HttpError(400, 'VALIDATION', 'نقش نامعتبر است.', { role: 'نامعتبر' });
  if (req.params.id === req.user.id) throw new HttpError(403, 'FORBIDDEN', 'تغییر نقش خودتان مجاز نیست.');
  const user = await db.transaction(['users'], (d) => {
    const u = d.users.find((x) => x.id === req.params.id);
    if (!u) throw new HttpError(404, 'USER_NOT_FOUND', 'کاربر پیدا نشد.');
    if (u.role === 'owner' && role !== 'owner' && activeOwners(d.users).filter((x) => x.id !== u.id).length === 0) throw new HttpError(409, 'LAST_OWNER', 'آخرین owner فعال را نمی‌توان تنزل داد.');
    u.role = role; u.updatedAt = nowIso();
    return u;
  }, { backup: ['users'], label: 'before-role-change' });
  await sessions.destroyForUser(user.id); // نشست‌های هدف باطل می‌شود تا نقش جدید فوراً اعمال شود
  ok(res, publicUser(user));
}));

router.patch('/users/:id/status', ah(async (req, res) => {
  if (!req.body || typeof req.body.active !== 'boolean') throw new HttpError(400, 'VALIDATION', 'فیلد active باید true/false باشد.', { active: 'نامعتبر' });
  const active = req.body.active;
  if (req.params.id === req.user.id) throw new HttpError(403, 'FORBIDDEN', 'غیرفعال‌کردن حساب خودتان مجاز نیست.');
  const user = await db.transaction(['users', 'audit_log'], (d) => {
    const u = d.users.find((x) => x.id === req.params.id);
    if (!u || (!isOwner(req) && u.role !== 'customer')) throw new HttpError(404, 'USER_NOT_FOUND', 'کاربر پیدا نشد.');
    audit.add(d, req.user.id, active ? 'admin.reactivate_user' : 'admin.suspend_user', u.id, {});
    if (u.role === 'owner' && !active && activeOwners(d.users).filter((x) => x.id !== u.id).length === 0) throw new HttpError(409, 'LAST_OWNER', 'آخرین owner فعال را نمی‌توان غیرفعال کرد.');
    u.active = active; u.updatedAt = nowIso();
    return u;
  }, { backup: ['users'], label: 'before-status-change' });
  if (!active) await sessions.destroyForUser(user.id);
  ok(res, publicUser(user));
}));

// ---------------- سفارش‌ها ----------------
router.get('/orders', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 20);
  const q = typeof req.query.search === 'string' ? fa(req.query.search).slice(0, 80) : '';
  let list = db.peek('orders');
  if (ORDER_STATUS.includes(req.query.status)) list = list.filter((o) => o.status === req.query.status);
  if (PAY_STATUS.includes(req.query.paymentStatus)) list = list.filter((o) => o.paymentStatus === req.query.paymentStatus);
  if (q) list = list.filter((o) => o.id.toLowerCase().includes(q) || fa(o.customerSnapshot.name).includes(q) || o.customerSnapshot.email.includes(q) || (o.customerSnapshot.phone || '').includes(digits(q)));
  list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  ok(res, paginate(list, page, limit));
});

router.get('/orders/:id', (req, res) => {
  const o = db.peek('orders').find((x) => x.id === req.params.id);
  if (!o) throw new HttpError(404, 'ORDER_NOT_FOUND', 'سفارش پیدا نشد.');
  ok(res, o);
});

// وضعیت «ارسال/تحویل» (fulfillment) جدا از «وضعیت پرداخت» است. وضعیت پرداخت از اینجا قابل تغییر نیست
// (فقط تأیید معتبر درگاه در آینده؛ TODO در src/payments.js).
router.patch('/orders/:id/status', ah(async (req, res) => {
  const status = req.body && req.body.status;
  if (!ORDER_STATUS.includes(status)) throw new HttpError(400, 'VALIDATION', 'وضعیت نامعتبر است.', { status: 'نامعتبر' });
  const order = await db.transaction(['orders', 'products', 'notifications', 'wallets', 'wallet_ledger', 'audit_log', 'coupons', 'coupon_usages'], (d) => {
    const o = d.orders.find((x) => x.id === req.params.id);
    if (!o) throw new HttpError(404, 'ORDER_NOT_FOUND', 'سفارش پیدا نشد.');
    if (!TRANSITIONS[o.status].includes(status)) throw new HttpError(409, 'BAD_TRANSITION', `تغییر از «${o.status}» به «${status}» مجاز نیست.`);
    if ((status === 'cancelled' || status === 'unavailable') && o.paymentStatus === 'pending') throw new HttpError(409, 'PAYMENT_PENDING', 'پرداخت این سفارش هنوز در حال انجام/تأیید است؛ پس از مشخص‌شدن نتیجه (یا «بررسی پرداخت») دوباره تلاش کنید.');
    if (status === 'cancelled' || status === 'unavailable') couponSvc.release(d, o.id);
    if (status === 'cancelled') restock(d.products, o); // «ناموجود» موجودی را برنمی‌گرداند (کالا واقعاً موجود نبوده؛ مالک انبار را اصلاح می‌کند)
    const t = nowIso();
    o.status = status; o.updatedAt = t; o.statusHistory.push({ status, at: t, by: req.user.id });
    let refund = { refunded: false };
    if (status === 'cancelled' || status === 'unavailable') {
      refund = walletSvc.refundOrder(d, o, req.user.id, status === 'unavailable' ? 'کالا ناموجود' : 'لغو سفارش');
      if (refund.refunded) audit.add(d, req.user.id, 'order.refund', o.id, { amount: refund.amount, ledgerRef: refund.ledgerRef });
    }
    const link = '/orders.html?id=' + encodeURIComponent(o.id);
    if (refund.refunded) notify.add(d, { userId: o.customerId, type: 'order_refund', title: status === 'unavailable' ? 'سفارش شما لغو شد (کالا ناموجود)' : 'سفارش شما لغو شد', body: 'کل مبلغ پرداخت‌شده به کیف پول شما بازگردانده شد.', link, dedupeKey: 'or:' + o.id });
    else notify.add(d, { userId: o.customerId, type: 'order_status', title: status === 'unavailable' ? 'سفارش شما لغو شد (کالا ناموجود)' : 'وضعیت سفارش شما تغییر کرد', body: 'سفارش ' + o.id + ' به‌روزرسانی شد.', link, dedupeKey: 'os:' + o.id + ':' + status + ':' + t });
    return o;
  }, status === 'cancelled' || status === 'unavailable' ? { backup: ['orders', 'products', 'wallets', 'wallet_ledger'], label: 'before-cancel-order' } : {});
  notify.emailUser(order.customerId, 'وضعیت سفارش شما تغییر کرد', ['سفارش ' + order.id + ' به‌روزرسانی شد. برای مشاهده وارد حساب کاربری خود شوید.']).catch(() => {});
  ok(res, order);
}));

// ---- امنیت حساب (هر اقدام در audit_log ثبت می‌شود؛ هیچ رمز/OTP/هشی نمایش داده نمی‌شود) ----
const target = (req) => {
  const u = db.peek('users').find((x) => x.id === req.params.id);
  if (!u || (!isOwner(req) && u.role !== 'customer')) throw new HttpError(404, 'USER_NOT_FOUND', 'کاربر پیدا نشد.');
  return u;
};

router.post('/users/:id/revoke-sessions', ah(async (req, res) => {
  const u = target(req);
  await sessions.destroyForUser(u.id);
  await audit.log(req.user.id, 'admin.revoke_sessions', u.id, {});
  notify.push(u.id, { ...notify.SECURITY, title: 'نشست‌های حساب شما توسط مدیر بسته شد', body: 'برای ادامه دوباره وارد شوید.' });
  ok(res, { revoked: true });
}));

// بازیابی حساب: نشست‌ها باطل می‌شوند و به کاربر (اگر ایمیل دارد) اطلاع داده می‌شود که با کد تأیید (OTP) وارد شود. بدون دور زدن OTP.
router.post('/users/:id/recover', requireRole('owner'), ah(async (req, res) => {
  const u = target(req);
  await sessions.destroyForUser(u.id);
  let notified = false;
  if (u.email && u.emailVerified) {
    try { await mail.sendMail({ to: u.email, subject: 'بازیابی حساب کاربری', title: 'بازیابی حساب', lines: ['برای امنیت حساب شما، تمام نشست‌های فعال بسته شد.', 'برای ورود دوباره، از صفحه ورود کد تأیید (پیامک/ایمیل) دریافت کنید.'] }); notified = true; } catch { notified = false; }
  }
  await audit.log(req.user.id, 'admin.recover_account', u.id, { notified });
  notify.push(u.id, { ...notify.SECURITY, title: 'بازیابی حساب توسط مدیر انجام شد', body: 'نشست‌ها بسته شد؛ با کد تأیید دوباره وارد شوید.' });
  ok(res, { sessionsRevoked: true, notified });
}));

// رمز موقت: فقط حساب‌های قدیمی دارای رمز؛ رمز فقط ایمیل می‌شود و هرگز در پاسخ/پنل نمایش داده نمی‌شود؛ تغییر رمز در ورود بعدی اجباری است.
router.post('/users/:id/temp-password', requireRole('owner'), ah(async (req, res) => {
  const u = target(req);
  if (!u.passwordHash) throw new HttpError(409, 'NO_PASSWORD_ACCOUNT', 'این حساب رمز ندارد؛ از «بازیابی حساب» (OTP) استفاده کنید.');
  if (!u.email || !u.emailVerified) throw new HttpError(409, 'NO_VERIFIED_EMAIL', 'برای ارسال رمز موقت، حساب باید ایمیل تأییدشده داشته باشد.');
  const pick = (chars, n) => Array.from({ length: n }, () => chars[crypto.randomInt(chars.length)]).join('');
  const temp = pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 4) + pick('abcdefghjkmnpqrstuvwxyz', 4) + pick('23456789', 4);
  const hash = await hashPassword(temp);
  try { await mail.sendMail({ to: u.email, subject: 'رمز موقت حساب کاربری', title: 'رمز موقت', lines: ['رمز موقت شما:', 'پس از ورود باید رمز جدید انتخاب کنید.'], highlight: temp }); }
  catch { throw new HttpError(502, 'MAIL_FAILED', 'ارسال ایمیل ناموفق بود؛ رمز تغییر نکرد.'); }
  await db.transaction(['users', 'audit_log'], (d) => { const x = d.users.find((y) => y.id === u.id); x.passwordHash = hash; x.mustChangePassword = true; x.updatedAt = nowIso(); audit.add(d, req.user.id, 'admin.temp_password', u.id, {}); });
  await sessions.destroyForUser(u.id);
  notify.push(u.id, { ...notify.SECURITY, title: 'رمز موقت برای شما ارسال شد', body: 'پس از ورود باید رمز جدید انتخاب کنید.' });
  ok(res, { sent: true });
}));

router.get('/audit', requireRole('owner'), (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 30);
  ok(res, paginate(db.peek('audit_log').slice().reverse(), page, limit));
});

module.exports = router;
