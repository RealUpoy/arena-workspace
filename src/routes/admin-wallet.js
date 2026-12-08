'use strict';
// مدیریت مالی کیف پول: فقط owner. همه اقدام‌ها در audit_log و دفتر کل ثبت می‌شوند؛ ویرایش مستقیم موجودی وجود ندارد.
const router = require('express').Router();
const db = require('../db');
const wallet = require('../services/wallet');
const notify = require('../services/notify');
const audit = require('../services/audit');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { paginate, digits, ftext } = require('../util');
const { parsePage } = require('../input');

router.use(requireAuth, requireRole('owner'));
const userBrief = (id) => { const u = db.peek('users').find((x) => x.id === id); return u ? { id: u.id, name: u.name || '—', email: u.email, phone: u.phone } : { id, name: '—' }; };
const ledgerView = (e) => ({ ref: e.ref, userId: e.userId, user: userBrief(e.userId).name, type: e.type, typeLabel: wallet.TYPES[e.type], availableDelta: e.availableDelta, heldDelta: e.heldDelta, balanceAfter: e.balanceAfter, relatedType: e.relatedType, relatedId: e.relatedId, actorId: e.actorId, reason: e.reason, createdAt: e.createdAt });
const wdView = (w) => ({ id: w.id, ref: w.ref, user: userBrief(w.userId), amount: w.amount, method: w.method, destination: w.destination, holderName: w.holderName, status: w.status, adminNote: w.adminNote, trackingRef: w.trackingRef, createdAt: w.createdAt, updatedAt: w.updatedAt, history: w.history });

router.get('/summary', (req, res) => {
  const ws = db.peek('wallets'); const rec = wallet.reconcile(ws, db.peek('wallet_ledger'));
  const wds = db.peek('withdrawals');
  ok(res, { totalBalance: ws.reduce((s, w) => s + w.balance, 0), totalHeld: ws.reduce((s, w) => s + w.held, 0), wallets: ws.length, pendingWithdrawals: wds.filter((w) => w.status === 'pending' || w.status === 'processing').length, reconcile: { ok: rec.ok, problems: rec.problems.slice(0, 20) } });
});

router.get('/ledger', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 25);
  let list = db.peek('wallet_ledger').slice().reverse();
  if (typeof req.query.userId === 'string' && req.query.userId) list = list.filter((e) => e.userId === req.query.userId);
  if (wallet.TYPES[req.query.type]) list = list.filter((e) => e.type === req.query.type);
  if (typeof req.query.ref === 'string' && req.query.ref) list = list.filter((e) => e.ref === req.query.ref.trim().toUpperCase());
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map(ledgerView) });
});

router.get('/users/:id', (req, res) => {
  const u = db.peek('users').find((x) => x.id === req.params.id);
  if (!u) throw new HttpError(404, 'USER_NOT_FOUND', 'کاربر پیدا نشد.');
  const w = db.peek('wallets').find((x) => x.userId === u.id);
  ok(res, { user: userBrief(u.id), balance: w ? w.balance : 0, held: w ? w.held : 0, recent: db.peek('wallet_ledger').filter((e) => e.userId === u.id).slice(-15).reverse().map(ledgerView) });
});

// اصلاح دستی: فقط با ردیف دفتر کل + دلیل + مجری. موجودی منفی ممکن نیست.
router.post('/adjust', ah(async (req, res) => {
  const b = req.body || {};
  const amount = typeof b.amount === 'number' ? b.amount : Number(digits(String(b.amount || '')).replace(/[,\s]/g, ''));
  const reason = ftext(b.reason).slice(0, 300);
  if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > wallet.MAX_AMOUNT) throw new HttpError(400, 'VALIDATION', 'مبلغ نامعتبر است (عدد صحیح، مثبت یا منفی).', { amount: 'نامعتبر' });
  if (reason.length < 5) throw new HttpError(400, 'VALIDATION', 'دلیل اصلاح الزامی است (حداقل ۵ کاراکتر).', { reason: 'الزامی' });
  if (typeof b.requestId !== 'string' || b.requestId.length < 8) throw new HttpError(400, 'VALIDATION', 'requestId الزامی است (جلوگیری از ثبت تکراری).', { requestId: 'الزامی' });
  const out = await db.transaction(['wallets', 'wallet_ledger', 'users', 'notifications', 'audit_log'], (d) => {
    const u = d.users.find((x) => x.id === b.userId);
    if (!u) throw new HttpError(404, 'USER_NOT_FOUND', 'کاربر پیدا نشد.');
    const r = wallet.post(d, { userId: u.id, type: 'adjustment', availableDelta: amount, idempotencyKey: 'adjust:' + req.user.id + ':' + b.requestId, relatedType: 'admin', actorId: req.user.id, reason });
    if (!r.replayed) {
      audit.add(d, req.user.id, 'wallet.adjust', u.id, { amount, ref: r.entry.ref });
      notify.add(d, { userId: u.id, type: 'wallet_adjust', title: 'موجودی کیف پول شما به‌روزرسانی شد', body: 'یک اصلاح در کیف پول شما ثبت شد.', link: '/wallet.html', dedupeKey: 'wa:' + r.entry.ref });
    }
    return r;
  });
  ok(res, { entry: ledgerView(out.entry), replayed: out.replayed }, out.replayed ? 200 : 201);
}));

router.get('/withdrawals', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 20);
  let list = db.peek('withdrawals').slice().reverse();
  if (typeof req.query.status === 'string' && req.query.status) list = list.filter((w) => w.status === req.query.status);
  const r = paginate(list, page, limit);
  ok(res, { ...r, items: r.items.map(wdView) });
});

// action: processing | complete (انتقال دستی انجام شد؛ trackingRef الزامی) | reject
router.patch('/withdrawals/:id', ah(async (req, res) => {
  const b = req.body || {};
  const trackingRef = ftext(b.trackingRef).slice(0, 60);
  const adminNote = ftext(b.adminNote).slice(0, 300);
  const w = await db.transaction(['wallets', 'wallet_ledger', 'withdrawals', 'notifications', 'audit_log'], (d) => {
    const x = d.withdrawals.find((y) => y.id === req.params.id);
    if (!x) throw new HttpError(404, 'NOT_FOUND', 'درخواست پیدا نشد.');
    wallet.settleWithdrawal(d, x, b.action, { actorId: req.user.id, trackingRef, adminNote });
    audit.add(d, req.user.id, 'withdrawal.' + b.action, x.id, { amount: x.amount });
    const msg = { processing: ['درخواست برداشت شما در حال پردازش است', 'درخواست برداشت شما در حال بررسی و پردازش است.'], complete: ['برداشت شما انجام شد', 'انتقال وجه توسط مدیر تأیید شد.'], reject: ['درخواست برداشت شما رد شد', 'مبلغ رزروشده به کیف پول شما برگشت.'] }[b.action];
    notify.add(d, { userId: x.userId, type: 'withdrawal_status', title: msg[0], body: msg[1], link: '/wallet.html', dedupeKey: 'wds:' + x.id + ':' + x.status });
    return x;
  });
  notify.emailUser(w.userId, 'وضعیت درخواست برداشت شما تغییر کرد', ['برای مشاهده جزئیات وارد کیف پول خود شوید.']).catch(() => {});
  ok(res, { withdrawal: wdView(w) });
}));

module.exports = router;
