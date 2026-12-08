'use strict';
/*
  ویرایشگر متن «کنترل‌شده» برای صفحه قوانین (و صفحه‌های بعدی).
  به‌جای ذخیره/پاک‌سازی HTML، مالک یک «نشانه‌گذاری ساده» می‌نویسد و سرور آن را به درخت بلوک‌های مجاز (allowlist) تبدیل می‌کند.
  خروجی فقط شامل این گره‌هاست: h2, h3, p, ul, ol (آیتم‌ها) و درون‌خطی: متن، **پررنگ**، *مورب*، [لینک](آدرس).
  هیچ HTML خامی ذخیره یا رندر نمی‌شود؛ فرانت‌اند با createElement/textContent می‌سازد ⇒ XSS ذخیره‌شده ساختاراً غیرممکن است.
  نشانه‌گذاری:  "# عنوان" ⇒ h2 ،  "## زیرعنوان" ⇒ h3 ،  "- مورد" ⇒ فهرست ،  "1. مورد" ⇒ فهرست شماره‌دار ،  خط خالی ⇒ پاراگراف جدید.
*/
const { HttpError } = require('../errors');

const MAX_CHARS = 60000; const MAX_BLOCKS = 1500; const MAX_INLINE = 400;
const BIDI = /[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g; // کنترل‌های جهت‌دهی (Trojan Source) حذف می‌شوند
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

// فقط http(s)، mailto، tel و مسیر نسبی داخلی (نه //host). javascript:/data:/vbscript: و هر چیز دیگر رد می‌شود.
function safeHref(raw) {
  const s = String(raw).trim();
  if (!s || s.length > 500 || /[\s\u0000-\u001f\u007f<>"'`\\]/.test(s)) return null;
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^(https?:\/\/)[^/\s]+/i.test(s)) { try { const u = new URL(s); return ['http:', 'https:'].includes(u.protocol) ? u.toString() : null; } catch { return null; } }
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(s)) return s;
  if (/^tel:\+?[0-9]{5,16}$/.test(s)) return s;
  return null;
}

// درون‌خطی: ** ** ، * * ، [متن](آدرس) — ساده و بدون تو در تو
function inline(text) {
  const out = []; let i = 0; let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
  while (i < text.length) {
    if (out.length > MAX_INLINE) throw new HttpError(400, 'VALIDATION', 'ساختار یک پاراگراف بیش‌ازحد پیچیده است.', { source: 'پیچیده' });
    if (text.startsWith('**', i)) { const j = text.indexOf('**', i + 2); if (j > i + 2) { flush(); out.push({ t: 'b', v: text.slice(i + 2, j) }); i = j + 2; continue; } }
    if (text[i] === '*' && text[i + 1] !== '*') { const j = text.indexOf('*', i + 1); if (j > i + 1 && text[j + 1] !== '*') { flush(); out.push({ t: 'i', v: text.slice(i + 1, j) }); i = j + 1; continue; } }
    if (text[i] === '[') {
      const m = /^\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)/.exec(text.slice(i));
      if (m) { const href = safeHref(m[2]); if (!href) throw new HttpError(400, 'VALIDATION', `آدرس لینک مجاز نیست: «${m[2].slice(0, 40)}». فقط http/https، mailto، tel و مسیر داخلی (/…) مجاز است.`, { source: 'آدرس لینک نامعتبر' }); flush(); out.push({ t: 'a', v: m[1], href }); i += m[0].length; continue; }
    }
    buf += text[i]; i++;
  }
  flush(); return out;
}

function parse(source) {
  if (typeof source !== 'string') throw new HttpError(400, 'VALIDATION', 'متن نامعتبر است.', { source: 'نامعتبر' });
  const clean = source.replace(/\r\n?/g, '\n').replace(BIDI, '').replace(CTRL, '');
  if (clean.length > MAX_CHARS) throw new HttpError(400, 'VALIDATION', `متن حداکثر ${MAX_CHARS} کاراکتر است.`, { source: 'بیش‌ازحد طولانی' });
  const blocks = []; let para = []; let list = null;
  const endPara = () => { if (para.length) { blocks.push({ type: 'p', inline: inline(para.join(' ')) }); para = []; } };
  const endList = () => { if (list) { blocks.push(list); list = null; } };
  for (const raw of clean.split('\n')) {
    const line = raw.trim();
    if (!line) { endPara(); endList(); continue; }
    let m;
    if ((m = /^(#{1,2})\s+(.+)$/.exec(line))) { endPara(); endList(); blocks.push({ type: m[1].length === 1 ? 'h2' : 'h3', inline: inline(m[2]) }); }
    else if ((m = /^[-•]\s+(.+)$/.exec(line))) { endPara(); if (!list || list.type !== 'ul') { endList(); list = { type: 'ul', items: [] }; } list.items.push(inline(m[1])); }
    else if ((m = /^(?:\d+|[۰-۹]+)[.)]\s+(.+)$/.exec(line))) { endPara(); if (!list || list.type !== 'ol') { endList(); list = { type: 'ol', items: [] }; } list.items.push(inline(m[1])); }
    else { endList(); para.push(line); }
    if (blocks.length > MAX_BLOCKS) throw new HttpError(400, 'VALIDATION', 'تعداد بلوک‌ها بیش‌ازحد است.', { source: 'بیش‌ازحد' });
  }
  endPara(); endList();
  if (!blocks.length) throw new HttpError(400, 'VALIDATION', 'متن صفحه نمی‌تواند خالی باشد.', { source: 'خالی' });
  return { source: clean, blocks };
}

// متن ساده برای meta description
function plain(blocks, max = 160) {
  const t = []; const take = (inl) => inl.map((n) => n.v).join('');
  for (const b of blocks) { if (b.inline) t.push(take(b.inline)); else if (b.items) b.items.forEach((it) => t.push(take(it))); if (t.join(' ').length > max) break; }
  const s = t.join(' ').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1) + '…' : s;
}
module.exports = { parse, plain, safeHref };
