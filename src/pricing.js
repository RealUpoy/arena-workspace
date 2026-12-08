'use strict';
// محاسبه قیمت فقط در سرور انجام می‌شود؛ مبلغ ارسالی از مرورگر هیچ‌وقت پذیرفته نمی‌شود.
// همه مبلغ‌ها عدد صحیح (تومان) هستند.

const unitFinal = (p) => Math.round((p.price * (100 - (p.discountPercent || 0))) / 100);

function publicProduct(p, catMap) {
  const c = catMap && catMap.get(p.categoryId);
  return {
    id: p.id, slug: p.slug, name: p.name, description: p.description || '',
    categoryId: p.categoryId, category: c ? { id: c.id, name: c.name, slug: c.slug } : null,
    price: p.price, discountPercent: p.discountPercent, finalPrice: unitFinal(p),
    stock: p.stock, inStock: p.stock > 0, image: p.image, imageSet: require('./services/images').imageSet(p.image), gallery: p.gallery || [],
    featured: !!p.featured, soldCount: p.soldCount || 0, active: p.active, createdAt: p.createdAt,
  };
}

/*
  rawItems: [{productId, quantity}]
  خروجی: { ok, lines, issues, subtotal, discount, shipping, total, freeShipping }
  اگر موجودی کم باشد، تعداد به موجودی کاهش می‌یابد و issue ثبت می‌شود (ok=false).
*/
function priceCart(rawItems, products, settings, shippingId) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const qtyById = new Map();
  for (const it of rawItems) qtyById.set(it.productId, (qtyById.get(it.productId) || 0) + it.quantity);

  const lines = [];
  const issues = [];
  let subtotal = 0;
  let discount = 0;
  for (const [productId, wanted] of qtyById) {
    const p = byId.get(productId);
    if (!p || !p.active) { issues.push({ productId, code: 'unavailable', ...(p ? { name: p.name } : {}) }); continue; }
    if (p.stock <= 0) { issues.push({ productId, code: 'out_of_stock', name: p.name }); continue; }
    let quantity = wanted;
    if (wanted > p.stock) { quantity = p.stock; issues.push({ productId, code: 'insufficient_stock', available: p.stock, name: p.name }); }
    const uf = unitFinal(p);
    subtotal += p.price * quantity;
    discount += (p.price - uf) * quantity;
    lines.push({
      productId, slug: p.slug, name: p.name, image: p.image, unitPrice: p.price,
      discountPercent: p.discountPercent, unitFinal: uf, quantity, lineTotal: uf * quantity, stock: p.stock,
    });
  }

  const goods = subtotal - discount;
  let shipping = 0;
  let freeShipping = false;
  let shippingMethod = null;
  if (lines.length) {
    shippingMethod = settings.shippingMethods.find((m) => m.id === shippingId && m.enabled) || null;
    if (!shippingMethod) {
      issues.push({ code: 'bad_shipping' });
    } else if (settings.freeShippingThreshold > 0 && goods >= settings.freeShippingThreshold) {
      freeShipping = true;
    } else {
      shipping = shippingMethod.cost;
    }
  }
  return { ok: issues.length === 0 && lines.length > 0, lines, issues, subtotal, discount, shipping, shippingMethod, freeShipping, total: goods + shipping };
}

module.exports = { unitFinal, publicProduct, priceCart };
