'use strict';
/*
  آداپتور زرین‌پال با کتابخانه رسمی zarinpal-node-sdk (فقط حالت واقعی / production):
  - درخواست پرداخت: zarinpal.payments.create  (POST /pg/v4/payment/request.json، مبلغ به ریال از currency.js)
  - صفحه پرداخت:     zarinpal.payments.getRedirectUrl(authority) -> https://payment.zarinpal.com/pg/StartPay/{authority}
  - تأیید پرداخت:    zarinpal.verifications.verify (POST /pg/v4/payment/verify.json، code 100 = جدید، 101 = قبلاً تأیید شده)
  - استعلام وضعیت:   zarinpal.inquiries.inquire    (POST /pg/v4/payment/inquiry.json)
  سرویس sandbox حذف شده و فقط درگاه واقعی (https://payment.zarinpal.com) استفاده می‌شود.
  اسرار هرگز لاگ نمی‌شوند؛ خطاهای موقت (شبکه/5xx/timeout) در verifyPayment به صورت transient_error برمی‌گردند.
*/
const ZarinPal = require('zarinpal-node-sdk');
const { tomanToRial, rialToToman } = require('./currency');

let cfg = {};
try { cfg = require('../config'); } catch (_) { /* سازگار با تست مستقل */ }

const DEFAULT_FETCH = (...a) => global.fetch(...a);
let _fetch = null;
function setFetch(fn) {
  _fetch = typeof fn === 'function' ? fn : null;
}

class GatewayError extends Error {
  constructor(code, message, detail = '', retryable = false) {
    super(message);
    this.code = code;
    this.detail = detail;
    this.retryable = retryable;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_RE = /^[AS][0-9a-zA-Z]{35}$/;

function normMobile(raw) {
  if (!raw) return '';
  let s = String(raw).trim().replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0)).replace(/[\s\-()]/g, '');
  if (s.startsWith('+98')) s = '0' + s.slice(3);
  else if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = '0' + s.slice(2);
  return /^09\d{9}$/.test(s) ? s : '';
}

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

function makeAxiosFetchAdapter(doFetch) {
  return async (config) => {
    const fullUrl = new URL(config.url || '', config.baseURL || 'https://payment.zarinpal.com').toString();
    const ac = new AbortController();
    const timeoutMs = Number(config.timeout) > 0 ? Number(config.timeout) : 10000;
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const headers = config.headers && typeof config.headers.toJSON === 'function' ? config.headers.toJSON() : { ...(config.headers || {}) };
    const body = config.data === undefined || config.data === null ? undefined : (typeof config.data === 'string' ? config.data : JSON.stringify(config.data));
    try {
      const res = await doFetch(fullUrl, {
        method: String(config.method || 'POST').toUpperCase(),
        headers,
        body,
        signal: ac.signal,
      });
      clearTimeout(timer);
      let data = null;
      try { data = await res.json(); } catch { /* غیر JSON */ }
      if (res.status >= 400) {
        const err = new Error('Request failed with status code ' + res.status);
        err.isAxiosError = true;
        err.response = { status: res.status, data, headers: {}, config };
        throw err;
      }
      return { data, status: res.status, statusText: String(res.status), headers: {}, config };
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  };
}

function createSdk(merchant, fetchFn) {
  const zp = new ZarinPal({ merchantId: merchant, sandbox: false });
  zp.httpClient.defaults.timeout = 10000;
  const customFetch = typeof fetchFn === 'function' ? fetchFn : _fetch;
  if (customFetch && customFetch !== DEFAULT_FETCH) {
    zp.httpClient.defaults.adapter = makeAxiosFetchAdapter(customFetch);
  }
  return zp;
}

async function runSdkCall(fn, secret) {
  let lastErr;
  for (let i = 0; i < 2; i++) {
    try {
      const json = await fn();
      if (!json || typeof json !== 'object') {
        throw new GatewayError('GW_BAD_RESPONSE', 'پاسخ نامعتبر از درگاه پرداخت.', 'invalid_json', false);
      }
      return { status: 200, json };
    } catch (e) {
      if (e instanceof GatewayError) {
        if (!e.retryable) throw e;
        lastErr = e;
        continue;
      }
      if (e && e.response) {
        const st = Number(e.response.status) || 500;
        const json = e.response.data;
        if (st >= 500) {
          lastErr = new GatewayError('GW_UPSTREAM', 'خطا در ارتباط با درگاه پرداخت.', cleanDetail(json, secret) || 'HTTP ' + st, true);
          continue;
        }
        if (json && typeof json === 'object') return { status: st, json };
        throw new GatewayError('GW_BAD_RESPONSE', 'پاسخ نامعتبر از درگاه پرداخت.', 'HTTP ' + st, false);
      }
      const msg = String((e && e.message) || '');
      // خطای اعتبارسنجی داخلی SDK نباید تکرار یا خطای شبکه محسوب شود
      if (/^Invalid |^Amount must|^Limit must|^Offset must|^Terminal ID|^Session ID|^Wage /.test(msg)) {
        throw new GatewayError('GW_VALIDATION', 'مقادیر ارسالی به درگاه معتبر نیست.', secret ? msg.split(secret).join('***') : msg, false);
      }
      const isTimeout = e && (e.name === 'AbortError' || e.code === 'ECONNABORTED');
      lastErr = new GatewayError('GW_NETWORK', 'عدم دسترسی به درگاه پرداخت.', isTimeout ? 'timeout' : 'network', true);
    }
  }
  throw lastErr || new GatewayError('GW_NETWORK', 'عدم دسترسی به درگاه پرداخت.', '', true);
}

async function createPayment({ credentials, amountToman, callbackUrl, description, user, metadata }, fetchFn) {
  const merchant = String((credentials && credentials.merchantId) || '').trim();
  if (!merchant) throw new GatewayError('GW_CONFIG', 'کد پذیرنده (Merchant ID) تنظیم نشده است.', '');
  const cb = String(callbackUrl || '').trim();
  if (!/^https?:\/\/.+/.test(cb)) throw new GatewayError('GW_CONFIG', 'آدرس بازگشت (PUBLIC_URL) تنظیم نشده یا نامعتبر است.', '');
  const rial = tomanToRial(amountToman);
  const zp = createSdk(merchant, fetchFn);
  const metaSrc = metadata || user || {};
  const mobile = normMobile(metaSrc.mobile);
  const rawEmail = metaSrc.email ? String(metaSrc.email).trim().toLowerCase() : '';
  const email = EMAIL_RE.test(rawEmail) ? rawEmail : '';
  const payload = {
    amount: rial,
    currency: 'IRR',
    callback_url: cb,
    description: String(description || 'پرداخت سفارش فروشگاه').slice(0, 250),
    ...(mobile ? { mobile } : {}),
    ...(email ? { email } : {}),
  };
  const { status, json } = await runSdkCall(() => zp.payments.create(payload), merchant);
  if (status < 200 || status >= 300) {
    throw new GatewayError('GW_REJECTED', 'درگاه درخواست پرداخت را تأیید نکرد.', cleanDetail(json, merchant) || 'HTTP ' + status);
  }
  const d = json.data;
  if (!d || Number(d.code) !== 100 || typeof d.authority !== 'string' || d.authority.length < 10) {
    throw new GatewayError('GW_REJECTED', 'درگاه درخواست پرداخت را تأیید نکرد.', cleanDetail(json, merchant));
  }
  return {
    authority: d.authority,
    redirectUrl: zp.payments.getRedirectUrl(d.authority),
    fee: d.fee ? rialToToman(d.fee) : 0,
  };
}

async function verifyPayment({ credentials, authority, amountToman, expectedAmountToman }, fetchFn) {
  const merchant = String((credentials && credentials.merchantId) || '').trim();
  if (!merchant) return { status: 'transient_error', code: 'GW_CONFIG' };
  const auth = String(authority || '').trim();
  if (!AUTH_RE.test(auth)) return { status: 'failed', code: 'INVALID_AUTHORITY', detail: 'authority نامعتبر است' };
  const expectedToman = amountToman !== undefined ? amountToman : expectedAmountToman;
  const expectedRial = tomanToRial(expectedToman);
  const zp = createSdk(merchant, fetchFn);
  let res;
  try {
    res = await runSdkCall(() => zp.verifications.verify({ amount: expectedRial, authority: auth }), merchant);
  } catch (e) {
    if (e && e.code === 'GW_VALIDATION') return { status: 'failed', code: 'GW_VALIDATION', detail: e.detail || '' };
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

async function inquirePayment({ credentials, authority }, fetchFn) {
  const merchant = String((credentials && credentials.merchantId) || '').trim();
  if (!merchant) return { status: 'transient_error', code: 'GW_CONFIG' };
  const auth = String(authority || '').trim();
  if (!AUTH_RE.test(auth)) return { status: 'failed', code: 'INVALID_AUTHORITY' };
  const zp = createSdk(merchant, fetchFn);
  try {
    const { status, json } = await runSdkCall(() => zp.inquiries.inquire({ authority: auth }), merchant);
    if (status < 200 || status >= 300) return { status: 'failed', code: 'HTTP_' + status };
    const d = (json && json.data) || {};
    const raw = typeof d.status === 'string' ? d.status.toUpperCase() : '';
    const norm = (raw === 'VERIFIED' || raw === 'PAID') ? 'verified'
      : raw === 'IN_BANK' ? 'pending'
      : (raw === 'FAILED' || raw === 'REVERSED') ? 'failed'
      : raw.toLowerCase();
    return {
      status: norm,
      rawStatus: raw,
      refId: d.ref_id !== undefined && d.ref_id !== null ? String(d.ref_id) : '',
      rawCode: d.code,
    };
  } catch (e) {
    if (e && e.code === 'GW_VALIDATION') return { status: 'failed', code: 'GW_VALIDATION' };
    return { status: 'transient_error', code: (e && e.code) || 'GW_NETWORK' };
  }
}

function parseCallback(req) {
  const r = req && typeof req === 'object' ? req : {};
  const q = r.query && typeof r.query === 'object' ? r.query : (r.Authority !== undefined || r.authority !== undefined || r.Status !== undefined || r.status !== undefined ? r : {});
  const b = r.body && typeof r.body === 'object' ? r.body : {};
  const authority = String(q.Authority || q.authority || b.Authority || b.authority || '').trim();
  const status = String(q.Status || q.status || b.Status || b.status || '').trim();
  return { authority, ok: status.toUpperCase() === 'OK' };
}

async function testConfig({ credentials }, fetchFn) {
  const base = String(cfg.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const callbackUrl = base && /^https?:\/\//i.test(base) ? `${base}/api/payments/callback/test` : 'https://example.com/api/payments/callback/test';
  try {
    const r = await createPayment({ credentials, amountToman: 10000, callbackUrl, description: 'آزمایش اتصال درگاه' }, fetchFn);
    return { ok: true, message: 'اتصال با درگاه واقعی زرین‌پال برقرار شد (Authority: ' + r.authority.slice(0, 8) + '…).' };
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
