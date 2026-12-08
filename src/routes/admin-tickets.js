'use strict';
// مدیریت تیکت‌ها (owner/admin)
const router = require('express').Router();
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { rid, nowIso, paginate, fa } = require('../util');
const { parsePage } = require('../input');
const notify = require('../services/notify');
const audit = require('../services/audit');
const tk = require('../services/tickets');

router.use(requireAuth, requireRole('owner', 'admin'));
const userOf = (id) => db.peek('users').find((u) => u.id === id);
function adminView(t, withMessages) {
  const u = userOf(t.userId);
  const o = { id: t.id, subject: t.subject, category: t.category, priority: t.priority || 'normal', status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt, unread: !!t.unreadForStaff, messageCount: t.messages.length, user: u ? { id: u.id, name: u.name || '—', email: u.email, phone: u.phone } : null };
  if (withMessages) o.messages = t.messages.map((m) => ({ id: m.id, from: m.from, body: m.body, at: m.at }));
  return o;
}

router.get('/', (req, res) => {
  const { page, limit } = parsePage(req.query, 50, 15);
  const q = typeof req.query.search === 'string' ? fa(req.query.search).slice(0, 80).toLowerCase() : '';
  const { status, category, priority } = req.query;
  let list = db.peek('tickets').slice();
  if (status && tk.STATUS_LABELS[status]) list = list.filter((t) => t.status === status);
  if (category && tk.CATEGORIES[category]) list = list.filter((t) => t.category === category);
  if (priority && tk.PRIORITIES[priority]) list = list.filter((t) => (t.priority || 'normal') === priority);
  if (req.query.unread === '1') list = list.filter((t) => t.unreadForStaff);
  if (q) list = list.filter((t) => { const u = userOf(t.userId) || {}; return [t.id, t.subject, u.name, u.email, u.phone].some((v) => v && String(v).toLowerCase().includes(q)); });
  list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map((t) => adminView(t, false)), unreadTotal: db.peek('tickets').filter((t) => t.unreadForStaff).length });
});

router.get('/:id', ah(async (req, res) => {
  const t = db.peek('tickets').find((x) => x.id === req.params.id);
  if (!t) throw new HttpError(404, 'TICKET_NOT_FOUND', 'تیکت پیدا نشد.');
  if (t.unreadForStaff) await db.transaction(['tickets'], (d) => { d.tickets.find((y) => y.id === t.id).unreadForStaff = false; });
  ok(res, { ticket: adminView(db.peek('tickets').find((x) => x.id === t.id), true) });
}));

router.post('/:id/reply', ah(async (req, res) => {
  const body = tk.parseMessage(req.body);
  const t = await db.transaction(['tickets', 'notifications', 'users', 'audit_log'], (d) => {
    const x = d.tickets.find((y) => y.id === req.params.id);
    if (!x) throw new HttpError(404, 'TICKET_NOT_FOUND', 'تیکت پیدا نشد.');
    if (x.messages.length >= tk.MAX_MESSAGES) throw new HttpError(409, 'TICKET_FULL', 'تعداد پیام‌های این تیکت به حد مجاز رسیده است.');
    const at = nowIso();
    x.messages.push({ id: rid('m'), from: 'staff', body, at, staffId: req.user.id });
    if (x.status !== 'closed' || req.body.reopen) x.status = 'answered';
    x.updatedAt = at; x.unreadForUser = true; x.unreadForStaff = false;
    notify.add(d, { userId: x.userId, type: 'ticket_answer', title: 'پاسخ جدید به تیکت شما', body: 'پشتیبانی به تیکت شما پاسخ داد.', link: '/tickets.html?id=' + x.id, dedupeKey: 'ta:' + x.id + ':' + x.messages.length });
    audit.add(d, req.user.id, 'ticket.reply', x.id, {});
    return x;
  });
  notify.emailUser(t.userId, 'پاسخ جدید به تیکت شما', ['پشتیبانی به تیکت شما پاسخ داد. برای مشاهده وارد حساب کاربری خود شوید.']).catch(() => {});
  ok(res, { ticket: adminView(t, true) }, 201);
}));

router.patch('/:id', ah(async (req, res) => {
  const b = req.body || {};
  const t = await db.transaction(['tickets', 'notifications', 'audit_log'], (d) => {
    const x = d.tickets.find((y) => y.id === req.params.id);
    if (!x) throw new HttpError(404, 'TICKET_NOT_FOUND', 'تیکت پیدا نشد.');
    const changes = {};
    if (b.status !== undefined) { if (!tk.STATUS_LABELS[b.status]) throw new HttpError(400, 'VALIDATION', 'وضعیت نامعتبر است.', { status: 'نامعتبر' }); changes.status = [x.status, b.status]; x.status = b.status; }
    if (b.priority !== undefined) { if (!tk.PRIORITIES[b.priority]) throw new HttpError(400, 'VALIDATION', 'اولویت نامعتبر است.', { priority: 'نامعتبر' }); x.priority = b.priority; changes.priority = b.priority; }
    if (b.category !== undefined) { if (!tk.CATEGORIES[b.category]) throw new HttpError(400, 'VALIDATION', 'دسته نامعتبر است.', { category: 'نامعتبر' }); x.category = b.category; changes.category = b.category; }
    x.updatedAt = nowIso();
    if (changes.status && changes.status[0] !== changes.status[1]) {
      notify.add(d, { userId: x.userId, type: 'ticket_status', title: 'وضعیت تیکت شما تغییر کرد', body: 'وضعیت جدید: ' + tk.STATUS_LABELS[x.status], link: '/tickets.html?id=' + x.id, dedupeKey: 'ts:' + x.id + ':' + x.status + ':' + x.updatedAt });
    }
    audit.add(d, req.user.id, 'ticket.update', x.id, { changes: JSON.stringify(changes) });
    return x;
  });
  ok(res, { ticket: adminView(t, true) });
}));

module.exports = router;
