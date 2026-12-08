'use strict';
// قوانین تغییر وضعیت سفارش + بازگرداندن موجودی هنگام لغو
const TRANSITIONS = {
  pending: ['processing', 'cancelled', 'unavailable'],
  processing: ['shipped', 'cancelled', 'unavailable'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
  unavailable: [], // کالا موجود نیست: لغو + بازگشت کل مبلغ پرداخت‌شده به کیف پول (موجودی انبار توسط مالک اصلاح می‌شود)
};

function restock(products, order) {
  for (const it of order.items) {
    const p = products.find((x) => x.id === it.productId);
    if (p) { p.stock += it.quantity; p.soldCount = Math.max(0, (p.soldCount || 0) - it.quantity); }
  }
}

module.exports = { TRANSITIONS, restock };
