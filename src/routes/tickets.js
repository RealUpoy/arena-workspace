'use strict';
// تیکت‌های کاربر + اعلان‌های درون‌سایتی. مالکیت در هر مسیر اجباری است؛ تیکت دیگران → ۴۰۴ (نه ۴۰۳) تا وجودش فاش نشود.
const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { rid, nowIso, paginate } = require('../util');
const { parsePage } = require('../input');
const notify = require('../services/notify');
const tk = require('../services/tickets');

const tickets = express.Router();
tickets.use(requireAuth);
const mine = (userId, id) => { const t = db.peek('tickets').find((x) => x.id === id && x.userId === userId); if (!t) throw new HttpError(404, 'TICKET_NOT_FOUND', 'تیکت پیدا نشد.'); return t; };

tickets.get('/meta', (req, res) => ok(res, { categories: tk.CATEGORIES, statuses: tk.STATUS_LABELS }));

tickets.get('/', (req, res) => {
  const { page, limit } = parsePage(req.query, 30, 10);
  const list = db.peek('tickets').filter((t) => t.userId === req.user.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map((t) => tk.publicTicket(t, false)), unread: list.filter((t) => t.unreadForUser).length });
});

tickets.post('/', ah(async (req, res) => {
  const { subject, category, message } = tk.parseNew(req.body);
  const t = await db.transaction(['tickets', 'notifications', 'users'], (d) => {
    const mineList = d.tickets.filter((x) => x.userId === req.user.id);
    if (mineList.filter((x) => x.status !== 'closed').length >= 20) throw new HttpError(429, 'TOO_MANY_TICKETS', 'تعداد تیکت‌های باز شما به حد مجاز رسیده است. ابتدا تیکت‌های قبلی را ببندید.');
    const hourAgo = Date.now() - 3600e3;
    if (mineList.filter((x) => Date.parse(x.createdAt) > hourAgo).length >= 5) throw new HttpError(429, 'RATE_LIMIT', 'تعداد تیکت‌های ساعت اخیر زیاد است. کمی بعد تلاش کنید.');
    const at = nowIso();
    const ticket = { id: rid('t'), userId: req.user.id, subject, category, priority: 'normal', status: 'open', createdAt: at, updatedAt: at, unreadForUser: false, unreadForStaff: true, messages: [{ id: rid('m'), from: 'user', body: message, at }] };
    d.tickets.push(ticket);
    notify.addForStaff(d, { type: 'ticket_new', title: 'تیکت جدید پشتیبانی', body: 'یک تیکت جدید ثبت شد.', link: '/admin.html?tab=tickets&id=' + ticket.id, dedupeKey: 'tn:' + ticket.id }, req.user.id);
    return ticket;
  });
  notify.emailStaff('تیکت جدید پشتیبانی', ['یک تیکت جدید ثبت شد. برای مشاهده وارد پنل مدیریت شوید.'], req.user.id).catch(() => {});
  ok(res, { ticket: tk.publicTicket(t, true) }, 201);
}));

tickets.get('/:id', ah(async (req, res) => {
  const t = mine(req.user.id, req.params.id);
  if (t.unreadForUser) await db.transaction(['tickets'], (d) => { const x = d.tickets.find((y) => y.id === t.id); x.unreadForUser = false; });
  ok(res, { ticket: tk.publicTicket(db.peek('tickets').find((x) => x.id === t.id), true) });
}));

tickets.post('/:id/messages', ah(async (req, res) => {
  mine(req.user.id, req.params.id); // مالکیت «قبل» از اعتبارسنجی (پاسخ یکسان ۴۰۴ برای تیکت دیگران)
  const body = tk.parseMessage(req.body);
  const t = await db.transaction(['tickets', 'notifications', 'users'], (d) => {
    const x = d.tickets.find((y) => y.id === req.params.id && y.userId === req.user.id);
    if (!x) throw new HttpError(404, 'TICKET_NOT_FOUND', 'تیکت پیدا نشد.');
    if (x.status === 'closed') throw new HttpError(409, 'TICKET_CLOSED', 'این تیکت بسته شده است. برای پیگیری، تیکت جدید ثبت کنید.');
    if (x.messages.length >= tk.MAX_MESSAGES) throw new HttpError(409, 'TICKET_FULL', 'تعداد پیام‌های این تیکت به حد مجاز رسیده است. تیکت جدید ثبت کنید.');
    const at = nowIso();
    x.messages.push({ id: rid('m'), from: 'user', body, at });
    x.status = 'open'; x.updatedAt = at; x.unreadForStaff = true;
    notify.addForStaff(d, { type: 'ticket_reply', title: 'پاسخ جدید کاربر در تیکت', body: 'کاربر به یک تیکت پاسخ داد.', link: '/admin.html?tab=tickets&id=' + x.id, dedupeKey: 'tr:' + x.id + ':' + x.messages.length }, req.user.id);
    return x;
  });
  ok(res, { ticket: tk.publicTicket(t, true) }, 201);
}));

tickets.post('/:id/close', ah(async (req, res) => {
  mine(req.user.id, req.params.id);
  const t = await db.transaction(['tickets'], (d) => { const x = d.tickets.find((y) => y.id === req.params.id && y.userId === req.user.id); x.status = 'closed'; x.updatedAt = nowIso(); return x; });
  ok(res, { ticket: tk.publicTicket(t, true) });
}));

// ---- اعلان‌ها ----
const notifications = express.Router();
notifications.use(requireAuth);
const pub = (n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, read: n.read, createdAt: n.createdAt });

notifications.get('/', (req, res) => {
  const { page, limit } = parsePage(req.query, 50, 15);
  const list = db.peek('notifications').filter((n) => n.userId === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map(pub), unread: list.filter((n) => !n.read).length });
});
notifications.get('/unread-count', (req, res) => ok(res, { unread: db.peek('notifications').filter((n) => n.userId === req.user.id && !n.read).length }));
notifications.post('/read-all', ah(async (req, res) => {
  await db.transaction(['notifications'], (d) => { for (const n of d.notifications) if (n.userId === req.user.id) n.read = true; });
  ok(res, { unread: 0 });
}));
notifications.post('/:id/read', ah(async (req, res) => {
  const n = await db.transaction(['notifications'], (d) => { const x = d.notifications.find((y) => y.id === req.params.id && y.userId === req.user.id); if (!x) throw new HttpError(404, 'NOT_FOUND', 'اعلان پیدا نشد.'); x.read = true; return x; });
  ok(res, { notification: pub(n) });
}));

module.exports = { tickets, notifications };
