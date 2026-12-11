'use strict';
const router = require('express').Router();
const db = require('../db');
const payments = require('../payments');
const notify = require('../services/notify');
const walletSvc = require('../services/wallet');
const paySvc = require('../services/payments');
const couponSvc = require('../services/coupons');
const checkoutSvc = require('../services/checkout');
const { requireAuth } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { rid, nowIso, paginate } = require('../util');
const { priceCart } = require('../pricing');
const { parseCheckout, parsePage } = require('../input');
const { restock } = require('../orderlogic');

router.use(requireAuth);

const newOrderId = (existing) => {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  let id; do { id = `ORD-${d}-${rid('x').slice(2, 8).toUpperCase()}`; } while (existing.some((o) => o.id === id));
  return id;
};

// ثبت سفارش. همه مبلغ‌ها (کالا، کد تخفیف، کمیسیون، ارسال، سهم کیف پول، کارمزد درگاه) «فقط» در سرور و با services/checkout.quote
// محاسبه می‌شود؛ هیچ مبلغ/درصد/کارمزدی از کلاینت پذیرفته نمی‌شود.
function failFromIssues(issues) {
  const cart = issues.filter((i) => ['unavailable', 'out_of_stock', 'insufficient_stock', 'bad_shipping'].includes(i.code));
  if (cart.length) return new HttpError(409, 'CART_INVALID', 'سبد خرید با قیمت/موجودی فعلی همخوانی ندارد. سبد را بررسی کنید.', cart);
  const i = issues[0];
  const map = { coupon_invalid: [409, 'COUPON_INVALID'], insufficient_wallet: [409, 'INSUFFICIENT_BALANCE'], wallet_amount_invalid: [400, 'VALIDATION'], gateway_unavailable: [409, 'GATEWAY_UNAVAILABLE'], amount_too_low: [409, 'AMOUNT_TOO_LOW'], bad_payment_method: [400, 'VALIDATION'], bad_total: [409, 'CART_INVALID'] };
  const [status, code] = map[i.code] || [409, 'CART_INVALID'];
  return new HttpError(status, code, checkoutSvc.issueText(i) || 'سفارش نامعتبر است.', i.code === 'wallet_amount_invalid' ? { walletAmount: 'نامعتبر' } : undefined);
}

router.post('/', ah(async (req, res) => {
  const input = parseCheckout(req.body);
  const pin = checkoutSvc.parsePayInput(req.body);
  const method = input.paymentMethod;
  if (!['wallet', 'gateway', 'dev_simulated'].includes(method)) throw new HttpError(400, 'VALIDATION', 'روش پرداخت نامعتبر است.', { paymentMethod: 'نامعتبر' });
  if (method === 'dev_simulated') { const m = payments.getMethod('dev_simulated'); if (!m || !m.enabled) throw new HttpError(503, 'PAYMENT_UNAVAILABLE', m ? m.reason : 'روش پرداخت در دسترس نیست.'); }
  const user = db.peek('users').find((u) => u.id === req.user.id);
  // شرط خرید: شماره موبایل تأییدشده یا ایمیل تأییدشده با OTP (نیازی به تأیید هر دو نیست)
  const hasVerifiedPhone = Boolean(user.phone && user.phoneVerified);
  const hasVerifiedEmail = Boolean(user.email && user.emailVerified);
  if (!hasVerifiedPhone && !hasVerifiedEmail) throw new HttpError(403, 'CONTACT_NOT_VERIFIED', 'برای ثبت سفارش باید ایمیل یا شماره موبایل شما تأیید شده باشد.');

  const { order, payment, duplicate } = await db.transaction(['orders', 'products', 'notifications', 'wallets', 'wallet_ledger', 'gateways', 'payments', 'coupons', 'coupon_usages'], (d) => {
    if (input.requestId) { // جلوگیری از ثبت دوباره با دوبار کلیک
      const ex = d.orders.find((o) => o.customerId === req.user.id && o.requestId === input.requestId);
      if (ex) return { order: ex, duplicate: true, payment: d.payments.find((x) => x.orderId === ex.id) };
    }
    const q = checkoutSvc.quote({ products: d.products, settings: db.peek('settings'), coupons: d.coupons, wallets: d.wallets, gateways: d.gateways }, req.user,
      { items: input.items, shippingMethod: input.shippingMethod, paymentMethod: method, ...pin });
    if (!q.ok) throw failFromIssues(q.issues);
    for (const l of q.lines) { // موجودی با ثبت سفارش رزرو می‌شود (با لغو/شکست پرداخت برمی‌گردد)
      const p = d.products.find((x) => x.id === l.productId);
      p.stock -= l.quantity; p.soldCount = (p.soldCount || 0) + l.quantity; p.updatedAt = nowIso();
    }
    const pay = q.payment; const t = nowIso();
    const o = {
      id: newOrderId(d.orders), ...(input.requestId ? { requestId: input.requestId } : {}),
      customerId: req.user.id, customerSnapshot: { name: user.name, email: user.email, phone: user.phone || user.contactPhone || input.address.phone || '' },
      items: q.lines.map((l) => ({ productId: l.productId, name: l.name, slug: l.slug, image: l.image, unitPrice: l.unitPrice, discountPercent: l.discountPercent, unitFinal: l.unitFinal, quantity: l.quantity, lineTotal: l.lineTotal, couponShare: l.couponShare, commissionBps: l.commissionBps, commissionAmount: l.commissionAmount })),
      shippingAddress: input.address,
      shippingMethod: { id: q.shippingMethod.id, name: q.shippingMethod.name, cost: q.shipping },
      subtotal: q.subtotal, discount: q.productDiscount, shippingCost: q.shipping, total: q.orderTotal,
      couponDiscount: q.couponDiscount, coupon: q.coupon ? { id: q.coupon.id, code: q.coupon.code, percentBps: q.coupon.percentBps, amount: q.coupon.amount } : null,
      serviceFee: q.commissionTotal, gatewayFee: pay.feeAmount, payableTotal: q.orderTotal + pay.feeAmount,
      // snapshot تغییرناپذیر پرداخت: تغییر بعدی کارمزد/نام درگاه هرگز فاکتور قدیمی را عوض نمی‌کند
      paymentSnapshot: { method: pay.method, gatewayId: pay.gateway ? pay.gateway.id : null, provider: pay.gateway ? pay.gateway.provider : null, gatewayName: pay.gateway ? pay.gateway.displayName : null, mode: pay.gateway ? pay.gateway.mode : null, feeBps: pay.feeBps, feeAmount: pay.feeAmount, walletPortion: pay.walletUsed, externalBase: pay.externalBase, externalTotal: pay.externalTotal, orderTotal: q.orderTotal, payable: q.orderTotal + pay.feeAmount },
      status: 'pending', paymentStatus: 'unpaid', paymentMethod: pay.method, simulated: pay.method === 'dev_simulated',
      note: input.note || '', statusHistory: [{ status: 'pending', at: t, by: req.user.id }], createdAt: t, updatedAt: t,
    };
    d.orders.push(o);
    if (q.coupon) couponSvc.reserve(d, q.coupon, o, q.coupon.amount);
    let payRec = null;
    if (pay.method === 'wallet') walletSvc.payOrder(d, o, req.user.id); // کسر کیف پول + سفارش + انبار در «همین» تراکنش؛ کارمزد درگاه = صفر
    else if (pay.method === 'gateway') {
      const g = d.gateways.find((x) => x.id === pay.gateway.id);
      payRec = paySvc.buildRecord({ purpose: 'order', userId: req.user.id, orderId: o.id, gateway: g, requestId: input.requestId, amounts: { orderTotal: q.orderTotal, walletPortion: pay.walletUsed, externalBase: pay.externalBase, feeBps: pay.feeBps, feeAmount: pay.feeAmount, externalTotal: pay.externalTotal } });
      d.payments.push(payRec);
      if (pay.walletUsed > 0) walletSvc.checkoutHold(d, { userId: req.user.id, amount: pay.walletUsed, paymentId: payRec.id, orderId: o.id });
      o.paymentStatus = 'pending';
    }
    notify.add(d, { userId: req.user.id, type: 'order_created', title: 'سفارش شما ثبت شد', body: 'سفارش ' + o.id + ' ثبت شد.', link: '/orders.html?id=' + encodeURIComponent(o.id), dedupeKey: 'oc:' + o.id });
    return { order: o, duplicate: false, payment: payRec };
  });

  let redirectUrl = null;
  if (payment && payment.status === 'created' && !duplicate) ({ redirectUrl } = await paySvc.startRedirect(payment.id)); // خطای درگاه ⇒ 502 و سفارش خودکار لغو می‌شود
  else if (payment && payment.redirectUrl && payment.status === 'redirected') redirectUrl = payment.redirectUrl;
  if (!duplicate && !payment) notify.emailUser(req.user.id, 'سفارش شما ثبت شد', ['سفارش ' + order.id + ' با موفقیت ثبت شد. برای پیگیری وارد حساب کاربری خود شوید.']).catch(() => {});
  const fresh = db.peek('orders').find((o) => o.id === order.id) || order;
  ok(res, {
    order: fresh, duplicate,
    payment: {
      status: fresh.paymentStatus, simulated: fresh.simulated, redirectUrl, ref: payment ? payment.ref : null,
      message: fresh.paymentMethod === 'wallet' ? 'سفارش ثبت و مبلغ آن از کیف پول شما پرداخت شد.' : redirectUrl ? 'در حال انتقال به درگاه پرداخت…' : 'سفارش ثبت شد. پرداخت آزمایشی انجام نشده و وضعیت پرداخت «پرداخت‌نشده» است (درگاه واقعی هنوز متصل نیست).',
    },
  }, duplicate ? 200 : 201);
}));

router.get('/mine', (req, res) => {
  const { page, limit } = parsePage(req.query, 50, 10);
  const mine = db.peek('orders').filter((o) => o.customerId === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  ok(res, paginate(mine, page, limit));
});

// فقط صاحب سفارش یا کارمند (owner/admin). برای دیگران ۴۰۴ (تا وجود سفارش مشخص نشود).
router.get('/:id', (req, res) => {
  const o = db.peek('orders').find((x) => x.id === req.params.id);
  const staff = req.user.role === 'owner' || req.user.role === 'admin';
  if (!o || (o.customerId !== req.user.id && !staff)) throw new HttpError(404, 'ORDER_NOT_FOUND', 'سفارش پیدا نشد.');
  const pr = db.peek('payments').find((x) => x.orderId === o.id && (x.status === 'created' || x.status === 'redirected'));
  ok(res, pr && o.customerId === req.user.id ? { ...o, paymentRef: pr.ref } : o);
});

router.post('/:id/cancel', ah(async (req, res) => {
  const order = await db.transaction(['orders', 'products', 'coupons', 'coupon_usages'], (d) => {
    const o = d.orders.find((x) => x.id === req.params.id && x.customerId === req.user.id);
    if (!o) throw new HttpError(404, 'ORDER_NOT_FOUND', 'سفارش پیدا نشد.');
    if (o.status !== 'pending' || o.paymentStatus !== 'unpaid') throw new HttpError(409, 'NOT_CANCELLABLE', 'این سفارش دیگر قابل لغو نیست. با پشتیبانی تماس بگیرید.');
    restock(d.products, o); couponSvc.release(d, o.id);
    const t = nowIso();
    o.status = 'cancelled'; o.updatedAt = t; o.statusHistory.push({ status: 'cancelled', at: t, by: req.user.id });
    return o;
  });
  ok(res, order);
}));

module.exports = router;
