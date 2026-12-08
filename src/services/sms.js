'use strict';
const cfg = require('../config');

class SmsError extends Error {
  constructor(code, message, detail = '') { super(message); this.code = code; this.detail = detail; }
}

let override = null;
const setProvider = (fn) => { override = fn; };
const mode = () => (override ? 'otp' : cfg.MELIPAYAMAK_MODE);
const usesLocalCode = () => mode() === 'pattern';

function isConfigured() {
  if (override) return true;
  const m = mode();
  if (m === 'pattern') return Boolean(cfg.MELIPAYAMAK_API_TOKEN && cfg.MELIPAYAMAK_PATTERN_ID);
  if (!cfg.MELIPAYAMAK_OTP_URL) return false;
  if (String(cfg.MELIPAYAMAK_OTP_URL).includes('{token}') && !cfg.MELIPAYAMAK_API_TOKEN) return false;
  return true;
}

const FAIL_RE = /ناموفق|نا\s*موفق|خطا|مستلزم|نیاز(?:مند)?\s*به|عدم|نامعتبر|رد\s*شد|مسدود|error|fail|invalid|denied|forbidden|unauthori[sz]ed/i;
const OK_RE = /موفق|success|sent|\bok\b/i;

function safeDetail(json) {
  const raw = json && typeof json === 'object' ? (json.status ?? json.message ?? json.Message ?? json.error ?? json.Error ?? '') : '';
  let t = typeof raw === 'string' ? raw : JSON.stringify(raw);
  if (cfg.MELIPAYAMAK_API_TOKEN) t = t.split(cfg.MELIPAYAMAK_API_TOKEN).join('***');
  return t.replace(/\d{4,}/g, '#').replace(/[\r\n]+/g, ' ').slice(0, 140);
}

function buildUrl(template) {
  if (!cfg.MELIPAYAMAK_API_TOKEN) throw new SmsError('SMS_NOT_CONFIGURED', 'سرویس پیامک پیکربندی نشده است.');
  let url;
  try { url = new URL(String(template).replace('{token}', encodeURIComponent(cfg.MELIPAYAMAK_API_TOKEN))); } catch { throw new SmsError('SMS_NOT_CONFIGURED', 'آدرس سرویس پیامک نامعتبر است.'); }
  if (url.protocol !== 'https:') throw new SmsError('SMS_NOT_CONFIGURED', 'آدرس سرویس پیامک باید HTTPS باشد.');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (!String(template).includes('{token}')) headers.Authorization = 'Bearer ' + cfg.MELIPAYAMAK_API_TOKEN;
  return { url: url.toString(), headers };
}

async function post(url, headers, body) {
  let lastErr;
  for (let i = 0; i < 2; i++) {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const res = await fetch(url, { method: 'POST', headers, body, signal: ac.signal });
      clearTimeout(timer);
      let json = null; try { json = await res.json(); } catch { /* غیر JSON */ }
      if (res.status >= 500) { lastErr = new SmsError('SMS_PROVIDER_ERROR', 'خطای سرویس پیامک.', safeDetail(json)); continue; }
      if (!res.ok) throw new SmsError('SMS_PROVIDER_REJECTED', 'سرویس پیامک درخواست را نپذیرفت.', safeDetail(json) || 'HTTP ' + res.status);
      if (!json || typeof json !== 'object') throw new SmsError('SMS_BAD_RESPONSE', 'پاسخ سرویس پیامک نامعتبر است.');
      return json;
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof SmsError) { if (e.code !== 'SMS_PROVIDER_ERROR') throw e; lastErr = e; continue; }
      lastErr = new SmsError('SMS_NETWORK', 'ارتباط با سرویس پیامک برقرار نشد.');
    }
  }
  throw lastErr || new SmsError('SMS_NETWORK', 'ارتباط با سرویس پیامک برقرار نشد.');
}

async function sendOtp(phone) {
  if (override) return override(phone);
  if (!cfg.MELIPAYAMAK_OTP_URL) throw new SmsError('SMS_NOT_CONFIGURED', 'سرویس پیامک پیکربندی نشده است.');
  const { url, headers } = buildUrl(cfg.MELIPAYAMAK_OTP_URL);
  const json = await post(url, headers, JSON.stringify({ to: phone }));
  const code = json.code !== undefined ? String(json.code) : '';
  if (FAIL_RE.test(safeDetail(json)) || !/^\d{4,10}$/.test(code)) throw new SmsError('SMS_BAD_RESPONSE', 'ارسال پیامک تأیید نشد.', safeDetail(json));
  return { code };
}

async function sendPattern(phone, code) {
  const id = String(cfg.MELIPAYAMAK_PATTERN_ID || '').trim();
  if (!/^\d{1,12}$/.test(id)) throw new SmsError('SMS_NOT_CONFIGURED', 'شناسهٔ پترن (MELIPAYAMAK_PATTERN_ID) تنظیم نشده است.');
  if (!/^09\d{9}$/.test(phone) || !/^\d{4,10}$/.test(code)) throw new Error('sms: ورودی نامعتبر');
  const { url, headers } = buildUrl(cfg.MELIPAYAMAK_PATTERN_URL);
  const tpl = cfg.MELIPAYAMAK_PATTERN_BODY || '{"bodyId":{bodyId},"to":"{to}","args":["{code}"]}';
  let body; try { body = JSON.stringify(JSON.parse(tpl.split('{bodyId}').join(id).split('{to}').join(phone).split('{code}').join(code))); } catch { throw new SmsError('SMS_NOT_CONFIGURED', 'قالب بدنهٔ پترن (MELIPAYAMAK_PATTERN_BODY) JSON معتبر نیست.'); }
  const json = await post(url, headers, body);
  const st = safeDetail(json);
  const hasRec = json.recId !== undefined && json.recId !== null && String(json.recId) !== '0' && String(json.recId).trim() !== '';
  if (FAIL_RE.test(st) || !(hasRec || OK_RE.test(st))) throw new SmsError('SMS_BAD_RESPONSE', 'ارسال پیامک تأیید نشد.', st);
  return { sent: true };
}

module.exports = { sendOtp, sendPattern, usesLocalCode, mode, setProvider, isConfigured, SmsError };
