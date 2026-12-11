'use strict';
const crypto = require('crypto');

const rid = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
const nowIso = () => new Date().toISOString();

// تبدیل ارقام فارسی/عربی به لاتین
const digits = (s) =>
  String(s)
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660));

// نرمال‌سازی متن برای جستجو (ی/ک عربی، نیم‌فاصله، ارقام، حروف کوچک)
const fa = (s) =>
  digits(String(s || ''))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, '')
    .toLowerCase()
    .trim();

// متن «نمایشی/ذخیره‌شدنی» (نام، توضیح، کد پیگیری): ارقام→لاتین و ی/ک عربی→فارسی، ولی حروف بزرگ/کوچک و نیم‌فاصله «حفظ» می‌شود.
// (fa() فقط برای جستجو است: حروف را کوچک و نیم‌فاصله را حذف می‌کند.)
const ftext = (s) => digits(String(s || '')).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();

function slugify(name) {
  return digits(String(name || ''))
    .trim()
    .toLowerCase()
    .replace(/[\u200c\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

function uniqueSlug(base, items, selfId) {
  const taken = new Set(items.filter((x) => x.id !== selfId).map((x) => x.slug));
  let s = base || 'item';
  let i = 2;
  while (taken.has(s)) s = `${base || 'item'}-${i++}`;
  return s;
}

// فقط فیلدهای امن کاربر (هرگز passwordHash یا فیلدهای امنیتی)
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, email: u.email, phone: u.phone || '', contactPhone: u.contactPhone || '', city: u.city || '',
    address: u.address || '', postalCode: u.postalCode || '', role: u.role, active: u.active,
    createdAt: u.createdAt, updatedAt: u.updatedAt || null, lastLoginAt: u.lastLoginAt || null,
    emailVerified: !!u.emailVerified, phoneVerified: !!u.phoneVerified && !!u.phone,
    hasPassword: !!u.passwordHash, mustChangePassword: !!u.mustChangePassword,
  };
}

function paginate(arr, page, limit) {
  const total = arr.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const p = Math.min(Math.max(1, page), pages);
  return { items: arr.slice((p - 1) * limit, p * limit), page: p, limit, total, pages };
}

module.exports = { ftext, rid, nowIso, digits, fa, slugify, uniqueSlug, publicUser, paginate };
