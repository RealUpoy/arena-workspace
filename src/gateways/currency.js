'use strict';
/*
  ===== تنها نقطه تبدیل تومان ↔ ریال =====
  واحد داخلی سایت «تومان» (عدد صحیح) است. فقط آداپتورهای درگاه برای ارسال مبلغ به ارائه‌دهنده از tomanToRial استفاده می‌کنند.
  1 تومان = 10 ریال. هیچ جای دیگری نباید ×10 یا ÷10 انجام دهد.
*/
const MAX_TOMAN = Math.floor(Number.MAX_SAFE_INTEGER / 10);
function tomanToRial(toman) {
  if (!Number.isSafeInteger(toman) || toman <= 0 || toman > MAX_TOMAN) throw new Error('INVALID_TOMAN_AMOUNT');
  return toman * 10;
}
const rialToToman = (rial) => { if (!Number.isSafeInteger(rial) || rial < 0 || rial % 10 !== 0) throw new Error('INVALID_RIAL_AMOUNT'); return rial / 10; };

// کارمزد درصدی بر پایه «بیس‌پوینت» (۱۰۰ bps = ۱٪؛ پشتیبانی از اعشار تا دو رقم). گرد کردن: نیم به بالا، با ریاضی صحیح (بدون float).
function feeAmount(baseToman, feeBps) {
  if (!Number.isSafeInteger(baseToman) || baseToman < 0 || !Number.isInteger(feeBps) || feeBps < 0) throw new Error('INVALID_FEE_INPUT');
  return Math.floor((baseToman * feeBps + 5000) / 10000);
}
// ورودی کاربر/مدیر «درصد» (مثلاً 2.5) → bps صحیح؛ بیش از دو رقم اعشار یا مقدار منفی/نامعتبر → null
function percentToBps(v) {
  const s = String(v).trim().replace('٫', '.').replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}
module.exports = { tomanToRial, rialToToman, feeAmount, percentToBps };
