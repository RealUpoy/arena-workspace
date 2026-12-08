'use strict';
// مسیرهای عمومی: محصولات، دسته‌بندی‌ها، تنظیمات عمومی فروشگاه، اعتبارسنجی سبد
const router = require('express').Router();
const db = require('../db');
const payments = require('../payments');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { paginate } = require('../util');
const { publicProduct, priceCart } = require('../pricing');
const { parseProductQuery, parseItems } = require('../input');
const { fa } = require('../util');

const catMap = () => new Map(db.peek('categories').map((c) => [c.id, c]));

router.get('/products', (req, res) => {
  const q = parseProductQuery(req.query);
  const cats = catMap();
  const cat = q.category && db.peek('categories').find((c) => c.id === q.category || c.slug === q.category);
  let list = db.peek('products').filter((p) => p.active).map((p) => publicProduct(p, cats));
  if (q.category) list = list.filter((p) => cat && p.categoryId === cat.id);
  if (q.search) {
    const tokens = q.search.split(/\s+/).filter(Boolean);
    list = list.filter((p) => { const n = fa(p.name + ' ' + (p.category ? p.category.name : '')); return tokens.every((t) => n.includes(t)); });
  }
  if (q.minPrice !== null) list = list.filter((p) => p.finalPrice >= q.minPrice);
  if (q.maxPrice !== null) list = list.filter((p) => p.finalPrice <= q.maxPrice);
  if (q.featured) list = list.filter((p) => p.featured);
  if (q.discounted) list = list.filter((p) => p.discountPercent > 0);
  if (q.inStock) list = list.filter((p) => p.inStock);
  const byNew = (a, b) => b.createdAt.localeCompare(a.createdAt);
  const sorters = {
    newest: byNew,
    popular: (a, b) => b.soldCount - a.soldCount || byNew(a, b),
    price_asc: (a, b) => a.finalPrice - b.finalPrice,
    price_desc: (a, b) => b.finalPrice - a.finalPrice,
    discount: (a, b) => b.discountPercent - a.discountPercent || byNew(a, b),
  };
  list.sort(sorters[q.sort]);
  ok(res, paginate(list, q.page, q.limit));
});

router.get('/products/:key', (req, res) => {
  const cats = catMap();
  const p = db.peek('products').find((x) => x.active && (x.id === req.params.key || x.slug === req.params.key));
  if (!p) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'محصول موردنظر پیدا نشد.');
  const related = db.peek('products')
    .filter((x) => x.active && x.id !== p.id && x.categoryId === p.categoryId)
    .sort((a, b) => (b.soldCount || 0) - (a.soldCount || 0)).slice(0, 4).map((x) => publicProduct(x, cats));
  ok(res, { product: publicProduct(p, cats), related });
});

router.get('/categories', (req, res) => {
  const products = db.peek('products').filter((p) => p.active);
  ok(res, db.peek('categories').map((c) => ({ ...c, productCount: products.filter((p) => p.categoryId === c.id).length })));
});

router.get('/settings/public', (req, res) => {
  const s = db.peek('settings');
  ok(res, {
    storeName: s.storeName, currency: s.currency, freeShippingThreshold: s.freeShippingThreshold, termsText: s.termsText,
    shippingMethods: s.shippingMethods.filter((m) => m.enabled),
    paymentMethods: payments.listMethods(),
  });
});

// اعتبارسنجی سبد: قیمت و موجودی فعلی را از سرور می‌گیرد (کلاینت فقط productId و quantity می‌فرستد)
router.post('/cart/validate', ah(async (req, res) => {
  const items = parseItems(req.body && req.body.items);
  const shippingId = req.body && typeof req.body.shippingMethod === 'string' ? req.body.shippingMethod : (db.peek('settings').shippingMethods.find((m) => m.enabled) || {}).id;
  const r = priceCart(items, db.peek('products'), db.peek('settings'), shippingId);
  ok(res, r);
}));

module.exports = router;
