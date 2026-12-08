'use strict';
const cfg = require('./config');

/*
  ============================================================================
  TODO: PAYMENT GATEWAY INTEGRATION  (نقطه اتصال درگاه پرداخت)
  ============================================================================
  درگاه واقعی هنوز پیاده‌سازی نشده و به‌صورت پیش‌فرض غیرفعال است.

  مراحل لازم هنگام اتصال درگاه:
   1. روی سرور یک درخواست پرداخت بسازید (createPaymentRequest).
   2. از SDK/API رسمی سرویس‌دهنده استفاده کنید.
   3. کلیدها و merchant secret فقط در متغیرهای محیطی (.env) باشند.
   4. کاربر را به صفحه پرداخت سرویس‌دهنده هدایت کنید.
   5. callback را «سمت سرور» تأیید (verify) کنید.
   6. مبلغ تراکنش و شناسه سفارش را با داده‌های سرور تطبیق دهید.
   7. از تأیید تکراری پرداخت جلوگیری کنید (idempotency).
   8. فقط پس از تأیید معتبر، paymentStatus سفارش را به 'paid' تغییر دهید.

  پیام «پرداخت موفق» سمت مرورگر را باور نکنید.
  کلید محرمانه را در HTML/CSS/JS مرورگر یا فایل عمومی نگذارید.
  جزئیات: docs/PAYMENT_GATEWAY.md
  ============================================================================
*/

function listMethods() {
  return [
    { id: 'wallet', name: 'پرداخت با کیف پول', enabled: true, reason: 'مبلغ کل سفارش از موجودی کیف پول شما کسر می‌شود.' },
    {
      id: 'dev_simulated', name: 'پرداخت آزمایشی (فقط توسعه)', enabled: cfg.DEV_SIMULATED_PAYMENT,
      reason: cfg.DEV_SIMULATED_PAYMENT ? 'فقط برای آزمایش؛ سفارش هرگز «پرداخت‌شده» ثبت نمی‌شود.' : 'در حالت production یا با DEV_SIMULATED_PAYMENT=false غیرفعال است.',
    },
  ];
}
const getMethod = (id) => listMethods().find((m) => m.id === id) || null;

// TODO: پس از انتخاب درگاه، این تابع را پیاده‌سازی کنید و سفارش 'online' را به آن وصل کنید.
async function createPaymentRequest(/* order */) {
  throw new Error('NOT_IMPLEMENTED: درگاه پرداخت پیکربندی نشده است.');
}

// TODO: مسیر callback درگاه (مثلاً /api/payments/callback) را اضافه و verify سمت سرور انجام دهید.
module.exports = { listMethods, getMethod, createPaymentRequest };
