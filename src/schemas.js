'use strict';
const ROLES = ['customer', 'admin', 'owner'];
const ORDER_STATUS = ['pending', 'processing', 'shipped', 'delivered', 'cancelled', 'unavailable'];
const PAY_STATUS = ['unpaid', 'pending', 'paid', 'failed', 'refunded'];

const isStr = (v) => typeof v === 'string';
const isInt = (v) => Number.isInteger(v);
function need(cond, msg) { if (!cond) throw new Error('داده نامعتبر برای ذخیره: ' + msg); }

function list(name, a, check, uniques = []) {
  need(Array.isArray(a), `${name} باید آرایه باشد`);
  const seen = {};
  a.forEach((r, i) => {
    need(r && typeof r === 'object' && !Array.isArray(r), `${name}[${i}]`);
    check(r);
    for (const k of uniques) {
      if (r[k] === undefined || r[k] === '') continue;
      seen[k] = seen[k] || new Set();
      need(!seen[k].has(r[k]), `${name}: مقدار تکراری برای ${k}`);
      seen[k].add(r[k]);
    }
  });
}

const validators = {
  users: (a) => list('users', a, (u) => {
    need(isStr(u.id) && isStr(u.name) && isStr(u.email) && isStr(u.passwordHash), 'user ' + u.id);
    for (const f of ['emailVerified', 'phoneVerified', 'mustChangePassword']) need(u[f] === undefined || typeof u[f] === 'boolean', f + ' ' + u.id);
    need(u.contactPhone === undefined || isStr(u.contactPhone), 'contactPhone ' + u.id);
    need(ROLES.includes(u.role) && typeof u.active === 'boolean' && isStr(u.createdAt), 'user fields ' + u.id);
  }, ['id', 'email', 'phone']),

  products: (a) => list('products', a, (p) => {
    need(isStr(p.id) && isStr(p.slug) && isStr(p.name) && isStr(p.categoryId) && isStr(p.image), 'product ' + p.id);
    need(isInt(p.price) && p.price >= 0, 'price ' + p.id);
    need(isInt(p.discountPercent) && p.discountPercent >= 0 && p.discountPercent <= 90, 'discount ' + p.id);
    need(isInt(p.stock) && p.stock >= 0, 'stock ' + p.id);
    need(typeof p.active === 'boolean' && isStr(p.createdAt), 'product flags ' + p.id);
    need(Array.isArray(p.gallery), 'gallery ' + p.id);
    need(p.commissionBps === undefined || (isInt(p.commissionBps) && p.commissionBps >= 0 && p.commissionBps <= 5000), 'commission ' + p.id);
  }, ['id', 'slug']),

  categories: (a) => list('categories', a, (c) => {
    need(isStr(c.id) && isStr(c.name) && isStr(c.slug), 'category ' + c.id);
  }, ['id', 'slug']),

  orders: (a) => list('orders', a, (o) => {
    need(isStr(o.id) && isStr(o.customerId) && Array.isArray(o.items) && o.items.length > 0, 'order ' + o.id);
    need(isInt(o.subtotal) && isInt(o.discount) && isInt(o.shippingCost) && isInt(o.total), 'order totals ' + o.id);
    need(ORDER_STATUS.includes(o.status) && PAY_STATUS.includes(o.paymentStatus), 'order status ' + o.id);
    need(o.shippingAddress && isStr(o.createdAt), 'order address ' + o.id);
  }, ['id']),

  sessions: (a) => list('sessions', a, (s) => {
    need(isStr(s.idHash) && isStr(s.userId) && isStr(s.csrf), 'session');
    need(isInt(s.expiresAt) && isInt(s.lastSeen), 'session times');
  }, ['idHash']),

  otp_challenges: (a) => list('otp_challenges', a, (c) => {
    need(isStr(c.id) && ['phone', 'email'].includes(c.channel) && isStr(c.target) && isStr(c.purpose) && isStr(c.codeHmac), 'otp ' + c.id);
    need(isInt(c.createdAt) && isInt(c.expiresAt) && isInt(c.attempts) && isStr(c.ipHash), 'otp times ' + c.id);
  }, ['id']),

  tickets: (a) => list('tickets', a, (t) => {
    need(isStr(t.id) && isStr(t.userId) && isStr(t.subject) && isStr(t.category) && ['open', 'pending', 'answered', 'closed'].includes(t.status), 'ticket ' + t.id);
    need(Array.isArray(t.messages) && t.messages.length >= 1 && t.messages.every((m) => isStr(m.id) && ['user', 'staff'].includes(m.from) && isStr(m.body) && isStr(m.at)), 'ticket messages ' + t.id);
  }, ['id']),

  notifications: (a) => list('notifications', a, (n) => {
    need(isStr(n.id) && isStr(n.userId) && isStr(n.type) && isStr(n.title) && typeof n.read === 'boolean' && isStr(n.createdAt), 'notification ' + n.id);
  }, ['id']),

  wallets: (a) => list('wallets', a, (w) => {
    need(isStr(w.userId) && isInt(w.balance) && isInt(w.held) && w.balance >= 0 && w.held >= 0, 'wallet ' + w.userId);
  }, ['userId']),

  wallet_ledger: (a) => list('wallet_ledger', a, (e) => {
    need(isStr(e.id) && isStr(e.ref) && isStr(e.userId) && isStr(e.type) && isStr(e.createdAt), 'ledger ' + e.id);
    need(isInt(e.availableDelta) && isInt(e.heldDelta) && isInt(e.balanceAfter) && isInt(e.heldAfter), 'ledger amounts ' + e.id);
  }, ['id', 'ref', 'idempotencyKey']),

  withdrawals: (a) => list('withdrawals', a, (w) => {
    need(isStr(w.id) && isStr(w.ref) && isStr(w.userId) && isInt(w.amount) && w.amount > 0, 'withdrawal ' + w.id);
    need(['pending', 'processing', 'paid', 'rejected', 'cancelled'].includes(w.status) && ['card', 'sheba'].includes(w.method) && isStr(w.destination), 'withdrawal status ' + w.id);
  }, ['id', 'ref']),

  gateways: (a) => list('gateways', a, (g) => {
    need(isStr(g.id) && isStr(g.provider) && isStr(g.displayName) && ['sandbox', 'production'].includes(g.mode), 'gateway ' + g.id);
    need(typeof g.active === 'boolean' && typeof g.archived === 'boolean' && isInt(g.feeBps) && g.feeBps >= 0 && g.feeBps <= 10000 && typeof g.feeEnabled === 'boolean', 'gateway fee ' + g.id);
    need(g.secrets && typeof g.secrets === 'object', 'gateway secrets ' + g.id);
  }, ['id']),

  payments: (a) => list('payments', a, (p) => {
    need(isStr(p.id) && isStr(p.ref) && isStr(p.userId) && ['order', 'topup'].includes(p.purpose) && isStr(p.gatewayId) && isStr(p.status), 'payment ' + p.id);
    need(p.amounts && isInt(p.amounts.externalBase) && isInt(p.amounts.feeAmount) && isInt(p.amounts.externalTotal) && isInt(p.amounts.feeBps), 'payment amounts ' + p.id);
  }, ['id', 'ref', 'authority']),

  coupons: (a) => list('coupons', a, (c) => {
    need(isStr(c.id) && isStr(c.code) && isInt(c.percentBps) && c.percentBps > 0 && c.percentBps <= 10000 && isInt(c.usedCount) && isInt(c.minOrder) && typeof c.active === 'boolean', 'coupon ' + c.id);
  }, ['id', 'code']),

  coupon_usages: (a) => list('coupon_usages', a, (u) => {
    need(isStr(u.id) && isStr(u.couponId) && isStr(u.orderId) && isStr(u.userId) && isInt(u.amount), 'coupon usage ' + u.id);
  }, ['id']),

  pages: (a) => list('pages', a, (p) => {
    need(isStr(p.id) && isStr(p.title) && isStr(p.source) && Array.isArray(p.blocks) && isStr(p.updatedAt), 'page ' + p.id);
  }, ['id']),

  audit_log: (a) => list('audit_log', a, (e) => {
    need(isStr(e.id) && isStr(e.action) && isStr(e.at), 'audit ' + e.id);
  }, ['id']),

  settings: (s) => {
    need(s && typeof s === 'object' && !Array.isArray(s), 'settings');
    need(isStr(s.storeName) && isInt(s.freeShippingThreshold) && s.freeShippingThreshold >= 0, 'settings basics');
    need(Array.isArray(s.shippingMethods) && s.shippingMethods.length > 0, 'shippingMethods');
    s.shippingMethods.forEach((m) => need(isStr(m.id) && isStr(m.name) && isInt(m.cost) && m.cost >= 0 && typeof m.enabled === 'boolean', 'shipping method'));
  },
};

const defaultSettings = () => ({
  storeName: 'فروشگاه نمونه',
  currency: 'تومان',
  freeShippingThreshold: 3000000,
  shippingMethods: [
    { id: 'standard', name: 'ارسال عادی (پست)', cost: 60000, etaDays: '۳ تا ۵ روز کاری', enabled: true },
    { id: 'express', name: 'ارسال سریع (پیک)', cost: 150000, etaDays: '۱ تا ۲ روز کاری', enabled: true },
  ],
  termsText: 'با ثبت سفارش، قوانین و مقررات فروشگاه را می‌پذیرم.',
});

const defaults = {
  otp_challenges: () => [], audit_log: () => [], pages: () => [], gateways: () => [], payments: () => [], coupons: () => [], coupon_usages: () => [], wallets: () => [], wallet_ledger: () => [], withdrawals: () => [], tickets: () => [], notifications: () => [],
  users: () => [], products: () => [], categories: () => [], orders: () => [], sessions: () => [],
  settings: defaultSettings,
};

module.exports = { validators, defaults, ROLES, ORDER_STATUS, PAY_STATUS };
