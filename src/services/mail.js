'use strict';
/*
  سرویس ایمیل (SMTP با STARTTLS روی پورت 587 یا SSL روی پورت 465). اعتبارنامه‌ها فقط از env.
*/
const cfg = require('../config');

class MailError extends Error { constructor(code, message) { super(message); this.code = code; } }
let transport = null; let transportKey = ''; let override = null;
const setTransport = (t) => { override = t; transport = null; transportKey = ''; };

const isConfigured = () => {
  if (override || transport) return true;
  const c = cfg.SMTP || {};
  return Boolean(c.host && c.host !== 'smtp.example.com' && c.user && c.password && c.fromEmail);
};

function getTransport() {
  if (override) return override;
  const c = cfg.SMTP || {};
  if (!c.host || c.host === 'smtp.example.com' || !c.user || !c.password || !c.fromEmail) {
    throw new MailError('MAIL_NOT_CONFIGURED', 'تنظیمات SMTP (سرور، نام کاربری، رمز عبور یا ایمیل فرستنده) کامل نیست.');
  }
  const key = [c.host, c.port, c.secure, c.requireTLS, c.rejectUnauthorized !== false, c.user, c.password].join('|');
  if (transport && transportKey === key) return transport;
  let nodemailer;
  try { nodemailer = require('nodemailer'); } catch { throw new MailError('MAIL_DEP_MISSING', 'بسته nodemailer نصب نیست (npm install).'); }
  transport = nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.secure, requireTLS: c.requireTLS,
    auth: { user: c.user, pass: c.password },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: c.rejectUnauthorized !== false },
  });
  transportKey = key;
  return transport;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function brandName() {
  try {
    const s = require('../db').peek('settings');
    if (s && s.storeName) return s.storeName;
  } catch { /* ignore */ }
  return (cfg.SMTP && cfg.SMTP.fromName) || 'فروشگاه';
}

function render({ title, lines = [], highlight, footer }) {
  const body = lines.map((l) => `<p style="margin:0 0 12px;line-height:1.9">${esc(l)}</p>`).join('');
  const hl = highlight ? `<div style="direction:ltr;text-align:center;font-size:30px;letter-spacing:8px;font-weight:700;background:#f1f5f9;border-radius:10px;padding:14px;margin:16px 0">${esc(highlight)}</div>` : '';
  return `<!doctype html><html lang="fa" dir="rtl"><body style="margin:0;background:#f6f7f9;font-family:Tahoma,Vazirmatn,Arial,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#fff;border-radius:14px;padding:24px;direction:rtl;text-align:right">
<tr><td><h2 style="margin:0 0 16px;font-size:18px;color:#0b4a5a">${esc(title)}</h2>${body}${hl}
<p style="margin:16px 0 0;font-size:12px;color:#6b7280">${esc(footer || 'اگر این درخواست از طرف شما نبوده، آن را نادیده بگیرید.')}</p></td></tr></table>
</td></tr></table></body></html>`;
}

async function sendMail({ to, subject, title, lines, highlight, footer, text }) {
  const t = getTransport();
  const c = cfg.SMTP;
  const html = render({ title: title || subject, lines, highlight, footer });
  const plain = text || [title || subject, ...(lines || []), highlight || ''].filter(Boolean).join('\n');
  const safeFromName = String(c.fromName || brandName()).replace(/["\r\n]/g, '');
  try {
    const info = await t.sendMail({ from: `"${safeFromName}" <${c.fromEmail}>`, to, subject, html, text: plain });
    if (info && info.rejected && info.rejected.length) throw new MailError('MAIL_REJECTED', 'ایمیل پذیرفته نشد.');
    return { ok: true };
  } catch (e) {
    if (e instanceof MailError) throw e;
    const safeCode = [e && e.code, e && e.responseCode, e && e.command].filter(Boolean).join(' ');
    if (safeCode) console.error('[mail] send failed:', safeCode);
    throw new MailError('MAIL_SEND_FAILED', 'ارسال ایمیل ناموفق بود.');
  }
}

const sendOtpEmail = (to, code, minutes) => {
  const name = brandName();
  return sendMail({
    to,
    subject: `کد تأیید ورود — ${name}`,
    title: `کد تأیید ورود به ${name}`,
    lines: [`کد تأیید شما تا ${minutes} دقیقه معتبر است. آن را با هیچ‌کس به اشتراک نگذارید.`],
    highlight: code,
  });
};

async function verifyConnection() { const t = getTransport(); if (t.verify) await t.verify(); return true; }

module.exports = { sendMail, sendOtpEmail, verifyConnection, render, setTransport, isConfigured, MailError };
