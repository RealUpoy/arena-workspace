'use strict';
/*
  ===== محاسبه نهایی سفارش (تنها منبع حقیقت؛ هم برای پیش‌نمایش /quote و هم ثبت سفارش) =====
  واحد: تومان صحیح. ترتیب (و جلوگیری از شمارش دوباره):
   1) قیمت کالا پس از «تخفیف محصول»                       = goodsNet   (تخفیف محصول موجود دست‌نخورده)
   2) کد تخفیف: درصد از goodsNet                            = couponDiscount (گرد: نیم به بالا)
   3) کمیسیون هر محصول: درصد از (خالص خط − سهم کد تخفیف همان خط) = commission (به‌ازای هر خط گرد می‌شود)
   4) ارسال: منطق موجود (آستانه ارسال رایگان روی goodsNet «پیش از» کد تخفیف)
   orderTotal = goodsNet − couponDiscount + commission + shipping
   5) پرداخت: سهم کیف پول (≤ موجودی و ≤ orderTotal) ← بقیه «externalBase» از درگاه
      کارمزد درگاه = round(externalBase × feeBps)  «فقط روی مبلغ درگاه»  ⇒ externalTotal = externalBase + fee
      payable = orderTotal + fee   (پرداخت فقط با کیف پول: کارمزد صفر)
*/
const { priceCart } = require('../pricing');
const coupons = require('./coupons');
const gwSvc = require('./gateways');
const registry = require('../gateways/registry');
const { feeAmount } = require('../gateways/currency');

const isInt = (n) => Number.isSafeInteger(n);

function quote(data, user, input, now = Date.now()) {
  const issues = [];
  const priced = priceCart(input.items || [], data.products, data.settings, input.shippingMethod);
  issues.push(...priced.issues.map((i) => ({ ...i })));
  const out = { ok: false, issues, lines: [], subtotal: priced.subtotal, productDiscount: priced.discount, coupon: null, couponDiscount: 0, commissionTotal: 0, shipping: priced.shipping, freeShipping: priced.freeShipping, shippingMethod: priced.shippingMethod, orderTotal: 0, payment: null };
  if (!priced.lines.length) return out;

  const goodsNet = priced.subtotal - priced.discount;
  let couponDiscount = 0; let couponDoc = null;
  if (input.couponCode) {
    const r = coupons.validate(data.coupons, input.couponCode, goodsNet, now);
    if (r.error) issues.push({ code: 'coupon_invalid', reason: r.error, message: coupons.message(r.error) });
    else { couponDoc = r.coupon; couponDiscount = Math.min(goodsNet, feeAmount(goodsNet, r.coupon.percentBps)); }
  }
  // توزیع سهم کد تخفیف روی خطوط (باقیمانده به آخرین خط) و محاسبه کمیسیون هر خط
  let remaining = couponDiscount; let commissionTotal = 0;
  const lines = priced.lines.map((l, i) => {
    const lineNet = l.unitFinal * l.quantity;
    const share = i === priced.lines.length - 1 ? remaining : Math.min(remaining, goodsNet > 0 ? Math.floor((couponDiscount * lineNet) / goodsNet) : 0);
    remaining -= share;
    const p = data.products.find((x) => x.id === l.productId);
    const commissionBps = (p && p.commissionBps) || 0;
    const commissionAmount = feeAmount(lineNet - share, commissionBps);
    commissionTotal += commissionAmount;
    return { ...l, couponShare: share, commissionBps, commissionAmount };
  });
  const orderTotal = goodsNet - couponDiscount + commissionTotal + priced.shipping;
  Object.assign(out, { lines, coupon: couponDoc ? { id: couponDoc.id, code: couponDoc.code, percentBps: couponDoc.percentBps, amount: couponDiscount } : null, couponDiscount, commissionTotal, orderTotal });
  if (!(orderTotal >= 1)) issues.push({ code: 'bad_total' });

  // ---- پرداخت ----
  const method = input.paymentMethod;
  if (method) {
    const w = data.wallets.find((x) => x.userId === user.id); const balance = w ? w.balance : 0;
    const pay = { method, walletBalance: balance, walletUsed: 0, externalBase: 0, gateway: null, feeBps: 0, feeAmount: 0, externalTotal: 0, payable: orderTotal };
    if (method === 'wallet') {
      pay.walletUsed = orderTotal; if (balance < orderTotal) issues.push({ code: 'insufficient_wallet', balance, needed: orderTotal });
    } else if (method === 'gateway') {
      const maxUse = Math.min(balance, orderTotal);
      let used = 0;
      if (input.walletAmount !== undefined && input.walletAmount !== null) {
        if (!isInt(input.walletAmount) || input.walletAmount < 0 || input.walletAmount > maxUse) issues.push({ code: 'wallet_amount_invalid', max: maxUse });
        else used = input.walletAmount;
      } else if (input.useWallet) used = maxUse;
      pay.walletUsed = used; pay.externalBase = orderTotal - used;
      if (pay.externalBase === 0) { pay.method = 'wallet'; } // کل مبلغ با کیف پول: بدون درگاه و بدون کارمزد
      else {
        const g = data.gateways.find((x) => x.id === input.gatewayId);
        if (!g || gwSvc.status(g) !== 'active') issues.push({ code: 'gateway_unavailable' });
        else {
          pay.gateway = { id: g.id, provider: g.provider, displayName: g.displayName, mode: g.mode };
          pay.feeBps = gwSvc.effectiveFeeBps(g); pay.feeAmount = feeAmount(pay.externalBase, pay.feeBps); pay.externalTotal = pay.externalBase + pay.feeAmount;
          const min = (registry.get(g.provider) || {}).minAmountToman || 1;
          if (pay.externalTotal < min) issues.push({ code: 'amount_too_low', min });
          pay.payable = orderTotal + pay.feeAmount;
        }
      }
    } else if (method !== 'dev_simulated') issues.push({ code: 'bad_payment_method' });
    out.payment = pay;
  }
  out.ok = issues.length === 0;
  return out;
}

const ISSUE_TEXT = {
  coupon_invalid: (i) => i.message, insufficient_wallet: () => 'موجودی کیف پول برای پرداخت کل سفارش کافی نیست.', wallet_amount_invalid: () => 'مبلغ استفاده از کیف پول معتبر نیست.',
  gateway_unavailable: () => 'درگاه انتخاب‌شده در دسترس نیست.', amount_too_low: (i) => `مبلغ قابل پرداخت از درگاه کمتر از حداقل (${i.min.toLocaleString('en-US')} تومان) است.`, bad_payment_method: () => 'روش پرداخت نامعتبر است.', bad_total: () => 'مبلغ سفارش نامعتبر است.',
};
const issueText = (i) => (ISSUE_TEXT[i.code] ? ISSUE_TEXT[i.code](i) : null);

// ورودی پرداخت از بدنه درخواست (مبلغ/درصد/کارمزد از کلاینت هرگز خوانده نمی‌شود)
function parsePayInput(b) {
  b = b || {};
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const wa = b.walletAmount === undefined || b.walletAmount === null || b.walletAmount === '' ? undefined : (typeof b.walletAmount === 'number' ? b.walletAmount : NaN);
  return { couponCode: str(b.couponCode, 40) || '', gatewayId: str(b.gatewayId, 64), useWallet: b.useWallet === true, walletAmount: wa };
}
const dataFromDb = (db) => ({ products: db.peek('products'), settings: db.peek('settings'), coupons: db.peek('coupons'), wallets: db.peek('wallets'), gateways: db.peek('gateways') });

module.exports = { quote, issueText, parsePayInput, dataFromDb };
