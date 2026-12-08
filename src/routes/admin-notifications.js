'use strict';
// مدیریت اعلان‌ها (owner): مشاهده اعلان‌های اخیر + ارسال اعلان دستی به یک کاربر. متن ساده؛ هیچ لینک/HTML ای پذیرفته نمی‌شود.
const router = require('express').Router();
const db = require('../db');
const notify = require('../services/notify');
const audit = require('../services/audit');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { paginate, ftext } = require('../util');
const { parsePage } = require('../input');

router.use(requireAuth, requireRole('owner'));
router.get('/', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 25);
  const list = db.peek('notifications').slice().reverse(); const r = paginate(list, page, limit);
  const name = (id) => { const u = db.peek('users').find((x) => x.id === id); return u ? u.name || u.email || u.phone || id : id; };
  ok(res, { ...r, items: r.items.map((n) => ({ id: n.id, user: name(n.userId), userId: n.userId, type: n.type, title: n.title, read: n.read, createdAt: n.createdAt })), unreadTotal: list.filter((n) => !n.read).length });
});
router.post('/', ah(async (req, res) => {
  const b = req.body || {}; const title = ftext(b.title).slice(0, 120); const body = ftext(b.body).slice(0, 200);
  if (title.length < 3) throw new HttpError(400, 'VALIDATION', 'عنوان را وارد کنید (حداقل ۳ کاراکتر).', { title: 'الزامی' });
  const n = await db.transaction(['notifications', 'users', 'audit_log'], (d) => {
    const u = d.users.find((x) => x.id === b.userId); if (!u) throw new HttpError(404, 'USER_NOT_FOUND', 'کاربر پیدا نشد.');
    const created = notify.add(d, { userId: u.id, type: 'announcement', title, body, dedupeKey: 'ann:' + Date.now() + ':' + req.user.id });
    audit.add(d, req.user.id, 'notification.send', u.id, { titleLen: title.length }); return created;
  });
  ok(res, { id: n.id }, 201);
}));
module.exports = router;
