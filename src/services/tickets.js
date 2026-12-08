'use strict';
const { HttpError } = require('../errors');
const CATEGORIES = { general: 'عمومی', order: 'سفارش', payment: 'پرداخت', account: 'حساب کاربری', other: 'سایر' };
const STATUS_LABELS = { open: 'باز', pending: 'در حال بررسی', answered: 'پاسخ داده شده', closed: 'بسته' };
const PRIORITIES = { low: 'کم', normal: 'عادی', high: 'بالا' };
const MAX_MESSAGES = 200;

// متن ساده: کاراکترهای کنترلی حذف می‌شوند؛ هیچ HTML ای رندر نمی‌شود (فرانت‌اند با textContent نمایش می‌دهد)
const clean = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200e\u200f\u202a-\u202e]/g, '').replace(/\r\n/g, '\n').trim();
const bad = (field, msg) => new HttpError(400, 'VALIDATION', msg, { [field]: msg });

function parseMessage(b) {
  const body = clean(b && typeof b.body === 'string' ? b.body : '');
  if (body.length < 2) throw bad('body', 'متن پیام را بنویسید.');
  if (body.length > 4000) throw bad('body', 'متن پیام حداکثر ۴۰۰۰ کاراکتر است.');
  return body;
}
function parseNew(b) {
  b = b || {};
  const subject = clean(typeof b.subject === 'string' ? b.subject : '').replace(/\s+/g, ' ');
  if (subject.length < 3 || subject.length > 120) throw bad('subject', 'موضوع باید بین ۳ تا ۱۲۰ کاراکتر باشد.');
  const category = typeof b.category === 'string' && CATEGORIES[b.category] ? b.category : 'general';
  const message = parseMessage({ body: b.message });
  return { subject, category, message };
}
// نمای کاربر: هویت کارمند پشتیبانی فاش نمی‌شود
function publicTicket(t, withMessages) {
  const o = { id: t.id, subject: t.subject, category: t.category, status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt, unread: !!t.unreadForUser, messageCount: t.messages.length };
  if (withMessages) o.messages = t.messages.map((m) => ({ id: m.id, from: m.from, body: m.body, at: m.at }));
  return o;
}
module.exports = { CATEGORIES, STATUS_LABELS, PRIORITIES, MAX_MESSAGES, parseMessage, parseNew, publicTicket };
