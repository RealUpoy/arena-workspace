'use strict';
/*
  آداپتور زرین‌پال (REST v4):
  - درخواست پرداخت: POST /pg/v4/payment/request.json  (مبلغ به ریال، amount * 10 از currency.js)
  - صفحه پرداخت:     {base}/pg/StartPay/{authority}
  - تأیید پرداخت:    POST /pg/v4/payment/verify.json   (code 100 = جدید، 101 = قبلاً تأیید شده)
  - استعلام وضعیت:   POST /pg/v4/payment/inquiry.json  (برای آشتی پرداخت‌های معلق)
  - حالت sandbox از زیردامنه رسمی sandbox.zarinpal.com استفاده می‌کند.
  اسرار هرگز لاگ نمی‌شوند؛ خطاهای موقت (شبکه/5xx/timeout) در verifyPayment به صورت transient_error برمی‌گردند.
*/
const { tomanToRial, rialToToman } = require('./currency');

let cfg = {};
try { cfg = require('../config'); } catch (_) { /* سازگار با تست مستقل */ }

let _fetch = (...a) => global.fetch(...a);
function setFetch(fn) {
  _fetch = typeof fn === 'function' ? fn : ((...a) => global.fetch(...a));
}

class GatewayError extends Error {
  constructor(code, message, detail = '', retryable = false) {
    super(message);
    this.code = code;
    this.detail = detail;
    this.retryable = retryable;
  }
}

const HOST = {
  production: { api: 'https://payment.zarinpal.com/pg/v4/payment', pay: 'https://payment.zarinpal.com/pg/StartPay' },
  sandbox: { api: 'https://sandbox.zarinpal.com/pg/v4/payment', pay: 'https://sandbox.zarinpal.com/pg/StartPay' },
};
const pickHost = (mode) => HOST[mode === 'sandbox' ? 'sandbox' : 'production'];

function extractError(json) {
  if (!json || typeof json !== 'object') return { code: null, message: '' };
  const e = json.errors && (Array.isArray(json.errors) ? json.errors[0] : json.errors);
  const code = e && e.code !== undefined ? e.code : (json.data && json.data.code !== undefined ? json.data.code : null);
  const message = (e && e.message) || (json.data && json.data.message) || '';
  return { code, message };
}

function cleanDetail(json, secret) {
  const { code, message } = extractError(json);
  let t = [code !== null && code !== undefined ? 'code=' + code : '', message].filter(Boolean).join(' ');
  if (secret) t = t.split(secret).join('***');
  return t.replace(/[\r\n]+/g, ' ').slice(0, 160);
}

async function postJson(url, body, secret, fetchFn) {
  const doFetch = fetchFn || _fetch;
  let lastErr;
  for (let i = 0; i < 2; i++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10000);
    try {
      const res = await doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      clearTimeout(timer);
      let json = null;
      try { json = await res.json(); } catch { /* غیر JSON */ }
      if (res.status >= 500) {
        lastErr = new GatewayError('GW_UPSTREAM', 'خطا در ارتباط با درگاه پرداخت.', cleanDetail(json, secret) || 'HTTP ' + res.status, true);
        continue;
      }
      if (!json || typeof json !== 'object') {
        throw new GatewayError('GW_BAD_RESPONSE', 'پاسخ نامعتبر از درگاه پرداخت.', 'HTTP ' + res.status, false);
      }
      return { status: res.status, json };
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof GatewayError) {
        if (!e.retryable) throw e;
        lastErr = e;
        continue;
      }
      lastErr = new GatewayError('GW_NETWORK', 'عدم دسترسی به درگاه پرداخت.', e && e.name === 'AbortError' ? 'timeout' : 'network', true);
    }
  }
  throw lastErr || new GatewayError('GW_NETWORK', 'عدم دسترسی به درگاه پرداخت.', '', true);
}

async function createPayment({ credentials, mode, amountToman, callbackUrl, description, user, metadata }, fetchFn) {
  const merchant = String((credentials && credentials.merchantId) || '').trim();
  if (!merchant) throw new GatewayError('GW_CONFIG', 'کد پذیرنده (Merchant ID) تنظیم نشده است.', '');
  const h = pickHost(mode);
  const rial = tomanToRial(amountToman);
  const payload = {
    merchant_id: merchant,
    amount: rial,
    currency: 'IRR',
    callback_url: callbackUrl,
    description: String(description || 'پرداخت سفارش فروشگاه').slice(0, 250),
  };
  const metaSrc = metadata || user;
  if (metaSrc && (metaSrc.mobile || metaSrc.email || metaSrc.order_id)) {
    payload.metadata = {};
    if (metaSrc.mobile) payload.metadata.mobile = String(metaSrc.mobile);
    if (metaSrc.email) payload.metadata.email = String(metaSrc.email);
    if (metaSrc.order_id) payload.metadata.order_id = String(metaSrc.order_id);
  }
  const { status, json } = await postJson(h.api + '/request.json', payload, merchant, fetchFn);
  if (status < 200 || status >= 300) {
    throw new GatewayError('GW_REJECTED', 'درگاه درخواست پرداخت را تأیید نکرد.', cleanDetail(json, merchant) || 'HTTP ' + status);
  }
  const d = json.data;
  if (!d || Number(d.code) !== 100 || typeof d.authority !== 'string' || d.authority.length < 10) {
    throw new GatewayError('GW_REJECTED', 'درگاه درخواست پرداخت را تأیید نکرد.', cleanDetail(json, merchant));
  }
  return {
    authority: d.authority,
    redirectUrl: `${h.pay}/${encodeURIComponent(d.authority)}`,
    fee: d.fee ? rialToToman(d.fee) : 0,
  };
}

async function verifyPayment({ credentials, mode, authority, amountToman, expectedAmountToman }, fetchFn) {
  const merchant = String((credentials && credentials.merchantId) || '').trim();
  if (!merchant) return { status: 'transient_error', code: 'GW_CONFIG' };
  const h = pickHost(mode);
  const expectedToman = amountToman !== undefined ? amountToman : expectedAmountToman;
  const expectedRial = tomanToRial(expectedToman);
  let res;
  try {
    res = await postJson(h.api + '/verify.json', {
      merchant_id: merchant,
      amount: expectedRial,
      authority: String(authority || ''),
    }, merchant, fetchFn);
  } catch (e) {
    return { status: 'transient_error', code: (e && e.code) || 'GW_NETWORK' };
  }
  const { status, json } = res;
  const d = json && json.data;
  const code = d && !Array.isArray(d) && d.code !== undefined ? Number(d.code) : null;
  if (status >= 200 && status < 300 && (code === 100 || code === 101)) {
    return {
      status: code === 101 ? 'already_verified' : 'verified',
      refId: d.ref_id !== undefined && d.ref_id !== null ? String(d.ref_id) : '',
      cardPan: typeof d.card_pan === 'string' ? d.card_pan : '',
      cardHash: typeof d.card_hash === 'string' ? d.card_hash : '',
      fee: d.fee ? rialToToman(d.fee) : 0,
      code,
    };
  }
  const err = extractError(json);
  return {
    status: 'failed',
    code: err.code !== null && err.code !== undefined ? err.code : (status < 200 || status >= 300 ? 'HTTP_' + status : 0),
    detail: cleanDetail(json, merchant),
  };
}

async function inquirePayment({ credentials, mode, authority }, fetchFn) {
  const merchant = String((credentials && credentials.merchantId) || '').trim();
  if (!merchant) return { status: 'transient_error', code: 'GW_CONFIG' };
  const h = pickHost(mode);
  try {
    const { status, json } = await postJson(h.api + '/inquiry.json', {
      merchant_id: merchant,
      authority: String(authority || ''),
    }, merchant, fetchFn);
    if (status < 200 || status >= 300) return { status: 'failed', code: 'HTTP_' + status };
    const st = json && json.data && json.data.status;
    return { status: typeof st === 'string' ? st : '', rawCode: json && json.data && json.data.code };
  } catch (e) {
    return { status: 'transient_error', code: (e && e.code) || 'GW_NETWORK' };
  }
}

function parseCallback(req) {
  const q = (req && req.query) || {};
  const b = (req && req.body) || {};
  const authority = String(q.Authority || q.authority || b.Authority || b.authority || '').trim();
  const status = String(q.Status || q.status || b.Status || b.status || '').trim();
  return { authority, ok: status.toUpperCase() === 'OK' };
}

async function testConfig({ credentials, mode }, fetchFn) {
  const base = String(cfg.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const callbackUrl = base ? `${base}/api/payments/callback/test` : 'https://example.com/api/payments/callback/test';
  try {
    const r = await createPayment({ credentials, mode, amountToman: 10000, callbackUrl, description: 'آزمایش اتصال درگاه' }, fetchFn);
    return { ok: true, message: 'اتصال با درگاه برقرار شد (Authority: ' + r.authority.slice(0, 8) + '…).' };
  } catch (e) {
    return { ok: false, message: (e && e.message) || 'اتصال به درگاه پرداخت برقرار نشد.' };
  }
}

module.exports = {
  createPayment,
  requestPayment: createPayment,
  verifyPayment,
  inquirePayment,
  inquiry: inquirePayment,
  parseCallback,
  testConfig,
  setFetch,
  GatewayError,
  supportsRefund: false,
};
